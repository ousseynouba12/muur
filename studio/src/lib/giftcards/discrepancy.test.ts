import { describe, expect, it } from "vitest";
import { fulfilmentStatusKey, paymentStatusKey, preparable } from "@studio/lib/orders/business-status";
import {
	debitedOnOrder,
	gapBlocks,
	gapRefundState,
	giftCardGap,
	parseGapResolution,
	type GapInput,
} from "./discrepancy";

const ORDER = "T3JkZXI6MQ==";
const used = (before: number, after: number, orderId = ORDER) => ({
	type: "USED_IN_ORDER",
	orderId,
	balance: { oldCurrentBalance: { amount: before }, currentBalance: { amount: after } },
});
const base = (overrides: Partial<GapInput> = {}): GapInput => ({
	orderId: ORDER,
	status: "UNFULFILLED",
	subtotal: 4000,
	shipping: 1500,
	total: 0,
	cards: [{ events: [used(10000, 4500)] }],
	...overrides,
});
const paid = (amount: number) =>
	JSON.stringify({
		kind: "paid",
		amount,
		method: "wave",
		reference: "ECART-1",
		at: "2026-12-25T10:00:00Z",
		by: "U",
	});

describe("giftCardGap", () => {
	it("no gap when the cards were debited for what the order counts", () => {
		expect(giftCardGap(base())).toEqual({ state: "none" });
	});

	it("an insufficient balance is never a gap: Saleor counts only what it debits", () => {
		// Card of 5 000 on a 5 500 order: total 500 left to pay in cash, card debited 5 000.
		expect(giftCardGap(base({ total: 500, cards: [{ events: [used(5000, 0)] }] }))).toEqual({
			state: "none",
		});
	});

	it("the race: value counted, card emptied before Saleor debited it", () => {
		const gap = giftCardGap(base({ cards: [{ events: [used(0, 0)] }] }));
		expect(gap).toMatchObject({ state: "open", counted: 5500, debited: 0, uncovered: 5500 });
		expect(gapBlocks(gap)).toBe(true);
	});

	it("partial debit across several cards", () => {
		const gap = giftCardGap(base({ cards: [{ events: [used(3000, 0)] }, { events: [used(1000, 0)] }] }));
		expect(gap).toMatchObject({ state: "open", debited: 4000, uncovered: 1500 });
	});

	it("only this order's debits count", () => {
		expect(debitedOnOrder([{ events: [used(9000, 3500, "T3JkZXI6Mg=="), used(3500, 0)] }], ORDER)).toBe(3500);
	});

	it("no card on the order → never a gap (discounts are inside Saleor's subtotal)", () => {
		expect(giftCardGap(base({ total: 4000, cards: [] }))).toEqual({ state: "none" });
	});

	it("closed orders have nothing left to prepare", () => {
		expect(giftCardGap(base({ status: "CANCELED", cards: [{ events: [] }] }))).toEqual({ state: "none" });
	});

	it("missing totals with cards present: unreadable, and blocks (fail closed)", () => {
		const gap = giftCardGap(base({ total: null }));
		expect(gap).toEqual({ state: "unreadable" });
		expect(gapBlocks(gap)).toBe(true);
	});

	it("resolved by a payment of the whole uncovered amount", () => {
		const gap = giftCardGap(base({ cards: [{ events: [] }], record: paid(5500) }));
		expect(gap.state).toBe("resolved");
		expect(gapBlocks(gap)).toBe(false);
	});

	it("a smaller recorded amount leaves the gap open", () => {
		expect(giftCardGap(base({ cards: [{ events: [] }], record: paid(1000) })).state).toBe("open");
	});

	it("resolved by the owner's accepted loss", () => {
		const record = JSON.stringify({
			kind: "loss",
			amount: 5500,
			reason: "Geste commercial",
			at: "x",
			by: "U",
		});
		expect(giftCardGap(base({ cards: [{ events: [] }], record })).state).toBe("resolved");
	});

	it("ignores a malformed record", () => {
		expect(parseGapResolution("{")).toBeNull();
		expect(parseGapResolution(JSON.stringify({ kind: "paid", amount: 1 }))).toBeNull();
	});
});

describe("preparation status with a gap", () => {
	const input = { status: "UNFULFILLED", chargeStatus: "FULL", refundedInFull: false };
	it("« Bloquée : écart carte cadeau », never « À préparer », and not preparable", () => {
		expect(fulfilmentStatusKey({ ...input, giftCardGapBlocked: true })).toBe("ecart-carte");
		expect(preparable({ ...input, giftCardGapBlocked: true })).toBe(false);
		expect(fulfilmentStatusKey(input)).toBe("a-preparer");
	});
	it("pickup orders are blocked too", () => {
		expect(fulfilmentStatusKey({ ...input, pickup: true, giftCardGapBlocked: true })).toBe("ecart-carte");
	});
});

describe("gap refund after a cancellation", () => {
	it("owed back once the order is cancelled, until the refund is recorded", () => {
		expect(gapRefundState({ status: "UNFULFILLED", giftCardDiscrepancy: paid(5500) })).toEqual({
			state: "none",
		});
		expect(gapRefundState({ status: "CANCELED", giftCardDiscrepancy: paid(5500) })).toMatchObject({
			state: "due",
			amount: 5500,
		});
		const refunded = JSON.stringify({
			...JSON.parse(paid(5500)),
			refund: { amount: 5500, method: "wave", reference: "RB-1", at: "2026-12-26T10:00:00Z", by: "U" },
		});
		expect(gapRefundState({ status: "CANCELED", giftCardDiscrepancy: refunded }).state).toBe("refunded");
	});
	it("an accepted loss has nothing to give back", () => {
		const loss = JSON.stringify({ kind: "loss", amount: 5500, reason: "Geste", at: "x", by: "U" });
		expect(gapRefundState({ status: "CANCELED", giftCardDiscrepancy: loss })).toEqual({ state: "none" });
	});
	it("« Remboursement à faire » while any refund is owed: Saleor's money or the gap payment", () => {
		const closed = { status: "CANCELED", chargeStatus: "FULL" };
		const nothingHeld = { held: 0, refunded: 32000, balance: 0 };
		expect(paymentStatusKey({ ...closed, money: nothingHeld })).toBe("remboursee");
		expect(paymentStatusKey({ ...closed, money: nothingHeld, gapRefundDue: true })).toBe("a-rembourser");
		expect(paymentStatusKey({ ...closed, money: { held: 500, refunded: 0, balance: 0 } })).toBe(
			"a-rembourser",
		);
	});
});
