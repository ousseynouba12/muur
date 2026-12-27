import { describe, expect, it } from "vitest";
import type { StatisticsOrderFragment } from "@studio/gql/graphql";
import { orderFacts } from "./facts";
import { normalizeOrder } from "./model";
import { buckets, LOOKBACK_DAYS, resolvePeriod } from "./period";
import { bestSellersSection, overviewSection } from "./sections";

const TZ = "Africa/Dakar";
const NOW = Date.parse("2026-12-26T12:00:00Z");
const period = resolvePeriod({ periode: "perso", du: "2026-12-01", au: "2026-12-10" }, NOW, TZ);
let seq = 0;

type Line = {
	product?: string | null;
	name?: string;
	qty?: number;
	unit?: number;
	total?: number;
	giftCard?: boolean;
};
type Over = {
	created?: string;
	status?: string;
	charge?: string;
	subtotal?: number;
	shipping?: number;
	total?: number;
	lines?: Line[];
	pay?: { at: string; amount: number; type?: string }[];
	fulfilled?: { line: number; qty: number; status?: string }[];
	debited?: number;
	records?: Record<string, string>;
	wording?: Record<string, string>;
};

/** A Saleor order node as the statistics query returns it (fictional). */
function node(o: Over = {}): StatisticsOrderFragment {
	seq += 1;
	const id = `O${seq}`;
	const lines = (o.lines ?? [{}]).map((l, i) => ({
		id: `${id}-L${i}`,
		quantity: l.qty ?? 1,
		productName: l.name ?? "Robe Bissap",
		isShippingRequired: !l.giftCard,
		unitPrice: { gross: { amount: l.unit ?? 10000 } },
		totalPrice: { gross: { amount: l.total ?? (l.unit ?? 10000) * (l.qty ?? 1) } },
		variant:
			l.product === null
				? null
				: {
						product: {
							id: l.product ?? "P-robe",
							productType: { kind: l.giftCard ? "GIFT_CARD" : "NORMAL" },
						},
					},
	}));
	const subtotal = o.subtotal ?? lines.reduce((s, l) => s + l.totalPrice.gross.amount, 0);
	const shipping = o.shipping ?? 1500;
	return {
		id,
		created: o.created ?? "2026-12-02T10:00:00Z",
		status: (o.status ?? "UNFULFILLED") as never,
		chargeStatus: (o.charge ?? "NONE") as never,
		total: { gross: { amount: o.total ?? subtotal + shipping, currency: "XOF" } },
		subtotal: { gross: { amount: subtotal } },
		shippingPrice: { gross: { amount: shipping } },
		lines: lines as never,
		fulfillments: (o.fulfilled ?? []).map((f) => ({
			status: (f.status ?? "FULFILLED") as never,
			lines: [{ quantity: f.qty, orderLine: { id: `${id}-L${f.line}` } }],
		})),
		giftCards: o.debited
			? [
					{
						events: [
							{
								type: "USED_IN_ORDER" as never,
								orderId: id,
								balance: { currentBalance: { amount: 0 }, oldCurrentBalance: { amount: o.debited } },
							},
						],
					},
				]
			: [],
		transactions: [
			{
				id: `${id}-T`,
				events: (o.pay ?? []).map((p, i) => ({
					type: (p.type ?? "CHARGE_SUCCESS") as never,
					pspReference: `${id}-ref-${i}`,
					createdAt: p.at,
					amount: { amount: p.amount, currency: "XOF" },
				})),
			},
		],
		payments: [],
		records: o.records ?? {},
		wording: o.wording ?? {},
	};
}
const facts = (...nodes: StatisticsOrderFragment[]) => nodes.map((n) => orderFacts(normalizeOrder(n), "XOF"));
const paidAt = (at: string, amount = 11500) => [{ at, amount }];

describe("periods", () => {
	it("offers only periods within the last 3 months; a custom start is moved forward and says so", () => {
		const custom = resolvePeriod({ periode: "perso", du: "2026-01-01", au: "2026-12-10" }, NOW, TZ);
		expect(custom.clipped).toBe(true);
		expect(custom.fromDate).toBe(custom.minDate);
		expect(LOOKBACK_DAYS).toBe(92);
		const three = resolvePeriod({ periode: "3mois" }, NOW, TZ);
		expect(three.fromDate).toBe(three.minDate);
		expect(resolvePeriod({ periode: "lancement" }, NOW, TZ).preset).toBe("30j");
		expect(resolvePeriod({ periode: "annee" }, NOW, TZ).preset).toBe("30j");
	});

	it("days in Dakar time; inclusive custom end", () => {
		expect(period.label).toBe("du 1 déc. 2026 au 10 déc. 2026");
		expect(buckets(period, TZ).buckets).toHaveLength(10);
	});
});

