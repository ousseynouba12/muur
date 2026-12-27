/**
 * « Statistiques » order records (pure): one compact entry per order read for a calculation, built
 * from Saleor's own figures and Studio's records. Kept only while the calculation runs — no
 * customer name, e-mail, address or gift card code is read.
 */
import type { StatisticsOrderFragment } from "@studio/gql/graphql";
import { orderPaymentMovements } from "@studio/lib/metrics/payments";
import { parseGapResolution, GAP_RECORD_KEY } from "@studio/lib/giftcards/discrepancy";
import { RESTORATIONS_KEY, parseRestorations } from "@studio/lib/giftcards/rules";
import { DELIVERY_QUOTE_KEY, parseQuoteRecord } from "@studio/lib/delivery/quote";

export type CashMovement = {
	at: number;
	/** Positive: money received; negative: correction or charge-back. */
	received: number;
	/** Positive: money actually given back (successful refund). */
	refunded: number;
	currency: string;
	/** `gap`: a gift card gap payment or its refund, recorded by Studio outside Saleor. */
	source: "saleor" | "gap";
};

export type OrderLine = {
	id: string;
	productId: string | null;
	productName: string;
	quantity: number;
	unit: number;
	/** Line total after every discount Saleor applied (promotions and the share of order codes). */
	total: number;
	giftCard: boolean;
	shippingRequired: boolean;
};

export type StatsOrder = {
	id: string;
	created: number;
	status: string;
	chargeStatus: string;
	currency: string;
	subtotal: number;
	shipping: number;
	total: number;
	lines: OrderLine[];
	/** Quantities that left and did not come back (fulfilments FULFILLED or REPLACED), per line. */
	keptQuantity: Map<string, number>;
	movements: CashMovement[];
	/** Value the gift cards used on this order were actually debited for. */
	cardDebited: number;
	gap: { paid: number | null; loss: number | null };
	/** Delivery request whose fee is not confirmed yet (Studio's record or the storefront's flag). */
	quotePending: boolean;
	/** Gift card value given back to the cards for this order (Studio restorations done). */
	restored: number;
};

const KEPT = new Set(["FULFILLED", "REPLACED"]);
const round = (value: number) => Math.round(value * 100) / 100;
const time = (value: string | null | undefined) => (value ? Date.parse(value) : Number.NaN);

export function normalizeOrder(node: StatisticsOrderFragment): StatsOrder {
	const currency = node.total.gross.currency;
	const lines: OrderLine[] = node.lines.map((line) => ({
		id: line.id,
		productId: line.variant?.product.id ?? null,
		productName: line.productName,
		quantity: line.quantity,
		unit: line.unitPrice.gross.amount,
		total: line.totalPrice.gross.amount,
		// A deleted gift card product leaves only « no delivery needed »: MURIDEEN's only digital product.
		giftCard: line.variant ? line.variant.product.productType.kind === "GIFT_CARD" : !line.isShippingRequired,
		shippingRequired: line.isShippingRequired,
	}));
	const keptQuantity = new Map<string, number>();
	for (const fulfilment of node.fulfillments) {
		if (!KEPT.has(fulfilment.status)) continue;
		for (const line of fulfilment.lines ?? []) {
			const id = line.orderLine?.id;
			if (id) keptQuantity.set(id, (keptQuantity.get(id) ?? 0) + line.quantity);
		}
	}
	const movements: CashMovement[] = orderPaymentMovements(node).map((m) => ({
		at: m.at,
		received: m.received,
		refunded: m.refunded,
		currency: m.currency,
		source: "saleor",
	}));
	let cardDebited = 0;
	for (const card of node.giftCards)
		for (const event of card.events) {
			if (event.type !== "USED_IN_ORDER" || event.orderId !== node.id) continue;
			const before = event.balance?.oldCurrentBalance?.amount;
			const after = event.balance?.currentBalance.amount;
			if (before != null && after != null) cardDebited += Math.max(0, before - after);
		}

	const records = (node.records ?? {}) as Record<string, string | undefined>;
	const wording = (node.wording ?? {}) as Record<string, string | undefined>;
	const gapRecord = parseGapResolution(records[GAP_RECORD_KEY]);
	const gap = { paid: null as number | null, loss: null as number | null };
	if (gapRecord?.kind === "paid") {
		gap.paid = gapRecord.amount;
		movements.push({
			at: time(gapRecord.at),
			received: gapRecord.amount,
			refunded: 0,
			currency,
			source: "gap",
		});
		if (gapRecord.refund)
			movements.push({
				at: time(gapRecord.refund.at),
				received: 0,
				refunded: gapRecord.refund.amount,
				currency,
				source: "gap",
			});
	} else if (gapRecord?.kind === "loss") gap.loss = gapRecord.amount;

	const quoteRaw = records[DELIVERY_QUOTE_KEY];
	const quote = quoteRaw ? parseQuoteRecord(quoteRaw) : null;
	const isRequest =
		wording.murideen_delivery_quote === "1" ||
		Boolean(quote && (quote.priced || quote.confirmed || quote.waived || quote.history.length));
	const restored = round(
		parseRestorations(records[RESTORATIONS_KEY])
			.filter((r) => r.status === "done")
			.reduce((sum, r) => sum + r.amount, 0),
	);

	return {
		id: node.id,
		created: time(node.created),
		status: node.status,
		chargeStatus: node.chargeStatus,
		currency,
		subtotal: node.subtotal.gross.amount,
		shipping: node.shippingPrice.gross.amount,
		total: node.total.gross.amount,
		lines,
		keptQuantity,
		movements: movements.filter((m) => Number.isFinite(m.at)),
		cardDebited: round(cardDebited),
		gap,
		quotePending: isRequest && !quote?.confirmed,
		restored,
	};
}
