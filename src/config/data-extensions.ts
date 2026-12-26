/**
 * Fork-owned data-layer extensions.
 *
 * Add cache profiles, webhook scopes, and operation registry entries here.
 * Do not edit `src/lib/saleor/`. Upstream Paper replaces that directory wholesale.
 *
 * GraphQL fields belong in `src/graphql/extensions/*.graphql`, spread by the
 * core documents. Loaders that are yours alone belong in `src/lib/custom/`.
 */

export type DataExtensionCacheProfile = {
	readonly id: string;
	readonly label: string;
	readonly cacheProfile: "catalog" | "menus" | "channels";
	readonly tagPattern: string;
	readonly pathPattern: string | null;
	readonly sharedTag?: string;
	readonly sharedTagPattern?: string;
};

export type DataExtensionWebhookScope = {
	entity: "product" | "category" | "collection" | "page" | "menu" | "channel";
	affectsListing: boolean;
};

export type DataExtensionOperation = {
	access: "cached" | "live" | "session" | "mutate";
	auth: "none" | "session" | "app";
	scope?: "channel-locale" | "locale" | "global";
};

export const dataExtensions: {
	profiles: Record<string, DataExtensionCacheProfile>;
	webhookScopes: Record<string, DataExtensionWebhookScope>;
	operations: Record<string, DataExtensionOperation>;
} = {
	profiles: {},
	webhookScopes: {},
	operations: {
		// MURIDEEN homepage rails + /collections index (src/lib/custom/).
		StorefrontCollections: { access: "cached", auth: "none", scope: "channel-locale" },
		// Automatic "À découvrir" selection (latest created — editing never makes a product new).
		LatestProducts: { access: "cached", auth: "none", scope: "channel-locale" },
		// Manual "À découvrir" selection + favourites (src/lib/custom/).
		ProductsBySlugs: { access: "cached", auth: "none", scope: "channel-locale" },
		// « Ma vitrine » manual « À découvrir » selection by id (src/lib/custom/).
		ProductsByIds: { access: "cached", auth: "none", scope: "channel-locale" },
		// Catalogue category pills (src/lib/custom/).
		StorefrontCategories: { access: "cached", auth: "none", scope: "channel-locale" },
		// Merchant settlement settings — channel public metadata (src/lib/merchant-settings/).
		ChannelMerchantSettings: { access: "cached", auth: "none", scope: "channel-locale" },
		// « Livraison » checks in checkout server actions: live, never cached (src/lib/custom/delivery-settings.ts).
		ChannelDeliverySettingsLive: { access: "live", auth: "none" },
		// « Retrait » (Saleor click & collect): the checkout's pickup points, and leaving pickup
		// (Saleor refuses an address change while a pickup point is set). Checkout id = credential.
		checkoutCollectionPoints: { access: "live", auth: "none" },
		checkoutDeliveryMethodClear: { access: "mutate", auth: "none" },
		// « Offre sur le panier » (src/lib/custom/auto-offer-sync.ts): non-secret offer
		// descriptors in the channel's public metadata (live), and the checkout's voucher. The
		// hidden voucher codes are derived server-side; the checkout id is the credential.
		ChannelPromotionSettingsLive: { access: "live", auth: "none" },
		AutoOfferCheckout: { access: "live", auth: "none" },
		NationalDeliveryCheckout: { access: "live", auth: "none" },
		NationalDeliveryOffer: { access: "live", auth: "none" },
		AutoOfferApply: { access: "mutate", auth: "session" },
		AutoOfferRemove: { access: "mutate", auth: "session" },
		NationalDeliverySelect: { access: "mutate", auth: "session" },
		// Studio write path (src/lib/custom/merchant-settlement-admin.ts). Authenticated with an
		// explicit Authorization header carrying SALEOR_SETTINGS_APP_TOKEN (least privilege:
		// MANAGE_CHANNELS only), not the general SALEOR_APP_TOKEN.
		MerchantSettlementSettingsAdmin: { access: "live", auth: "none" },
		MerchantSettlementSettingsUpdate: { access: "mutate", auth: "none" },
		// Payment-confirmation e-mail on ORDER_FULLY_PAID (src/lib/custom/order-payment-notification.ts).
		// Explicit Authorization header with SALEOR_NOTIFICATIONS_APP_TOKEN (MANAGE_ORDERS only).
		OrderPaymentNotificationState: { access: "live", auth: "none" },
		OrderPaymentNotificationClaim: { access: "mutate", auth: "none" },
		OrderPaymentNotificationRelease: { access: "mutate", auth: "none" },
		OrderPaymentConfirmationTrigger: { access: "mutate", auth: "none" },
	},
};
