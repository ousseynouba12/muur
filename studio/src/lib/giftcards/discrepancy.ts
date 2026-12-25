/**
 * « Écart carte cadeau » — gift card value an order counts as paid that no card was debited for
 * (pure; no I/O).
 *
 * Saleor sets an order's total from the card balances it reads when the order is created, then
 * debits the cards under their lock. A card emptied in between (Studio's refund of a purchased
 * card, see docs/murideen/GIFT-CARDS.md « What the 5-second wait does and does not guarantee »)
 * leaves value counted on the order that no card paid. Such an order must not be prepared,
 * shipped, announced ready for pickup or handed over until the gap is settled.
 *
 * - **Counted**: subtotal + delivery − total (Saleor's own figures: what gift cards cover).
 * - **Debited**: the cards' « used in order » events for this order (Saleor's history, readable
 *   with MANAGE_ORDERS, so preparation staff are checked too).
 * - A card whose balance was too low is not a gap: Saleor then counts only what it debits.
 * - An order with no gift card is never a gap (discounts are already inside Saleor's subtotal).
 */

export const GAP_RECORD_KEY = "murideen.giftcards.discrepancy";
/** Public metadata index of a gap payment's reference (duplicate check across orders). */
export const gapReferenceKey = (method: string, reference: string) =>
	`murideen_gap_ref.${method}.${reference}`;
/** Public metadata index of a gap refund's reference (duplicate check across orders). */
export const gapRefundReferenceKey = (reference: string) => `murideen_gap_refund_ref.${reference}`;

const EPS = 0.005;
const round = (value: number) => Math.round(value * 100) / 100;

/** Orders whose goods may still leave (closed orders have nothing to prepare). */
const OPEN = new Set([
	"UNCONFIRMED",
	"UNFULFILLED",
	"PARTIALLY_FULFILLED",
	"FULFILLED",
	"PARTIALLY_RETURNED",
]);

export type GapCardEvent = {
	type?: string | null;
	orderId?: string | null;
	balance?: {
		currentBalance: { amount: number };
		oldCurrentBalance?: { amount: number } | null;
	} | null;
};

/** The merchant's record that the gap payment was given back (after a cancellation). */
export type GapRefund = {
	amount: number;
	method: "wave" | "orange_money";
	reference: string;
	at: string;
	by: string;
	byName?: string | null;
};

export type GapResolution =
	| {
			kind: "paid";
			amount: number;
			method: "wave" | "orange_money";
			reference: string;
			at: string;
			by: string;
			byName?: string | null;
			refund?: GapRefund | null;
	  }
	| { kind: "loss"; amount: number; reason: string; at: string; by: string; byName?: string | null };

export type GapInput = {
	orderId: string;
	status: string;
	subtotal?: number | null;
	shipping?: number | null;
	total?: number | null;
	/** Cards on the order (Saleor's order.giftCards) with their « used in order » events. */
	cards: readonly { events: readonly GapCardEvent[] }[] | null | undefined;
	/** Studio's resolution record (order private metadata, `GAP_RECORD_KEY`). */
	record?: string | null;
};

export type GapState =
	| { state: "none" }
	| { state: "unreadable" }
	| { state: "open"; counted: number; debited: number; uncovered: number; resolution: GapResolution | null }
	| { state: "resolved"; counted: number; debited: number; uncovered: number; resolution: GapResolution };

export function parseGapResolution(raw: string | null | undefined): GapResolution | null {
	if (!raw) return null;
	try {
		const value = JSON.parse(raw) as Partial<GapResolution> | null;
		if (
			!value ||
			typeof value.amount !== "number" ||
			typeof value.at !== "string" ||
			typeof value.by !== "string"
		)
			return null;
		if (value.kind === "paid" && typeof value.reference === "string" && value.method)
			return value as GapResolution;
		if (value.kind === "loss" && typeof value.reason === "string") return value as GapResolution;
		return null;
	} catch {
		return null;
	}
}

