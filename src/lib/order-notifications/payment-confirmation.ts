/**
 * Payment-confirmation e-mail for manual settlement (pure rules; no I/O).
 *
 * Saleor 3.23 sends its payment-confirmation e-mail natively only on the payment-gateway
 * path. `orderMarkAsPaid` in the channel's transaction flow fires the ORDER_FULLY_PAID
 * webhook but sends nothing, so the storefront's webhook endpoint asks Saleor's own plugin
 * to send it (`externalNotificationTrigger`). These rules decide, from a fresh read of the
 * order (never the webhook body), whether that trigger must run.
 */

/** Order private-metadata key recording that the trigger ran (idempotency across retries). */
export const PAYMENT_CONFIRMATION_CLAIM_KEY = "murideen.notifications.payment_confirmation";

/** Saleor `externalEventType` routed by the User emails plugin to its payment template. */
export const PAYMENT_CONFIRMATION_EVENT_TYPE = "order_payment_confirmation";

/**
 * Order private-metadata key where MURIDEEN Studio lists the partial-payment e-mails it asked
 * Saleor to send (JSON array, one entry per recorded payment). They use the same Saleor template
 * and are recorded as the same « e-mail sent: payment confirmation » event as the full-payment
 * e-mail, so only events beyond this count mean the full-payment e-mail went out.
 */
export const PARTIAL_PAYMENT_NOTICES_KEY = "murideen.notifications.partial_payments";

export type PartialPaymentNotice = { ref: string; at: string; amount: number };

export function parsePartialNotices(raw: string | null | undefined): PartialPaymentNotice[] {
	if (!raw) return [];
	try {
		const value = JSON.parse(raw) as unknown;
		return Array.isArray(value)
			? value.filter(
					(entry): entry is PartialPaymentNotice =>
						typeof entry === "object" &&
						entry !== null &&
						typeof (entry as PartialPaymentNotice).ref === "string",
				)
			: [];
	} catch {
		return [];
	}
}

/** Was the full-payment e-mail already sent (« e-mail sent » events beyond the partial ones)? */
export function fullPaymentEmailSent(
	events: readonly ({ type?: string | null; emailType?: string | null } | null)[] | null | undefined,
	partialNotices: string | null | undefined,
): boolean {
	const sent = (events ?? []).filter(
		(event) => event?.type === "EMAIL_SENT" && event.emailType === "PAYMENT_CONFIRMATION",
	).length;
	return sent > parsePartialNotices(partialNotices).length;
}

export type PaymentNotificationOrderState = {
	id: string;
	chargeStatus: string;
	userEmail?: string | null;
	total?: { gross: { amount: number } } | null;
	channel: { slug: string };
	claim?: string | null;
	events?: readonly ({ type?: string | null; emailType?: string | null } | null)[] | null;
};

export type PaymentConfirmationDecision =
	| { send: true; channel: string }
	| {
			send: false;
			reason:
				| "order_not_found"
				| "not_fully_paid"
				| "no_recipient"
				| "already_sent"
				| "already_triggered"
				| "paid_at_creation";
	  };

const FULLY_PAID = new Set(["FULL", "OVERCHARGED"]);

export function decidePaymentConfirmation(
	order: PaymentNotificationOrderState | null | undefined,
): PaymentConfirmationDecision {
	if (!order) return { send: false, reason: "order_not_found" };
	// Saleor is the source of truth: a forged or stale event never sends a "paid" e-mail.
	if (!FULLY_PAID.has(order.chargeStatus)) return { send: false, reason: "not_fully_paid" };
	if (!order.userEmail?.trim()) return { send: false, reason: "no_recipient" };
	// Sent before (natively by a payment gateway, or by an earlier trigger that completed). Any
	// payment e-mail counts, Studio's partial-payment ones included: after a recorded payment
	// Saleor refuses orderMarkAsPaid, so the full payment is a transaction and Saleor sends
	// « Paiement confirmé » itself — this fallback must not send a second one.
	const alreadySent = (order.events ?? []).some(
		(event) => event?.type === "EMAIL_SENT" && event.emailType === "PAYMENT_CONFIRMATION",
	);
	if (alreadySent) return { send: false, reason: "already_sent" };
	// Nothing to pay (gift cards cover it, or a free order): Saleor created the order already paid
	// and sends « Paiement confirmé » itself, possibly after this webhook — never a second one.
	if (order.total && order.total.gross.amount <= 0.0005) return { send: false, reason: "paid_at_creation" };
	if (order.claim) return { send: false, reason: "already_triggered" };
	return { send: true, channel: order.channel.slug };
}

/**
 * Order id from an ORDER_FULLY_PAID delivery: the subscription payload documented in
 * docs/murideen/EMAILS.md (`{ order: { id } }`), or Saleor's legacy list payload.
 */
export function extractOrderIdFromWebhookPayload(payload: unknown): string | null {
	const candidate = Array.isArray(payload) ? payload[0] : payload;
	if (!candidate || typeof candidate !== "object") return null;
	const record = candidate as Record<string, unknown>;
	const order =
		record.order && typeof record.order === "object" ? (record.order as Record<string, unknown>) : record;
	const id = order.id;
	return typeof id === "string" && /^[A-Za-z0-9+/=_-]{4,200}$/.test(id) ? id : null;
}