describe("Vue d'ensemble", () => {
	it("sales vs receipts: a sale counts at its order date, money at its movement date", () => {
		const list = facts(
			node({ charge: "FULL", pay: paidAt("2026-12-02T11:00:00Z") }),
			// Ordered before the period, paid during it: a receipt, not a sale of the period.
			node({ created: "2026-11-20T10:00:00Z", charge: "FULL", pay: paidAt("2026-12-05T09:00:00Z") }),
			node({ charge: "NONE" }),
		);
		const o = overviewSection(list, period, TZ);
		expect(o.ventesNettes).toBe(11500);
		expect(o.encaissementsNets).toBe(23000);
		expect(o.commandes).toBe(2);
		expect(o.panierMoyen).toBe(11500);
	});

	it("refunds: executed ones only; overpayment given back is not a sales refund; fully refunded stays an order", () => {
		const list = facts(
			node({
				charge: "FULL",
				pay: [
					...paidAt("2026-12-02T11:00:00Z"),
					{ at: "2026-12-03T10:00:00Z", amount: 2000, type: "REFUND_SUCCESS" },
				],
			}),
			node({
				charge: "OVERCHARGED",
				pay: [
					{ at: "2026-12-02T11:00:00Z", amount: 12500 },
					{ at: "2026-12-03T10:00:00Z", amount: 1000, type: "REFUND_SUCCESS" },
				],
			}),
			node({
				charge: "FULL",
				pay: [
					...paidAt("2026-12-02T11:00:00Z"),
					{ at: "2026-12-03T10:00:00Z", amount: 11500, type: "REFUND_SUCCESS" },
				],
			}),
		);
		const o = overviewSection(list, period, TZ);
		expect(o.ventesNettes).toBe(9500 + 11500 + 0);
		expect(o.commandes).toBe(3);
		expect(o.byStatus.find((r) => r.key === "remboursee")?.count).toBe(1);
		expect(o.panierMoyen).toBe(10500);
	});

	it("gift cards: buying one is a receipt, not a sale; paying with cards is a sale, not a receipt", () => {
		const list = facts(
			node({
				lines: [{ giftCard: true, unit: 10000 }],
				shipping: 0,
				charge: "FULL",
				pay: paidAt("2026-12-02T11:00:00Z", 10000),
			}),
			node({ charge: "FULL", total: 0, debited: 11500 }),
		);
		const o = overviewSection(list, period, TZ);
		expect([o.ventesNettes, o.encaissementsNets, o.commandes]).toEqual([11500, 10000, 1]);
		expect(o.giftCardPurchases).toEqual({ count: 1, amount: 10000 });
	});

	it("an open gift card gap is never a sale; once paid it is a sale and a receipt; once accepted, a sale only", () => {
		const gapPaid = JSON.stringify({
			kind: "paid",
			amount: 2500,
			method: "wave",
			reference: "R",
			at: "2026-12-04T10:00:00Z",
			by: "x",
			byName: "x",
		});
		const gapLoss = JSON.stringify({
			kind: "loss",
			amount: 2500,
			reason: "test",
			at: "2026-12-04T10:00:00Z",
			by: "x",
			byName: "x",
		});
		const list = facts(
			node({ charge: "FULL", total: 0, debited: 9000 }),
			node({
				charge: "FULL",
				total: 0,
				debited: 9000,
				records: { "murideen.giftcards.discrepancy": gapPaid },
			}),
			node({
				charge: "FULL",
				total: 0,
				debited: 9000,
				records: { "murideen.giftcards.discrepancy": gapLoss },
			}),
		);
		expect(list.map((f) => [f.gapPending, f.sale])).toEqual([
			[true, false],
			[false, true],
			[false, true],
		]);
		const o = overviewSection(list, period, TZ);
		expect([o.ventesNettes, o.encaissementsNets]).toEqual([23000, 2500]);
		expect(o.byStatus.find((r) => r.key === "ecart")?.count).toBe(1);
	});

	it("a delivery request whose fee is not confirmed is not a sale; a cancelled order counts only for goods kept", () => {
		const list = facts(
			node({
				charge: "FULL",
				pay: paidAt("2026-12-02T11:00:00Z"),
				wording: { murideen_delivery_quote: "1" },
			}),
			node({ status: "CANCELED", lines: [{ qty: 2, unit: 5000 }], fulfilled: [{ line: 0, qty: 1 }] }),
			node({ status: "CANCELED" }),
		);
		const o = overviewSection(list, period, TZ);
		expect(o.ventesNettes).toBe(5000);
		expect(o.byStatus.map((r) => [r.key, r.count])).toEqual([
			["demande", 1],
			["annulee", 2],
		]);
	});

	it("states add up to the orders; empty period; boundaries", () => {
		const list = facts(
			node({ created: "2026-11-30T23:59:59Z", charge: "FULL", pay: paidAt("2026-12-01T00:00:01Z") }),
			node({ created: "2026-12-10T23:59:59Z", charge: "PARTIAL", pay: paidAt("2026-12-10T23:59:59Z", 4000) }),
		);
		const o = overviewSection(list, period, TZ);
		expect(o.commandes).toBe(1);
		expect(o.byStatus.reduce((s, r) => s + r.count, 0)).toBe(o.commandes);
		expect(o.encaissementsNets).toBe(15500);
		const empty = overviewSection([], period, TZ);
		expect([empty.ventesNettes, empty.commandes, empty.panierMoyen]).toEqual([0, 0, null]);
	});
});

