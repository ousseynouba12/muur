import { describe, expect, it } from "vitest";
import {
	giftCardLedger,
	reconcile,
	salesBreakdown,
	type LedgerCard,
	type LedgerOrder,
} from "./gift-card-ledger";

// One story: a 25 000 card is bought in cash; it pays 10 500 of a dress fully and 4 500 of a
// 12 000 order (7 500 in cash); a 5 000 card is given by the owner; 3 000 is restored after a
// cancellation; a 10 000 card is bought then refunded (4 500 of it used first, 5 500 zeroed).
const orders: LedgerOrder[] = [
	{ giftCardPurchase: true, gross: 25000, total: 25000, cash: 25000 },
	{ giftCardPurchase: false, gross: 10500, total: 0, cash: 0 },
	{ giftCardPurchase: false, gross: 12000, total: 7500, cash: 7500 },
	{ giftCardPurchase: true, gross: 10000, total: 10000, cash: 10000 - 5500 },
	{ giftCardPurchase: false, gross: 5500, total: 1000, cash: 1000 },
];
const cards: LedgerCard[] = [
	{
		current: 10000,
		events: [
			{ type: "BOUGHT", initial: 25000 },
			{ type: "USED_IN_ORDER", before: 25000, after: 14500 },
			{ type: "USED_IN_ORDER", before: 14500, after: 10000 },
		],
	},
	{
		current: 5000,
		events: [
			{ type: "ISSUED", initial: 5000 },
			{ type: "USED_IN_ORDER", before: 5000, after: 2000 },
			{ type: "BALANCE_ADJUSTED", before: 2000, after: 5000 },
		],
	},
	{
		current: 0,
		events: [
			{ type: "BOUGHT", initial: 10000 },
			{ type: "USED_IN_ORDER", before: 10000, after: 5500 },
			{ type: "BALANCE_ADJUSTED", before: 5500, after: 0 },
		],
	},
];

describe("cash, merchandise sales and gift card liability", () => {
	it("counts a gift card purchase as cash, never as merchandise", () => {
		const sales = salesBreakdown(orders);
		expect(sales.cash).toBe(25000 + 7500 + 4500 + 1000);
		expect(sales.giftCardsSold).toBe(25000 + 4500);
		expect(sales.merchandiseSales).toBe(10500 + 12000 + 5500);
	});

	it("counts card value spent on merchandise as a sale, never as cash", () => {
		const sales = salesBreakdown(orders);
		expect(sales.merchandiseCard).toBe(10500 + 4500 + 4500);
		expect(sales.merchandiseCash).toBe(7500 + 1000);
	});

	it("keeps the outstanding liability in line with each card's history", () => {
		expect(giftCardLedger(cards)).toEqual({
			issued: 40000,
			used: 10500 + 4500 + 3000 + 4500,
			topUps: 3000,
			deductions: 5500,
			outstanding: 15000,
		});
	});

	it("never counts the same franc twice", () => {
		expect(reconcile(orders, cards)).toEqual({ cash: 0, merchandise: 0, liability: 0 });
		// Adding redemptions to cash would break the cash identity at once.
		const doubled = orders.map((order) => (order.giftCardPurchase ? order : { ...order, cash: order.gross }));
		expect(reconcile(doubled, cards).merchandise).not.toBe(0);
	});
});

describe("« Écart carte cadeau » in the ledger", () => {
	// Order of 5 500 counted as paid by a card that was emptied first: total 0, card debited 0.
	const gap = { giftCardPurchase: false, gross: 5500, total: 0, cash: 0, giftCardDebited: 0 };
	it("an open gap shows: sales are not covered by cash or cards", () => {
		expect(reconcile([gap], []).merchandise).toBe(5500);
	});
	it("paid by the customer: cash, no double counting", () => {
		const sales = salesBreakdown([{ ...gap, gapCash: 5500 }]);
		expect(sales).toMatchObject({ cash: 5500, merchandiseCash: 5500, merchandiseCard: 0 });
		expect(reconcile([{ ...gap, gapCash: 5500 }], []).merchandise).toBe(0);
	});
	it("accepted loss: neither cash nor card", () => {
		const sales = salesBreakdown([{ ...gap, gapLoss: 5500 }]);
		expect(sales).toMatchObject({ cash: 0, merchandiseCard: 0, losses: 5500 });
		expect(reconcile([{ ...gap, gapLoss: 5500 }], [])).toEqual({ cash: 0, merchandise: 0, liability: 0 });
	});
});

describe("cancelled orders", () => {
	const gapPaid = {
		giftCardPurchase: false,
		gross: 5500,
		total: 0,
		cash: 0,
		giftCardDebited: 0,
		gapCash: 5500,
		cancelled: true,
	};
	it("a gap payment still owed back shows as cash held on a cancelled order", () => {
		expect(salesBreakdown([gapPaid])).toMatchObject({ cash: 5500, merchandiseSales: 0, cancelledHeld: 5500 });
		expect(reconcile([gapPaid], []).merchandise).toBe(-5500);
	});
	it("once the gap refund is recorded, nothing is counted twice", () => {
		const refunded = { ...gapPaid, gapRefunded: 5500 };
		expect(salesBreakdown([refunded])).toMatchObject({ cash: 0, merchandiseSales: 0, cancelledHeld: 0 });
		expect(reconcile([refunded], [])).toEqual({ cash: 0, merchandise: 0, liability: 0 });
	});
	it("goods that left before the cancellation stay a sale (never assumed returned)", () => {
		// 4 000 of goods kept by the customer (« refunded » fulfilment), paid 4 000 in cash.
		const kept = {
			giftCardPurchase: false,
			gross: 9000,
			total: 9000,
			cash: 4000,
			cancelled: true,
			shippedGross: 4000,
		};
		expect(salesBreakdown([kept])).toMatchObject({ merchandiseSales: 4000, merchandiseCash: 4000 });
		expect(reconcile([kept], []).merchandise).toBe(0);
		// Same goods, money refunded in full: the identity shows the 4 000 that left unpaid.
		expect(reconcile([{ ...kept, cash: 0 }], []).merchandise).toBe(4000);
	});
	it("an accepted gap loss counts only for goods that actually left", () => {
		const loss = {
			giftCardPurchase: false,
			gross: 5500,
			total: 0,
			cash: 0,
			giftCardDebited: 0,
			gapLoss: 5500,
		};
		expect(salesBreakdown([{ ...loss, cancelled: true }]).losses).toBe(0);
		expect(salesBreakdown([{ ...loss, cancelled: true, shippedGross: 5500 }]).losses).toBe(5500);
	});
});
