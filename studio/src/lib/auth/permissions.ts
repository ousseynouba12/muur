/**
 * Studio authorization model (pure). Every Studio page and server action names one
 * capability; the server checks it before doing anything (see session.ts).
 *
 * Two layers:
 * 1. Saleor permissions (from the staff member's permission groups) — Saleor enforces
 *    these again on every API call.
 * 2. Studio roles, for distinctions Saleor cannot express:
 *    - `owner`: user ID listed in STUDIO_OWNER_USER_IDS (deployment config, not grantable
 *      from Saleor). Required for settlement numbers.
 *    - `payments`: owners, or members of a group listed in STUDIO_PAYMENT_GROUP_IDS.
 *      Required to record settlements and refunds, and to cancel orders.
 *
 * Limitation: Saleor has a single MANAGE_ORDERS permission. A staff member who holds it can
 * still confirm payments or cancel orders directly through Saleor's API or Dashboard with
 * their own token; Studio roles restrict Studio only. See studio/README.md.
 */
import type { PermissionEnum } from "@studio/gql/graphql";
import type { StaffIdentity } from "./staff";

export type StudioRole = "owner" | "payments";

type Requirement = {
	/** All of these Saleor permissions are required. */
	permissions: readonly PermissionEnum[];
	/** Optional Studio role. */
	role?: StudioRole;
	/** Require a sign-in within this many seconds (sensitive changes). */
	recentAuthSeconds?: number;
};

export const RECENT_AUTH_SECONDS = 5 * 60;