/** Value one order's cards were debited for (sum of their « used in order » decreases). */
export function debitedOnOrder(cards: GapInput["cards"], orderId: string): number {
	let sum = 0;
	for (const card of cards ?? [])
		for (const event of card.events) {
			if (event.type !== "USED_IN_ORDER" || event.orderId !== orderId || !event.balance?.oldCurrentBalance)
				continue;
			sum += Math.max(0, event.balance.oldCurrentBalance.amount - event.balance.currentBalance.amount);
		}
	return round(sum);
}

export function giftCardGap(input: GapInput): GapState {
	if (!OPEN.has(input.status)) return { state: "none" };
	if (!input.cards || input.cards.length === 0) return { state: "none" };
	// Totals missing while cards are present: never assume « no gap » (fail closed).
	if (input.subtotal == null || input.shipping == null || input.total == null) return { state: "unreadable" };
	const counted = round(input.subtotal + input.shipping - input.total);
	if (counted <= EPS) return { state: "none" };
	const debited = debitedOnOrder(input.cards, input.orderId);
	const uncovered = round(counted - debited);
	if (uncovered <= EPS) return { state: "none" };
	const resolution = parseGapResolution(input.record);
	if (resolution && resolution.amount >= uncovered - EPS)
		return { state: "resolved", counted, debited, uncovered, resolution };
	return { state: "open", counted, debited, uncovered, resolution };
}

/** Blocks preparation, shipment, pickup readiness and handover (fail closed when unreadable). */
export const gapBlocks = (gap: GapState) => gap.state === "open" || gap.state === "unreadable";

export const GAP_BLOCK_MESSAGE =
	"Écart carte cadeau à régulariser : une partie de cette commande n'est couverte par aucune carte. Préparation, expédition, retrait et remise sont bloqués tant que l'écart n'est pas réglé.";
export const GAP_UNREADABLE_MESSAGE =
	"Impossible de vérifier les cartes cadeaux de cette commande pour le moment. Rien n'a été modifié ; réessayez.";

/** The gap of an order as read by Studio (order detail fragment or orders list row). */
export function gapFromOrder(order: {
	id: string;
	status: string;
	gapSubtotal?: { gross: { amount: number } } | null;
	gapShipping?: { gross: { amount: number } } | null;
	gapTotal?: { gross: { amount: number } } | null;
	gapCards?: readonly { events: readonly GapCardEvent[] }[] | null;
	giftCardDiscrepancy?: string | null;
}): GapState {
	return giftCardGap({
		orderId: order.id,
		status: order.status,
		subtotal: order.gapSubtotal?.gross.amount,
		shipping: order.gapShipping?.gross.amount,
		total: order.gapTotal?.gross.amount,
		cards: order.gapCards,
		record: order.giftCardDiscrepancy,
	});
}

/** Closed orders: what the customer paid for a gap and must get back, separately from Saleor. */
const CLOSED = new Set(["CANCELED", "EXPIRED"]);

export type GapRefundState =
	| { state: "none" }
	| { state: "due"; amount: number; payment: Extract<GapResolution, { kind: "paid" }> }
	| {
			state: "refunded";
			amount: number;
			payment: Extract<GapResolution, { kind: "paid" }>;
			refund: GapRefund;
	  };

/**
 * A gap payment is held by Studio, outside Saleor's transactions: when the order is cancelled or
 * expires, it is owed back until the merchant records that the refund was made.
 */
export function gapRefundState(order: {
	status: string;
	giftCardDiscrepancy?: string | null;
}): GapRefundState {
	if (!CLOSED.has(order.status)) return { state: "none" };
	const resolution = parseGapResolution(order.giftCardDiscrepancy);
	if (!resolution || resolution.kind !== "paid") return { state: "none" };
	const refund = resolution.refund;
	if (refund && typeof refund.reference === "string" && typeof refund.at === "string")
		return { state: "refunded", amount: resolution.amount, payment: resolution, refund };
	return { state: "due", amount: resolution.amount, payment: resolution };
}
