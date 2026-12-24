import { describe, expect, it } from "vitest";
import {
	buildNotificationLog,
	canResend,
	fullPaymentEmailRecorded,
	recentResend,
	type NotificationLogInput,
} from "./notification-log";
import { planListingRecovery } from "@studio/lib/delivery/recovery";

const t = (minutes: number) => new Date(Date.UTC(2026, 11, 24, 10, minutes)).toISOString();
const NOW = Date.UTC(2026, 11, 24, 11, 0);
const base: NotificationLogInput = {
	status: "UNFULFILLED",
	chargeStatus: "PARTIAL",
	created: t(0),
	hasEmail: true,
	pickup: false,
	quoteConfirmed: false,
	events: [
		{ type: "PLACED", date: t(0) },
		{ type: "CONFIRMED", date: t(0), byStaffOrApp: false },
		{ type: "EMAIL_SENT", emailType: "ORDER_CONFIRMATION", date: t(0) },
		{ type: "CONFIRMED", date: t(5), byStaffOrApp: true },
		{ type: "EMAIL_SENT", emailType: "CONFIRMED", date: t(5) },
		{ type: "EMAIL_SENT", emailType: "PAYMENT_CONFIRMATION", date: t(6) },
	],
	partialNotices: [
		{
			ref: "a",
			at: t(6),
			outcome: "sent",
			extra: { payment_label: "5 000 F CFA", balance_label: "14 500 F CFA" },
		},
		{ ref: "b", at: t(55), outcome: "sent", extra: { payment_label: "4 500 F CFA" } },
	],
	pickupReady: null,
	resends: [],
};

describe("notification log", () => {
	it("matches each expected e-mail with Saleor's « e-mail envoyé », in time order", () => {
		const rows = buildNotificationLog(base, NOW);
		expect(rows.map((r) => [r.label, r.status])).toEqual([
			["Commande reçue", "envoye"],
			["Commande confirmée", "envoye"],
			["Paiement reçu (partiel)", "envoye"],
			// Requested 5 min ago, nothing recorded yet.
			["Paiement reçu (partiel)", "attente"],
		]);
		expect(rows[2]!.detail).toBe("5 000 F CFA · reste 14 500 F CFA");
		expect(buildNotificationLog(base, NOW + 20 * 60_000).at(-1)!.status).toBe("non-confirme");
	});

	it("a resent « Commande confirmée » is « Pris en charge », never « Non confirmé » (Saleor cannot record it)", () => {
		const input: NotificationLogInput = {
			...base,
			resends: [{ kind: "confirmed", ref: null, at: t(20), by: "staff", outcome: "sent" }],
		};
		const later = NOW + 60 * 60_000;
		const row = buildNotificationLog(input, later).find((r) => r.label === "Commande confirmée (renvoi)");
		expect(row?.status).toBe("accepte");
		// The original confirmation keeps its own « e-mail envoyé ».
		expect(buildNotificationLog(input, later).find((r) => r.label === "Commande confirmée")?.status).toBe(
			"envoye",
		);
		// A refused or unanswered resend keeps its distinct status.
		const refused = buildNotificationLog(
			{ ...input, resends: [{ ...input.resends[0]!, outcome: "refused" }] },
			later,
		);
		expect(refused.find((r) => r.label === "Commande confirmée (renvoi)")?.status).toBe("refuse");
		const unknown = buildNotificationLog(
			{ ...input, resends: [{ ...input.resends[0]!, outcome: "unknown" }] },
			later,
		);
		expect(unknown.find((r) => r.label === "Commande confirmée (renvoi)")?.status).toBe("incertain");
	});

	it("distinguishes refused, uncertain, accepted-only and no-address", () => {
		const rows = buildNotificationLog(
			{
				...base,
				pickup: true,
				pickupReady: { at: t(30), email: "sent", emailAt: t(30) },
				partialNotices: [
					{ ref: "a", at: t(6), outcome: "refused" },
					{ ref: "b", at: t(7), outcome: "unknown" },
				],
				events: base.events.filter((e) => e.emailType !== "PAYMENT_CONFIRMATION"),
			},
			NOW,
		);
		expect(rows.find((r) => r.kind === "pickup_ready")!.status).toBe("accepte");
		expect(rows.filter((r) => r.kind === "partial").map((r) => r.status)).toEqual(["refuse", "incertain"]);
		expect(
			buildNotificationLog({ ...base, hasEmail: false }, NOW).every((r) => r.status === "sans-adresse"),
		).toBe(true);
	});

	it("offers resend only where faithful, on the latest row of each e-mail", () => {
		const paid = {
			...base,
			chargeStatus: "FULL",
			events: [...base.events, { type: "ORDER_FULLY_PAID", date: t(56) }],
		};
		const rows = buildNotificationLog(paid, NOW);
		expect(
			rows
				.filter((r) => r.resend)
				.map((r) => r.kind)
				.sort(),
		).toEqual(["confirmed", "partial", "partial", "payment", "received"]);
		expect(canResend({ ...paid, quoteConfirmed: true }, "received", null)).toBe(false);
		expect(canResend(paid, "partial", "missing")).toBe(false);
		expect(canResend(paid, "cancelled", null)).toBe(false);
		expect(canResend({ ...paid, status: "CANCELED" }, "cancelled", null)).toBe(true);
		expect(canResend(paid, "shipment", null)).toBe(false);
		expect(canResend(paid, "refund", null)).toBe(false);
	});

	it("lists resends with their own status and blocks a second one within two minutes", () => {
		const resends = [
			{
				kind: "received" as const,
				ref: null,
				at: new Date(NOW - 60_000).toISOString(),
				by: "u",
				outcome: "sent" as const,
			},
		];
		const rows = buildNotificationLog({ ...base, resends }, NOW);
		expect(rows.find((r) => r.label === "Commande reçue (renvoi)")!.status).toBe("attente");
		expect(recentResend(resends, "received", null, NOW)).toBeTruthy();
		expect(recentResend(resends, "received", null, NOW + 3 * 60_000)).toBeNull();
		expect(recentResend([{ ...resends[0]!, outcome: "refused" }], "received", null, NOW)).toBeNull();
	});

	it("counts « Paiement confirmé » beyond partial e-mails and resends", () => {
		const events = [
			{ type: "EMAIL_SENT", emailType: "PAYMENT_CONFIRMATION" },
			{ type: "EMAIL_SENT", emailType: "PAYMENT_CONFIRMATION" },
		];
		expect(fullPaymentEmailRecorded(events, [{}], [])).toBe(true);
		expect(
			fullPaymentEmailRecorded(events, [{}], [{ kind: "partial", at: t(1), by: "u", outcome: "sent" }]),
		).toBe(false);
	});
});

describe("pricing listing recovery plan", () => {
	it("withdraws leftovers only, never a twin under a live lease", () => {
		const now = Date.now();
		const plan = planListingRecovery(
			[
				{ areaId: "a", areaName: "A", twinId: "t1", listed: true, lease: null },
				{
					areaId: "b",
					areaName: "B",
					twinId: "t2",
					listed: true,
					lease: { op: "x", order: "o", until: now - 1 },
				},
				{
					areaId: "c",
					areaName: "C",
					twinId: "t3",
					listed: true,
					lease: { op: "y", order: "o", until: now + 30_000 },
				},
				{ areaId: "d", areaName: "D", twinId: "t4", listed: false, lease: null },
			],
			now,
		);
		expect(plan.withdraw.map((x) => x.areaName)).toEqual(["A", "B"]);
		expect(plan.inProgress.map((x) => x.areaName)).toEqual(["C"]);
	});
});
