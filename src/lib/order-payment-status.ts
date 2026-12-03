/**
 * Customer-facing payment state derived from Saleor's order financial fields.
 *
 * Saleor keeps three independent axes — do not conflate them:
 * - `Order.status` (`OrderStatus`): lifecycle / fulfilment — UNCONFIRMED, UNFULFILLED,
 *   PARTIALLY_FULFILLED, FULFILLED, CANCELED, EXPIRED, …
 * - `Order.chargeStatus` (`OrderChargeStatusEnum`): money actually captured — NONE,
 *   PARTIAL, FULL, OVERCHARGED. This is the authoritative payment axis for the
 *   transaction flow (and what `orderMarkAsPaid` moves to FULL).
 * - `Order.authorizeStatus`: authorized-but-not-captured funds (not used by manual settlement).
 *
 * "En attente de paiement" is a storefront label for `chargeStatus = NONE` — it is
 * not a Saleor enum value.
 */
export type OrderPaymentState = "awaiting" | "partial" | "paid" | "closed" | "unknown";

/** Lifecycle states where no payment is expected any more. */
const CLOSED_ORDER_STATUSES = new Set(["CANCELED", "EXPIRED", "DRAFT"]);

export function getOrderPaymentState(order: {
	status?: string | null;
	chargeStatus?: string | null;
	isPaid?: boolean | null;
}): OrderPaymentState {
	if (order.chargeStatus === "FULL" || order.chargeStatus === "OVERCHARGED") return "paid";
	if (order.status && CLOSED_ORDER_STATUSES.has(order.status)) return "closed";
	switch (order.chargeStatus) {
		case "NONE":
			return "awaiting";
		case "PARTIAL":
			return "partial";
		case "FULL":
		case "OVERCHARGED":
			return "paid";
		default:
			// Field redacted (public order view) or not requested.
			return order.isPaid === true ? "paid" : "unknown";
	}
}

/** Whether the customer still owes money and should see settlement instructions. */
export function needsSettlement(state: OrderPaymentState): boolean {
	return state === "awaiting" || state === "partial";
}
