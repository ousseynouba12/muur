import { describe, expect, it } from "vitest";
import {
	codeSendState,
	CODE_SEND_PENDING_MS,
	giftCardHistory,
	giftCardOrigin,
	giftCardStatus,
	lastSentAt,
	maskedCode,
	eventNumber,
	latestEventNumber,
	parseRestorations,
	restorationOutcome,
	restorationPlan,
	zeroingOutcome,
	usedOnOrder,
	validateManualAmount,
} from "./rules";

const money = (amount: number) => ({ amount, currency: "XOF" });
const gid = (n: number) => btoa(`GiftCardEvent:${n}`);
const used = (orderId: string, before: number, after: number, date = "2026-12-24T10:00:00Z", n = 1) => ({
	id: gid(n),
	type: "USED_IN_ORDER",
	orderId,
	orderNumber: "300",
	date,
	balance: { currentBalance: money(after), oldCurrentBalance: money(before) },
});
const adjusted = (before: number, after: number, date: string, n = 50, email = "pay@example.com") => ({
	id: gid(n),
	type: "BALANCE_ADJUSTED",
	date,
	user: { email },
	balance: { currentBalance: money(after), oldCurrentBalance: money(before) },
});

describe("gift card status", () => {
	it("active, partly used, used up, deactivated", () => {
		const card = (current: number, isActive = true) => ({
			isActive,
			initialBalance: money(25000),
			currentBalance: money(current),
		});
		expect(giftCardStatus(card(25000))).toBe("active");
		expect(giftCardStatus(card(10000))).toBe("partielle");
		expect(giftCardStatus(card(0))).toBe("epuisee");
		expect(giftCardStatus(card(25000, false))).toBe("desactivee");
	});

	it("shows only the last 4 characters", () => {
		expect(maskedCode("48D0")).toBe("•••• •••• 48D0");
	});

	it("origin: bought on an order, created in Studio", () => {
		expect(giftCardOrigin([{ type: "BOUGHT", orderNumber: "297", orderId: "O1" }])).toEqual({
			kind: "purchase",
			orderNumber: "297",
			orderId: "O1",
		});
		expect(giftCardOrigin([{ type: "ISSUED" }])).toEqual({ kind: "studio" });
	});
});

describe("order-linked amounts and restoration", () => {
	it("measures only what this order used", () => {
		const events = [used("A", 12000, 1500), used("B", 1500, 0)];
		expect(usedOnOrder(events, "A")).toBe(10500);
		expect(usedOnOrder(events, "B")).toBe(1500);
		expect(usedOnOrder(events, "C")).toBe(0);
	});

	it("numbers events from Saleor ids", () => {
		expect(eventNumber(gid(123))).toBe(123);
		expect(eventNumber(btoa("Order:5"))).toBeNull();
		expect(eventNumber("%%%")).toBeNull();
		expect(latestEventNumber([used("A", 1, 0, "x", 7), adjusted(0, 1, "x", 12)])).toBe(12);
	});

	const claim = {
		card: "G",
		amount: 10500,
		at: "2026-12-24T11:00:00Z",
		by: "pay@example.com",
		status: "pending" as const,
		after: 10,
	};
	const later = Date.parse("2026-12-24T11:10:00Z");

	it("recognises its own top-up: the only adjustment after the claim, of exactly its amount", () => {
		expect(restorationOutcome(claim, [adjusted(1500, 12000, "2026-12-24T11:00:02Z", 11)], later)).toBe(
			"applied",
		);
		// Before the claim (lower event number): not this one.
		expect(restorationOutcome(claim, [adjusted(1500, 12000, "2026-12-24T11:00:02Z", 9)], later)).toBe(
			"not-applied",
		);
	});

	it("never guesses: a different amount, a second adjustment or a claim without mark is unclear", () => {
		expect(restorationOutcome(claim, [adjusted(1500, 6000, "2026-12-24T11:00:02Z", 11)], later)).toBe(
			"unclear",
		);
		expect(
			restorationOutcome(
				claim,
				[
					adjusted(1500, 12000, "2026-12-24T11:00:02Z", 11),
					adjusted(12000, 22500, "2026-12-24T11:00:03Z", 12),
				],
				later,
			),
		).toBe("unclear");
		const { after: _after, ...legacy } = claim;
		expect(restorationOutcome(legacy, [adjusted(1500, 12000, "2026-12-24T11:00:02Z", 11)], later)).toBe(
			"unclear",
		);
	});

	it("no history entry: in flight during the lease, then known not applied", () => {
		expect(
			restorationOutcome(
				claim,
				[used("B", 1500, 0, "2026-12-24T11:00:05Z", 11)],
				Date.parse(claim.at) + 30_000,
			),
		).toBe("in-flight");
		expect(restorationOutcome(claim, [used("B", 1500, 0, "2026-12-24T11:00:05Z", 11)], later)).toBe(
			"not-applied",
		);
	});

	it("plans each card: to restore, in progress, retry, to check, restored", () => {
		const cards = [
			{ id: "G", last4CodeChars: "48D0", events: [used("A", 12000, 1500, "2026-12-24T10:00:00Z", 10)] },
		];
		const now = Date.parse("2026-12-24T11:01:00Z");
		expect(restorationPlan("A", cards, [], now)[0]).toMatchObject({
			used: 10500,
			state: "a-recrediter",
			retry: false,
		});
		const pending = { ...claim, at: "2026-12-24T11:00:30Z" };
		expect(restorationPlan("A", cards, [pending], now)[0]?.state).toBe("en-cours");
		expect(restorationPlan("A", cards, [pending], now + 10 * 60_000)[0]).toMatchObject({
			state: "a-recrediter",
			retry: true,
		});
		const { after: _after, ...legacy } = pending;
		expect(restorationPlan("A", cards, [legacy], now + 10 * 60_000)[0]?.state).toBe("a-verifier");
		expect(restorationPlan("A", cards, [{ ...pending, status: "done" }], now)[0]?.state).toBe("recreditee");
		expect(restorationPlan("B", cards, [], now)).toEqual([]);
	});

	it("refund zeroing: records what the adjustment removed, never the balance read before", () => {
		// A late order took 3 000 between the read (10 000) and the zeroing: 7 000 removed.
		const events = [used("X", 10000, 7000, "t", 21), adjusted(7000, 0, "t", 22)];
		expect(zeroingOutcome(events, 20)).toEqual({ kind: "zeroed", removed: 7000 });
		// An order placed after the zeroing takes nothing more.
		expect(zeroingOutcome([...events, used("Y", 0, 0, "t", 23)], 20)).toEqual({
			kind: "zeroed",
			removed: 7000,
		});
		expect(zeroingOutcome([used("X", 10000, 7000, "t", 21)], 20)).toEqual({ kind: "none" });
		// A second adjustment, a top-up, or a deduction not to zero: unclear, checked by the owner.
		expect(zeroingOutcome([adjusted(10000, 0, "t", 21), adjusted(0, 5000, "t", 22)], 20)).toEqual({
			kind: "unclear",
		});
		expect(zeroingOutcome([adjusted(10000, 4000, "t", 21)], 20)).toEqual({ kind: "unclear" });
		expect(zeroingOutcome([adjusted(10000, 0, "t", 19)], 20)).toEqual({ kind: "none" });
	});

	it("reads claims defensively", () => {
		expect(parseRestorations("not json")).toEqual([]);
		expect(
			parseRestorations(
				JSON.stringify([{ card: "G", amount: 1, at: "x", by: "y", status: "done" }, { card: 1 }]),
			),
		).toHaveLength(1);
	});
});

