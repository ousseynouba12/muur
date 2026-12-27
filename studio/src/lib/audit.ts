/**
 * Structured audit log for sensitive Studio actions (stdout, one JSON line per event).
 * Credentials and tokens are always redacted; e-mail addresses are masked; callers pass
 * only what the audit needs (ids, outcome), never customer data.
 */
// Gift card codes are never passed to the audit; any field named like one is redacted anyway.
const SECRET_KEY = /token|password|secret|authorization|cookie|giftcardcode|fullcode|^code$/i;

export function maskEmail(email: string): string {
	const [local = "", domain = ""] = email.trim().toLowerCase().split("@");
	if (!domain) return "***";
	return `${local.slice(0, 2)}***@${domain}`;
}

export function redactAuditFields(fields: Record<string, unknown>): Record<string, unknown> {
	return Object.fromEntries(
		Object.entries(fields).map(([key, value]) => {
			if (SECRET_KEY.test(key)) return [key, "[redacted]"];
			if (key.toLowerCase().includes("email") && typeof value === "string") return [key, maskEmail(value)];
			return [key, value];
		}),
	);
}

export type AuditEvent =
	| "auth.sign_in.succeeded"
	| "auth.sign_in.failed"
	| "auth.sign_in.refused"
	| "auth.sign_in.rate_limited"
	| "auth.reauth.succeeded"
	| "auth.reauth.failed"
	| "auth.sign_out"
	| "auth.sign_out_everywhere"
	| "auth.session.refreshed"
	| "auth.session.refresh_failed"
	| "authz.denied"
	| "giftcards.created"
	| "giftcards.create.duplicate"
	| "giftcards.code_revealed"
	| "giftcards.resent"
	| "giftcards.deactivated"
	| "giftcards.activated"
	| "giftcards.restored"
	| "giftcards.restore.duplicate"
	| "giftcards.restore.uncertain"
	| "giftcards.refund.card_deactivated"
	| "giftcards.refund.card_zeroed"
	| "giftcards.refund.recorded"
	| "giftcards.refund.unclear"
	| "giftcards.refund.amount_reduced"
	| "giftcards.restore.unclear"
	| "giftcards.resolve.restore_confirmed"
	| "giftcards.resolve.restore_applied"
	| "giftcards.resolve.refund_movement"
	| "giftcards.resolve.refund_restart"
	| "giftcards.gap.blocked"
	| "giftcards.gap.paid"
	| "giftcards.gap.loss"
	| "giftcards.gap.refunded"
	| "stats.refreshed"
	| "stats.rejected"
	| "promotions.created"
	| "promotions.updated"
	| "promotions.activated"
	| "promotions.terminated"
	| "promotions.duplicated"
	| "promotions.deleted"
	| "promotions.published"
	| "promotions.rejected"
	| "giftcards.gap.duplicate"
	| "orders.confirmed"
	| "orders.canceled"
	| "orders.fulfilled"
	| "orders.settlement.recorded"
	| "orders.settlement.duplicate"
	| "orders.refund.recorded"
	| "orders.refund.duplicate"
	| "orders.action.rejected"
	| "orders.action.failed"
	| "catalogue.product.created"
	| "catalogue.product.updated"
	| "catalogue.product.published"
	| "catalogue.product.unpublished"
	| "catalogue.product.duplicated"
	| "catalogue.product.deleted"
	| "catalogue.variant.deleted"
	| "catalogue.media.changed"
	| "catalogue.action.rejected"
	| "catalogue.action.failed"
	| "catalogue.category.created"
	| "catalogue.category.updated"
	| "catalogue.category.deleted"
	| "catalogue.category.products_moved"
	| "catalogue.collection.created"
	| "catalogue.collection.updated"
	| "catalogue.collection.published"
	| "catalogue.collection.unpublished"
	| "catalogue.collection.deleted"
	| "catalogue.collection.products_changed"
	| "catalogue.collection.reordered"
	| "catalogue.collection.sync_failed"
	| "inventory.stock.adjusted"
	| "inventory.stock.restocked"
	| "inventory.stock.uncertain"
	| "inventory.stock.reconciled"
	| "inventory.threshold.updated"
	| "inventory.action.rejected"
	| "inventory.action.failed"
	| "customers.created"
	| "customers.updated"
	| "customers.deactivated"
	| "customers.reactivated"
	| "customers.address.changed"
	| "customers.note.added"
	| "customers.note.removed"
	| "customers.action.rejected"
	| "customers.action.failed"
	| "vitrine.section.saved"
	| "vitrine.section.reset"
	| "vitrine.image.uploaded"
	| "vitrine.refresh.requested"
	| "vitrine.settlement.updated"
	| "vitrine.whatsapp.updated"
	| "vitrine.action.rejected"
	| "vitrine.action.failed"
	| "livraison.area.created"
	| "livraison.area.updated"
	| "livraison.area.activated"
	| "livraison.area.deactivated"
	| "livraison.area.deleted"
	| "livraison.areas.reordered"
	| "livraison.pickup.updated"
	| "livraison.action.rejected"
	| "livraison.action.failed"
	| "livraison.pricing.listing_removed"
	| "orders.delivery.held"
	| "orders.delivery.accepted"
	| "livraison.free_delivery.enabled"
	| "livraison.free_delivery.updated"
	| "livraison.free_delivery.disabled"
	| "orders.delivery.quote.priced"
	| "orders.delivery.quote.pricing_failed"
	| "orders.delivery.quote.pricing_unverified"
	| "orders.delivery.quote.rechecked"
	| "orders.delivery.quote.agreed"
	| "orders.delivery.quote.confirmed"
	| "orders.delivery.quote.waived"
	| "orders.delivery.quote.blocked"
	| "orders.delivery.phone_missing"
	| "orders.notification.sent"
	| "orders.notification.failed"
	| "orders.notification.resent"
	| "orders.pickup.ready";

export function audit(event: AuditEvent, fields: Record<string, unknown> = {}): void {
	console.info(
		JSON.stringify({
			at: new Date().toISOString(),
			scope: "studio.audit",
			event,
			...redactAuditFields(fields),
		}),
	);
}