export const CAPABILITIES = {
	"studio.access": { permissions: [] },
	"overview.view": { permissions: [] },
	"orders.view": { permissions: ["MANAGE_ORDERS"] },
	"orders.fulfill": { permissions: ["MANAGE_ORDERS"] },
	// Confirming an order (UNCONFIRMED → UNFULFILLED) is operational, not financial.
	"orders.confirm": { permissions: ["MANAGE_ORDERS"] },
	// Recording money received or refunded: Saleor itself requires HANDLE_PAYMENTS for these
	// transaction operations, and Studio adds the payments role.
	"orders.confirmPayment": { permissions: ["MANAGE_ORDERS", "HANDLE_PAYMENTS"], role: "payments" },
	"orders.refund": { permissions: ["MANAGE_ORDERS", "HANDLE_PAYMENTS"], role: "payments" },
	"orders.cancel": { permissions: ["MANAGE_ORDERS"], role: "payments" },
	// Collected and outstanding amounts (financial figures): payments role only.
	"finance.view": { permissions: ["MANAGE_ORDERS"], role: "payments" },
	"catalogue.manage": { permissions: ["MANAGE_PRODUCTS"] },
	// Deleting a product first checks the order history for it, which Saleor reads only
	// with MANAGE_ORDERS: without it, Studio cannot prove the product was never ordered.
	"catalogue.delete": { permissions: ["MANAGE_PRODUCTS", "MANAGE_ORDERS"] },
	"inventory.manage": { permissions: ["MANAGE_PRODUCTS"] },
	// The shop-wide low-stock threshold lives in the Studio channel's metadata, which Saleor
	// lets only MANAGE_CHANNELS write.
	"inventory.settings": { permissions: ["MANAGE_PRODUCTS", "MANAGE_CHANNELS"] },
	"customers.view": { permissions: ["MANAGE_USERS"] },
	"customers.edit": { permissions: ["MANAGE_USERS"] },
	// Internal notes live in the account's private metadata (Saleor: MANAGE_USERS).
	"customers.notes": { permissions: ["MANAGE_USERS"] },
	// Deactivating or reactivating a customer account: owner only.
	"customers.deactivate": { permissions: ["MANAGE_USERS"], role: "owner" },
	// Ma vitrine: the settings live in the channel's metadata, which Saleor lets only
	// MANAGE_CHANNELS write. Announcement bar and About page: content only.
	"vitrine.view": { permissions: ["MANAGE_PAGES"] },
	"vitrine.edit": { permissions: ["MANAGE_PAGES", "MANAGE_CHANNELS"] },
	// Banner, featured collections and « À découvrir » pick and check catalogue entries:
	// unpublished collections and products, and their channel listings, are visible in
	// Saleor only with MANAGE_PRODUCTS.
	"vitrine.merchandising": { permissions: ["MANAGE_PAGES", "MANAGE_CHANNELS", "MANAGE_PRODUCTS"] },
	// Instagram, TikTok, WhatsApp (where payment receipts are sent) and e-mail: owner only.
	// Changing WhatsApp additionally requires `settlement.manage` (recent sign-in) and a confirmation.
	"vitrine.contact": { permissions: ["MANAGE_CHANNELS"], role: "owner" },
	// Viewing the payment methods is owner-only; saving also requires a recent sign-in.
	"settlement.view": { permissions: [], role: "owner" },
	"settlement.manage": {
		permissions: ["MANAGE_CHANNELS"],
		role: "owner",
		recentAuthSeconds: RECENT_AUTH_SECONDS,
	},
	// Livraison (Ma vitrine): delivery areas are Saleor shipping methods (MANAGE_SHIPPING) and their
	// destinations live in the channel's metadata (MANAGE_CHANNELS). Not owner-only.
	"livraison.view": { permissions: ["MANAGE_SHIPPING"] },
	"livraison.manage": { permissions: ["MANAGE_SHIPPING", "MANAGE_CHANNELS"] },
	// Pickup is Saleor click & collect on the channel's warehouse: editing its address and turning
	// pickup on or off is a warehouse update, which Saleor allows only with MANAGE_PRODUCTS.
	"livraison.pickup": { permissions: ["MANAGE_SHIPPING", "MANAGE_CHANNELS", "MANAGE_PRODUCTS"] },
	// An order whose delivery area does not cover its address is held (no payment confirmation,
	// no shipment) until the payments role accepts it or cancels the order.
	"orders.deliveryReview": { permissions: ["MANAGE_ORDERS"], role: "payments" },
	// « Tarif sur devis »: setting and confirming a delivery request's fee. The order is updated
	// (MANAGE_ORDERS) through the area's pricing twin, listed for the call (MANAGE_SHIPPING).
	// Payments role only: preparation staff never change a delivery fee.
	// Resending a customer e-mail from « Notifications de la cliente » (Saleor's plugin sends the same
	// template again; nothing else is repeated). Payments role; preparation staff may resend only
	// « Prête au retrait » (with orders.fulfill).
	"orders.resendEmail": { permissions: ["MANAGE_ORDERS"], role: "payments" },
	"orders.deliveryQuote": { permissions: ["MANAGE_ORDERS", "MANAGE_SHIPPING"], role: "payments" },
	// Gift cards (Phase 8A). Payment staff: view, resend to the original recipient, restore what a
	// cancelled order used, refund a purchased card. Owner only (recent sign-in): create a card,
	// reveal a full code, send to another address, deactivate or reactivate. No free balance change.
	"giftcards.view": { permissions: ["MANAGE_GIFT_CARD"], role: "payments" },
	"giftcards.resend": { permissions: ["MANAGE_GIFT_CARD"], role: "payments" },
	"giftcards.restore": { permissions: ["MANAGE_GIFT_CARD", "MANAGE_ORDERS"], role: "payments" },
	"giftcards.refund": {
		permissions: ["MANAGE_GIFT_CARD", "MANAGE_ORDERS", "HANDLE_PAYMENTS"],
		role: "payments",
	},
	"giftcards.create": {
		permissions: ["MANAGE_GIFT_CARD"],
		role: "owner",
		recentAuthSeconds: RECENT_AUTH_SECONDS,
	},
	"giftcards.revealCode": {
		permissions: ["MANAGE_GIFT_CARD"],
		role: "owner",
		recentAuthSeconds: RECENT_AUTH_SECONDS,
	},
	"giftcards.resendOther": {
		permissions: ["MANAGE_GIFT_CARD"],
		role: "owner",
		recentAuthSeconds: RECENT_AUTH_SECONDS,
	},
	"giftcards.toggle": {
		permissions: ["MANAGE_GIFT_CARD"],
		role: "owner",
		recentAuthSeconds: RECENT_AUTH_SECONDS,
	},
	// An interrupted restoration or refund whose outcome Saleor's history does not show without
	// doubt is never repeated automatically: the owner checks the card history and decides.
	"giftcards.resolve": {
		permissions: ["MANAGE_GIFT_CARD", "MANAGE_ORDERS", "HANDLE_PAYMENTS"],
		role: "owner",
		recentAuthSeconds: RECENT_AUTH_SECONDS,
	},
	// « Écart carte cadeau »: recording that the customer paid the uncovered amount is a money
	// operation (payments role); accepting the loss is the owner's decision (recent sign-in).
	"giftcards.gap.settle": { permissions: ["MANAGE_ORDERS", "HANDLE_PAYMENTS"], role: "payments" },
	"giftcards.gap.writeoff": {
		permissions: ["MANAGE_ORDERS", "HANDLE_PAYMENTS"],
		role: "owner",
		recentAuthSeconds: RECENT_AUTH_SECONDS,
	},
	// « Promotions »: Saleor's single discount permission also allows writing from the Dashboard,
	// so only the owner holds it (no read-only access exists natively). Publishing the storefront's
	// offer descriptors writes the channel's metadata (MANAGE_CHANNELS).
	"promotions.manage": {
		permissions: ["MANAGE_DISCOUNTS", "MANAGE_CHANNELS"],
		role: "owner",
	},
	// « Statistiques » (Phase 9): owner and payments staff (MANAGE_ORDERS reads every figure needed,
	// including the gift cards used on each order).
	"stats.view": { permissions: ["MANAGE_ORDERS"], role: "payments" },
	// Internal component gallery (off unless STUDIO_COMPONENT_GALLERY=true): owners only.
	"gallery.view": { permissions: [], role: "owner" },
} as const satisfies Record<string, Requirement>;

