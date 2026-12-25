import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Gift card refund and restoration against a simulated Saleor: a card with Saleor's semantics
 * (deduction clamped at zero, one history entry per change, numbered in order), the order's
 * private metadata, and failures injected at precise points (lost responses, a failed recording,
 * an order deducting the card between the balance read and the zeroing).
 */

vi.mock("server-only", () => ({}));
vi.mock("@studio/lib/audit", () => ({ audit: vi.fn() }));
vi.mock("./rules", async (original) => ({
	...(await original<typeof import("./rules")>()),
	DEACTIVATION_SETTLE_MS: 0,
}));

const gid = (type: string, n: number) => btoa(`${type}:${n}`);
const money = (amount: number) => ({ amount, currency: "XOF" });

type Event = {
	id: string;
	type: string;
	date: string;
	orderId: string | null;
	orderNumber: string | null;
	balance: { currentBalance: ReturnType<typeof money>; oldCurrentBalance: ReturnType<typeof money> } | null;
};
const state = {
	seq: 100,
	card: { id: gid("GiftCard", 1), balance: 10000, active: true, events: [] as Event[] },
	meta: {} as Record<string, string>,
	status: "FULFILLED",
	/** Called inside the adjustment, before Saleor applies it (a concurrent order's deduction). */
	beforeAdjust: null as null | (() => void),
	/** The adjustment is applied but its response is lost. */
	loseAdjustResponse: false,
	adjustCalls: 0,
};
const event = (type: string, before: number, after: number, orderNumber: string | null = null) => {
	state.seq += 1;
	state.card.events.push({
		id: gid("GiftCardEvent", state.seq),
		type,
		date: new Date().toISOString(),
		orderId: orderNumber ? gid("Order", Number(orderNumber)) : null,
		orderNumber,
		balance: { currentBalance: money(after), oldCurrentBalance: money(before) },
	});
};
/** An order deducting the card (Saleor's checkout completion, under its row lock). */
const redeem = (amount: number, orderNumber: string) => {
	const before = state.card.balance;
	state.card.balance = Math.max(0, before - amount);
	event("USED_IN_ORDER", before, state.card.balance, orderNumber);
};

const ORDER_ID = gid("Order", 500);
const cardView = () => ({
	id: state.card.id,
	last4CodeChars: "ABCD",
	isActive: state.card.active,
	initialBalance: money(10000),
	currentBalance: money(state.card.balance),
	events: [
		{
			id: gid("GiftCardEvent", 1),
			type: "BOUGHT",
			date: "",
			orderId: ORDER_ID,
			orderNumber: "500",
			balance: null,
		},
		...state.card.events,
	],
});

vi.mock("@studio/lib/services/order", () => ({
	readOrder: vi.fn(async () => ({
		status: "ok",
		data: {
			order: {
				id: ORDER_ID,
				number: "500",
				status: state.status,
				userEmail: "acheteuse@example.com",
				lines: [{ variant: { product: { productType: { kind: "GIFT_CARD" } } } }],
				giftCardRefund: state.meta["murideen.giftcard.refund"] ?? null,
				giftCardRestorations: state.meta["murideen.giftcard.restorations"] ?? null,
			},
		},
	})),
}));
vi.mock("./service", () => ({
	readGiftCard: vi.fn(),
	readOrderGiftCards: vi.fn(async () => ({
		status: "ok",
		data: {
			bought: state.status === "FULFILLED" ? [cardView()] : [],
			used: state.status === "FULFILLED" ? [] : [cardView()],
		},
	})),
}));
const recordRefund = vi.fn();
vi.mock("@studio/lib/orders/operations", () => ({
	recordRefund: (...args: unknown[]) => recordRefund(...args),
}));
vi.mock("@studio/lib/services/channel", () => ({ readStoreChannel: vi.fn() }));

import type { StaffSession } from "@studio/lib/auth/session";
import {
	refundGiftCardPurchase,
	resolveRefund,
	resolveRestoration,
	restoreOrderGiftCards,
} from "./operations";