describe("Meilleures ventes", () => {
	it("ranked by quantity; net after discounts; delivery and gift cards are not products; totals reconcile", () => {
		const list = facts(
			node({
				charge: "FULL",
				lines: [{ product: "P-robe", qty: 1, unit: 10000, total: 9000 }],
				subtotal: 9000,
				pay: paidAt("2026-12-02T11:00:00Z", 10500),
			}),
			node({
				charge: "FULL",
				lines: [{ product: "P-foulard", name: "Foulard", qty: 3, unit: 4000 }],
				pay: paidAt("2026-12-02T11:00:00Z", 13500),
			}),
			node({
				lines: [{ giftCard: true, unit: 10000, product: "P-carte" }],
				shipping: 0,
				charge: "FULL",
				pay: paidAt("2026-12-02T11:00:00Z", 10000),
			}),
		);
		const best = bestSellersSection(list, period);
		expect(best.top.map((r) => [r.name, r.quantity, r.net, r.estimated])).toEqual([
			["Foulard", 3, 12000, false],
			["Robe Bissap", 1, 9000, false],
		]);
		const o = overviewSection(list, period, TZ);
		expect(best.productsNet + best.deliveryNet).toBe(o.ventesNettes);
	});

	it("a partial refund is spread over the lines (estimation); fully refunded orders are left out", () => {
		const list = facts(
			node({
				charge: "FULL",
				lines: [
					{ product: "P-robe", qty: 1, unit: 10000 },
					{ product: "P-foulard", name: "Foulard", qty: 1, unit: 4000 },
				],
				shipping: 0,
				pay: [
					{ at: "2026-12-02T11:00:00Z", amount: 14000 },
					{ at: "2026-12-03T10:00:00Z", amount: 7000, type: "REFUND_SUCCESS" },
				],
			}),
			node({
				charge: "FULL",
				pay: [
					...paidAt("2026-12-02T11:00:00Z"),
					{ at: "2026-12-03T10:00:00Z", amount: 11500, type: "REFUND_SUCCESS" },
				],
			}),
		);
		const best = bestSellersSection(list, period);
		expect(best.top.map((r) => [r.name, r.quantity, r.net, r.estimated])).toEqual([
			["Robe Bissap", 1, 5000, true],
			["Foulard", 1, 2000, true],
		]);
		expect(best.estimated).toBe(true);
		expect(best.productsNet + best.deliveryNet).toBe(overviewSection(list, period, TZ).ventesNettes);
	});

	it("a refund on a single article without delivery is exact; cancelled orders count kept goods; deleted products by name", () => {
		const list = facts(
			node({
				charge: "FULL",
				shipping: 0,
				lines: [{ product: "P-robe", qty: 2, unit: 5000 }],
				pay: [
					{ at: "2026-12-02T11:00:00Z", amount: 10000 },
					{ at: "2026-12-03T10:00:00Z", amount: 5000, type: "REFUND_SUCCESS" },
				],
			}),
			node({
				status: "CANCELED",
				lines: [{ product: "P-robe", qty: 2, unit: 5000 }],
				fulfilled: [{ line: 0, qty: 1 }],
			}),
			node({
				charge: "FULL",
				lines: [{ product: null, name: "Ancienne jupe", qty: 1, unit: 3000 }],
				pay: paidAt("2026-12-02T11:00:00Z", 4500),
			}),
		);
		const best = bestSellersSection(list, period);
		expect(best.top.map((r) => [r.name, r.productId, r.quantity, r.net, r.estimated])).toEqual([
			["Robe Bissap", "P-robe", 3, 10000, false],
			["Ancienne jupe", null, 1, 3000, false],
		]);
	});

	it("keeps the top 10 only", () => {
		const nodes = Array.from({ length: 12 }, (_, i) =>
			node({
				charge: "FULL",
				lines: [{ product: `P${i}`, name: `Article ${i}`, qty: i + 1, unit: 1000 }],
				pay: paidAt("2026-12-02T11:00:00Z", (i + 1) * 1000 + 1500),
			}),
		);
		const best = bestSellersSection(facts(...nodes), period);
		expect(best.top).toHaveLength(10);
		expect(best.products).toBe(12);
		expect(best.top[0]?.quantity).toBe(12);
	});
});
