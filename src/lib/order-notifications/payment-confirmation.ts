/**
 * Partial-payment e-mail records (pure; no I/O), shared with MURIDEEN Studio.
 *
 * Every full payment is a Saleor transaction recorded by Studio, so Saleor sends « Paiement
 * confirmé » itself (Phase 10: the storefront's ORDER_FULLY_PAID fallback was removed; it raced
 * Saleor's own e-mail on orders paid by gift card at checkout). Studio still asks Saleor for one
 * « Paiement reçu » e-mail per partial payment and lists them here.
 */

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