const saleor = vi.fn(
	async (document: { toString(): string }, options: { variables: Record<string, unknown> }) => {
		const name = /(?:mutation|query)\s+(\w+)/.exec(String(document))?.[1] ?? "";
		const v = options.variables;
		if (name === "StudioOrderPrivateMetadataUpdate") {
			for (const item of v.input as { key: string; value: string }[]) state.meta[item.key] = item.value;
			return { ok: true, data: { updatePrivateMetadata: { errors: [] } } };
		}
		if (name === "StudioGiftCardDeactivate") {
			state.card.active = false;
			return {
				ok: true,
				data: { giftCardDeactivate: { errors: [], giftCard: { id: state.card.id, isActive: false } } },
			};
		}
		if (name === "StudioGiftCardBalanceAdjust") {
			state.adjustCalls += 1;
			state.beforeAdjust?.();
			state.beforeAdjust = null;
			const before = state.card.balance;
			state.card.balance = Math.max(0, before + Number(v.amount));
			event("BALANCE_ADJUSTED", before, state.card.balance);
			if (state.loseAdjustResponse) {
				state.loseAdjustResponse = false;
				return { ok: false, error: { kind: "network" } };
			}
			return { ok: true, data: { giftCardBalanceAdjust: { errors: [], giftCard: { id: state.card.id } } } };
		}
		throw new Error(`unexpected ${name}`);
	},
);
const session = {
	identity: { id: "VXNlcjox", email: "reglements@example.com" },
	can: () => ({ allowed: true }),
	saleor,
} as unknown as StaffSession;
const input = (reference: string) => ({
	method: "wave",
	currency: "XOF",
	reference,
	reason: "Carte non souhaitée",
	reasonReferenceId: "",
	confirmed: true,
});
const claim = () => JSON.parse(state.meta["murideen.giftcard.refund"] ?? "null");

beforeEach(() => {
	state.seq = 100;
	state.card = { id: gid("GiftCard", 1), balance: 10000, active: true, events: [] };
	state.meta = {};
	state.status = "FULFILLED";
	state.beforeAdjust = null;
	state.loseAdjustResponse = false;
	state.adjustCalls = 0;
	recordRefund.mockReset();
	recordRefund.mockResolvedValue({ ok: true, message: "ok" });
});

describe("refund of a purchased gift card", () => {
	it("refunds what the zeroing removed when an order deducts the card in between", async () => {
		redeem(0, "600"); // history before the refund starts
		state.beforeAdjust = () => redeem(3000, "601"); // validated before the deactivation, deducted now
		const result = await refundGiftCardPurchase(session, 500, input("WAVE-RF-1"));
		expect(result.ok).toBe(true);
		expect(recordRefund).toHaveBeenCalledTimes(1);
		expect(recordRefund.mock.calls[0]![2]).toMatchObject({ amount: 7000, reference: "WAVE-RF-1" });
		expect(result.message).toMatch(/a utilisé 3\s000\sF\sCFA de la carte pendant le remboursement/);
		expect(state.card.balance).toBe(0);
		// An order placed after the zeroing takes nothing: the card is worth nothing any more.
		redeem(5000, "602");
		expect(state.card.balance).toBe(0);
	});

	it("balance zeroed but the recording fails: the retry records once, same amount and reference, no new zeroing", async () => {
		recordRefund.mockResolvedValueOnce({ ok: false, message: "Le service est momentanément indisponible." });
		const first = await refundGiftCardPurchase(session, 500, input("WAVE-RF-2"));
		expect(first.ok).toBe(false);
		expect(claim()).toMatchObject({ amount: 10000, reference: "WAVE-RF-2", recorded: false });
		expect(state.adjustCalls).toBe(1);
		// Retried with another reference typed by mistake: the first one is kept.
		const second = await refundGiftCardPurchase(session, 500, input("AUTRE-REF"));
		expect(second.ok).toBe(true);
		expect(second.message).toMatch(/référence WAVE-RF-2, saisie lors de la première tentative/);
		expect(state.adjustCalls).toBe(1);
		expect(recordRefund).toHaveBeenCalledTimes(2);
		expect(recordRefund.mock.calls[1]![2]).toMatchObject({ amount: 10000, reference: "WAVE-RF-2" });
		expect(claim().recorded).toBe(true);
		const third = await refundGiftCardPurchase(session, 500, input("WAVE-RF-2"));
		expect(third.message).toMatch(/déjà enregistré/);
		expect(recordRefund).toHaveBeenCalledTimes(2);
	});

	it("recorded but the response was lost: the retry reuses the reference, which de-duplicates", async () => {
		await refundGiftCardPurchase(session, 500, input("WAVE-RF-3"));
		state.meta["murideen.giftcard.refund"] = JSON.stringify({ ...claim(), recorded: false });
		recordRefund.mockResolvedValueOnce({
			ok: true,
			message: "Ce remboursement était déjà enregistré : rien n'a été ajouté.",
		});
		await refundGiftCardPurchase(session, 500, input("NOUVELLE"));
		expect(recordRefund.mock.calls[1]![2]).toMatchObject({ amount: 10000, reference: "WAVE-RF-3" });
		expect(state.adjustCalls).toBe(1);
	});

	it("zeroing applied but its response lost: recognised from the history, never applied twice", async () => {
		state.loseAdjustResponse = true;
		const first = await refundGiftCardPurchase(session, 500, input("WAVE-RF-4"));
		expect(first.ok).toBe(false);
		expect(recordRefund).not.toHaveBeenCalled();
		const second = await refundGiftCardPurchase(session, 500, input("WAVE-RF-4"));
		expect(second.ok).toBe(true);
		expect(state.adjustCalls).toBe(1);
		expect(recordRefund.mock.calls[0]![2]).toMatchObject({ amount: 10000 });
	});

	it("unclear history (another adjustment of the card): nothing recorded, the owner decides", async () => {
		state.loseAdjustResponse = true;
		await refundGiftCardPurchase(session, 500, input("WAVE-RF-5"));
		// Someone tops the card up and takes it back to zero in the Dashboard meanwhile.
		event("BALANCE_ADJUSTED", 0, 2000);
		event("BALANCE_ADJUSTED", 2000, 0);
		const second = await refundGiftCardPurchase(session, 500, input("WAVE-RF-5"));
		expect(second.ok).toBe(false);
		expect(second.message).toMatch(/La propriétaire vérifie/);
		expect(recordRefund).not.toHaveBeenCalled();
		expect(claim().cards[0].review).toBe(true);
		// Still blocked until the owner decides.
		expect((await refundGiftCardPurchase(session, 500, input("WAVE-RF-5"))).ok).toBe(false);
		// The owner names the first deduction (10 000 → 0) as the refund's zeroing.
		const zeroing = state.card.events.find((item) => item.type === "BALANCE_ADJUSTED")!;
		const movement = Number(atob(zeroing.id).split(":")[1]);
		expect((await resolveRefund(session, 500, state.card.id, movement)).ok).toBe(true);
		const done = await refundGiftCardPurchase(session, 500, input("WAVE-RF-5"));
		expect(done.ok).toBe(true);
		expect(recordRefund).toHaveBeenCalledTimes(1);
		expect(recordRefund.mock.calls[0]![2]).toMatchObject({ amount: 10000, reference: "WAVE-RF-5" });
	});
});