describe("history, resend guard, manual amounts", () => {
	it("French history, newest first, masked e-mails", () => {
		const rows = giftCardHistory(
			[
				{ type: "BOUGHT", orderNumber: "297", date: "2026-12-24T09:00:00Z" },
				{ type: "SENT_TO_CUSTOMER", email: "awa@example.com", date: "2026-12-24T09:00:01Z" },
				used("A", 25000, 10000, "2026-12-24T10:00:00Z"),
			],
			(n) => `${n} F CFA`,
			(email) => `${email.slice(0, 2)}***`,
		);
		expect(rows.map((r) => r.title)).toEqual(["Utilisée sur la commande n° 300", "E-mail envoyé", "Achetée"]);
		expect(rows[0]?.detail).toBe("15000 F CFA déduits · solde 10000 F CFA.");
		expect(rows[1]?.detail).toBe("À aw***.");
	});

	it("last sending time", () => {
		expect(
			lastSentAt([
				{ type: "SENT_TO_CUSTOMER", date: "2026-12-24T09:00:00Z" },
				{ type: "RESENT", date: "2026-12-24T10:00:00Z" },
			]),
		).toBe(Date.parse("2026-12-24T10:00:00Z"));
		expect(lastSentAt([{ type: "BOUGHT" }])).toBeNull();
	});

	it("manual amounts: whole francs between 1 000 and 1 000 000", () => {
		expect(validateManualAmount("15 000")).toEqual({ ok: true, amount: 15000 });
		expect(validateManualAmount("15000 F CFA".replace(" F CFA", ""))).toEqual({ ok: true, amount: 15000 });
		expect(validateManualAmount("12,5").ok).toBe(false);
		expect(validateManualAmount("500").ok).toBe(false);
		expect(validateManualAmount("2000000").ok).toBe(false);
	});
});

describe("code e-mail state (« Envoi non confirmé »)", () => {
	const created = "2026-12-27T10:00:00Z";
	const later = Date.parse(created) + CODE_SEND_PENDING_MS + 1;
	const purchased = { created, isActive: true, product: { id: "P" }, createdByEmail: "a@example.com" };
	const studio = { created, isActive: true, product: null, recipient: "b@example.com" };

	it("is sent once Saleor recorded a successful send or resend", () => {
		expect(codeSendState({ ...purchased, codeSent: [{}] }, later)).toBe("envoye");
		expect(codeSendState({ ...studio, codeResent: [{}] }, later)).toBe("envoye");
	});

	it("is pending for a few minutes, then « non confirmé » (never « jamais envoyé »)", () => {
		expect(codeSendState(purchased, Date.parse(created) + 60_000)).toBe("en-cours");
		expect(codeSendState(purchased, later)).toBe("non-confirme");
		expect(codeSendState(studio, later)).toBe("non-confirme");
	});

	it("says nothing when no e-mail was expected or the card is deactivated", () => {
		expect(codeSendState({ ...studio, recipient: null }, later)).toBeNull();
		expect(codeSendState({ ...purchased, createdByEmail: null }, later)).toBeNull();
		expect(codeSendState({ ...purchased, isActive: false }, later)).toBeNull();
	});
});
