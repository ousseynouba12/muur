/**
 * « Statistiques » sections (pure), both computed from the same bounded read:
 *
 * - **Vue d'ensemble**: Ventes nettes, Encaissements nets, Commandes, Panier moyen, a daily (or
 *   weekly) chart of sales and receipts, and the orders of the period by situation.
 * - **Meilleures ventes**: the 10 products sold in the largest quantities, with their net sales.
 *   Same orders as Ventes nettes; line totals are Saleor's (after promotions and the share of order
 *   codes). A refund on an order with several lines is spread in proportion to the line amounts
 *   (Saleor does not record which article a refund was for): those amounts are an estimation and
 *   are marked as such. Gift cards and delivery fees are not products.
 */
import type { OrderFacts, StatusKey } from "./facts";
import { buckets, inRange, type Granularity, type Period, type Range } from "./period";

const EPS = 0.005;
const round = (value: number) => Math.round(value * 100) / 100;
const createdIn = (f: OrderFacts, range: Range) => inRange(f.order.created, range);

export type SeriesPoint = { key: string; label: string; values: number[] };

export const STATUS_LABELS: Record<StatusKey, string> = {
	reglee: "Réglées",
	attente: "En attente de règlement",
	partielle: "Partiellement réglées",
	demande: "Demandes de livraison, frais à confirmer",
	ecart: "Écart carte cadeau à régulariser",
	remboursee: "Remboursées",
	annulee: "Annulées ou expirées",
};

export type Overview = {
	ventesNettes: number;
	encaissementsNets: number;
	commandes: number;
	/** Ventes nettes ÷ paid orders with a value (null without one). */
	panierMoyen: number | null;
	byStatus: { key: StatusKey; label: string; count: number }[];
	/** Gift card purchases of the period, paid: money received, not merchandise sales. */
	giftCardPurchases: { count: number; amount: number };
	chart: { granularity: Granularity; series: string[]; points: SeriesPoint[] };
};

function receiptsIn(facts: readonly OrderFacts[], range: Range): number {
	let net = 0;
	for (const f of facts) {
		if (!f.usable) continue;
		for (const m of f.order.movements) if (inRange(m.at, range)) net += m.received - m.refunded;
	}
	return round(net);
}

export function overviewSection(facts: readonly OrderFacts[], period: Period, timeZone: string): Overview {
	const placed = facts.filter((f) => f.merchandise && createdIn(f, period));
	const sales = placed.filter((f) => f.sale);
	const ventesNettes = round(sales.reduce((sum, f) => sum + f.saleValue, 0));
	const paidWithValue = sales.filter((f) => !f.closed && f.saleValue > EPS).length;
	const counts = new Map<StatusKey, number>();
	for (const f of placed) counts.set(f.status, (counts.get(f.status) ?? 0) + 1);
	const cards = facts.filter((f) => f.usable && f.giftCardPurchase && f.fullyPaid && createdIn(f, period));
	const { granularity, buckets: list } = buckets(period, timeZone);
	return {
		ventesNettes,
		encaissementsNets: receiptsIn(facts, period),
		commandes: placed.length,
		panierMoyen: paidWithValue ? round(ventesNettes / paidWithValue) : null,
		byStatus: (Object.keys(STATUS_LABELS) as StatusKey[])
			.map((key) => ({ key, label: STATUS_LABELS[key], count: counts.get(key) ?? 0 }))
			.filter((row) => row.count > 0),
		giftCardPurchases: { count: cards.length, amount: round(cards.reduce((sum, f) => sum + f.gross, 0)) },
		chart: {
			granularity,
			series: ["Ventes nettes", "Encaissements nets"],
			points: list.map((bucket) => ({
				key: bucket.key,
				label: bucket.label,
				values: [
					round(sales.filter((f) => createdIn(f, bucket)).reduce((sum, f) => sum + f.saleValue, 0)),
					receiptsIn(facts, bucket),
				],
			})),
		},
	};
}

export type BestSeller = {
	productId: string | null;
	name: string;
	quantity: number;
	net: number;
	/** Part of `net` comes from a refund spread over several lines (estimation). */
	estimated: boolean;
};

export type BestSellers = {
	top: BestSeller[];
	/** Products with at least one sale in the period. */
	products: number;
	/** Σ of every product's net sales, and the delivery fees' share: together = Ventes nettes. */
	productsNet: number;
	deliveryNet: number;
	estimated: boolean;
};

export function bestSellersSection(facts: readonly OrderFacts[], period: Period, limit = 10): BestSellers {
	const byProduct = new Map<string, BestSeller>();
	let deliveryNet = 0;
	for (const f of facts) {
		if (!f.merchandise || !f.sale || !createdIn(f, period) || f.saleValue <= EPS) continue;
		const lines = f.order.lines.filter((line) => !line.giftCard);
		let shares: { line: (typeof lines)[number]; quantity: number; net: number }[];
		let estimated = false;
		if (f.closed) {
			// Cancelled or expired: only the goods that left and did not come back, at their unit price.
			shares = lines
				.map((line) => {
					const quantity = f.order.keptQuantity.get(line.id) ?? 0;
					return { line, quantity, net: line.unit * quantity };
				})
				.filter((share) => share.quantity > 0);
		} else {
			const base = lines.reduce((sum, line) => sum + line.total, 0) + f.order.shipping;
			const factor = base > EPS ? Math.max(0, Math.min(1, f.saleValue / base)) : 0;
			// Exact when nothing was refunded, or when the order has a single article and no delivery fee.
			estimated = factor < 1 - 1e-9 && (lines.length > 1 || f.order.shipping > EPS);
			shares = lines.map((line) => ({ line, quantity: line.quantity, net: line.total * factor }));
			deliveryNet += f.order.shipping * factor;
		}
		for (const { line, quantity, net } of shares) {
			const key = line.productId ?? `name:${line.productName}`;
			const entry = byProduct.get(key) ?? {
				productId: line.productId,
				name: line.productName,
				quantity: 0,
				net: 0,
				estimated: false,
			};
			entry.quantity += quantity;
			entry.net += net;
			entry.estimated ||= estimated;
			byProduct.set(key, entry);
		}
	}
	const all = [...byProduct.values()].map((entry) => ({ ...entry, net: round(entry.net) }));
	all.sort((a, b) => b.quantity - a.quantity || b.net - a.net || a.name.localeCompare(b.name, "fr"));
	return {
		top: all.slice(0, limit),
		products: all.length,
		productsNet: round(all.reduce((sum, entry) => sum + entry.net, 0)),
		deliveryNet: round(deliveryNet),
		estimated: all.slice(0, limit).some((entry) => entry.estimated),
	};
}