describe("restoration after a cancelled order", () => {
	beforeEach(() => {
		state.status = "CANCELED";
		redeem(10000, "500"); // this order used 10 000
		state.card.active = true;
	});
	const restorations = () => JSON.parse(state.meta["murideen.giftcard.restorations"] ?? "[]");

	it("restores exactly what was used, once", async () => {
		expect((await restoreOrderGiftCards(session, 500)).ok).toBe(true);
		expect(state.card.balance).toBe(10000);
		const again = await restoreOrderGiftCards(session, 500);
		expect(again.message).toMatch(/déjà recréditées/);
		expect(state.adjustCalls).toBe(1);
	});

	it("applied but the response lost: recognised, never applied twice", async () => {
		state.loseAdjustResponse = true;
		expect((await restoreOrderGiftCards(session, 500)).ok).toBe(false);
		expect((await restoreOrderGiftCards(session, 500)).message).toMatch(/déjà recréditées/);
		expect(state.card.balance).toBe(10000);
		expect(state.adjustCalls).toBe(1);
	});

	it("an unclear claim is never repeated automatically; the owner's decision applies it once", async () => {
		state.meta["murideen.giftcard.restorations"] = JSON.stringify([
			{
				card: state.card.id,
				amount: 10000,
				at: "2026-12-24T10:00:00Z",
				by: "x@example.com",
				status: "pending",
			},
		]);
		const refused = await restoreOrderGiftCards(session, 500);
		expect(refused.ok).toBe(false);
		expect(refused.message).toMatch(/rien n'a été refait/);
		expect(state.adjustCalls).toBe(0);
		expect((await resolveRestoration(session, 500, state.card.id, "apply")).ok).toBe(true);
		expect(state.card.balance).toBe(10000);
		expect((await resolveRestoration(session, 500, state.card.id, "apply")).ok).toBe(false);
		expect(state.adjustCalls).toBe(1);
		expect(restorations()[0]).toMatchObject({ status: "done" });
	});

	it("the owner may confirm an unclear claim as applied: nothing is added", async () => {
		state.meta["murideen.giftcard.restorations"] = JSON.stringify([
			{
				card: state.card.id,
				amount: 10000,
				at: "2026-12-24T10:00:00Z",
				by: "x@example.com",
				status: "pending",
			},
		]);
		expect((await resolveRestoration(session, 500, state.card.id, "applied")).ok).toBe(true);
		expect(state.adjustCalls).toBe(0);
		expect(restorations()[0]).toMatchObject({ status: "done", resolvedBy: "reglements@example.com" });
	});
});