export type Capability = keyof typeof CAPABILITIES;

export type RoleConfig = { ownerUserIds: ReadonlySet<string>; paymentGroupIds: ReadonlySet<string> };

export function resolveRoles(identity: StaffIdentity, config: RoleConfig): ReadonlySet<StudioRole> {
	const roles = new Set<StudioRole>();
	if (config.ownerUserIds.has(identity.id)) roles.add("owner");
	if (roles.has("owner") || identity.groups.some((group) => config.paymentGroupIds.has(group.id))) {
		roles.add("payments");
	}
	return roles;
}

export type AuthorizationContext = {
	permissions: ReadonlySet<PermissionEnum>;
	roles: ReadonlySet<StudioRole>;
	/** Seconds since the staff member last entered their password (null if unknown). */
	secondsSinceAuth: number | null;
};

export type CapabilityDecision =
	| { allowed: true }
	| { allowed: false; reason: "missing_permission" | "missing_role" | "reauthentication_required" };

export function checkCapability(context: AuthorizationContext, capability: Capability): CapabilityDecision {
	const requirement: Requirement = CAPABILITIES[capability];
	if (!requirement.permissions.every((permission) => context.permissions.has(permission))) {
		return { allowed: false, reason: "missing_permission" };
	}
	if (requirement.role && !context.roles.has(requirement.role)) {
		return { allowed: false, reason: "missing_role" };
	}
	if (
		requirement.recentAuthSeconds !== undefined &&
		(context.secondsSinceAuth === null || context.secondsSinceAuth > requirement.recentAuthSeconds)
	) {
		return { allowed: false, reason: "reauthentication_required" };
	}
	return { allowed: true };
}

export function grantedCapabilities(context: AuthorizationContext): Capability[] {
	return (Object.keys(CAPABILITIES) as Capability[]).filter((capability) => {
		const decision = checkCapability(context, capability);
		// Recent-auth is a moment-in-time condition, not a missing grant.
		return decision.allowed || decision.reason === "reauthentication_required";
	});
}
