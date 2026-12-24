/** Normalized storefront marketing copy — provider-agnostic contract (v1). */
export const STOREFRONT_CONTENT_VERSION = 1 as const;

/**
 * Channel-wide commerce policies — the single source of truth for facts that copy
 * only *describes* (free-shipping threshold, returns window). These are structured
 * values (not strings): channel-scoped, locale-independent, and consumed by logic
 * (cart progress math) as well as interpolated into copy via `{placeholder}` tokens.
 */
export type ShippingPolicy = {
	/**
	 * Order subtotal in the channel currency required to unlock free shipping.
	 * `null` means the channel runs no free-shipping program (hide the progress bar,
	 * the "free delivery over" trust signal, and the announcement threshold).
	 */
	freeShippingThreshold: number | null;
};

export type ReturnsPolicy = {
	/** Number of days a customer has to return an order. */
	windowDays: number;
};

export type StorefrontPolicies = {
	shipping: ShippingPolicy;
	returns: ReturnsPolicy;
};

export type AnnouncementBarContent = {
	/** Master switch — `false` hides the bar regardless of message (merchant toggle). */
	enabled?: boolean;
	/**
	 * Optional campaign slug for dismissal persistence. When empty (default), dismissals
	 * are keyed by a hash of `message` + `href` + `linkLabel` — copy edits re-show the
	 * bar. Set `announcement-id` in Saleor (or here in code) to pin dismissal across
	 * message tweaks. See `resolveAnnouncementDismissKey` in `announcement-dismiss-key.ts`.
	 */
	id: string;
	message: string;
	href: string | null;
	linkLabel: string | null;
	dismissible: boolean;
};

export type HomepageHeroContent = {
	/** Short overline above the hero heading. Optional — rendered only when set. */
	eyebrow?: string;
	heading: string;
	subheading: string;
	primaryCtaLabel: string;
	/** Set only when Saleor storefront-homepage model provides hero-image (FILE). */
	backgroundImage?: string | null;
	/** Optional art-directed portrait crop for < 768px. Falls back to `backgroundImage`. */
	mobileImage?: string | null;
	/** Alt text for the hero photograph (describe the look, not "hero image"). */
	imageAlt?: string;
	/**
	 * Saleor collection slug the CTA opens. Validated against the current channel at
	 * render time; when empty/unavailable the CTA falls back to the first featured
	 * collection, then to the catalogue. Never a hardcoded route.
	 */
	collectionSlug?: string;
	/**
	 * Set by « Ma vitrine »: the CTA opens this Saleor collection (by id, slug resolved at
	 * render time), or all creations when `ctaTarget` is `all`. Unavailable → same fallback.
	 */
	collectionId?: string;
	ctaTarget?: "collection" | "all";
	/** CSS object-position keyword for the photograph (« Ma vitrine » framing). */
	imagePosition?: "center" | "top" | "bottom" | "left" | "right";
	/**
	 * « Ma vitrine » « Image de la collection sélectionnée »: show the current cover image of the
	 * CTA collection (resolved at render time); the signature motif when it has none.
	 */
	useCollectionImage?: boolean;
};

/** Max homepage collection cards (MURIDEEN business rule). */
export const FEATURED_COLLECTIONS_MAX = 4;
/** Max homepage "À découvrir" products (MURIDEEN business rule). */
export const FEATURED_PRODUCTS_MAX = 8;

export type HomepageFeaturedCollectionsContent = {
	enabled: boolean;
	heading: string;
	ctaLabel: string;
	/**
	 * Ordered Saleor collection slugs (max {@link FEATURED_COLLECTIONS_MAX}). Unpublished
	 * or channel-unavailable entries are dropped. Empty → the first published
	 * collections of the channel (automatic fallback).
	 */
	collectionSlugs: readonly string[];
	/**
	 * Set by « Ma vitrine » (ordered Saleor ids). When defined it replaces `collectionSlugs`
	 * and the automatic fallback: an empty list hides the section, and unavailable entries
	 * are dropped without being replaced.
	 */
	collectionIds?: readonly string[];
};

export type FeaturedProductsMode = "automatic" | "manual";

export type HomepageFeaturedProductsContent = {
	enabled: boolean;
	heading: string;
	ctaLabel: string;
	/** `automatic` = latest published in channel · `manual` = `productSlugs` in order. */
	mode: FeaturedProductsMode;
	/**
	 * Merchant's manual selection (max {@link FEATURED_PRODUCTS_MAX}), kept even while
	 * `mode` is `automatic` so switching back restores it.
	 */
	productSlugs: readonly string[];
	/**
	 * Set by « Ma vitrine » (ordered Saleor ids). When defined it replaces `productSlugs`:
	 * in manual mode, no visible pick hides the section (never refilled automatically).
	 */
	productIds?: readonly string[];
};

export type HomepageFeaturedCollectionContent = {
	heading: string;
	/** Saleor collection slug for the product grid (Dashboard: Featured collection reference). */
	collectionSlug: string;
	limit: number;
};

export type HomepageBrandStoryContent = {
	heading: string;
	paragraphs: readonly string[];
};

export type HomepageColumnContent = {
	title: string;
	text: string;
};

export type HomepageValuesContent = {
	heading: string;
	columns: readonly HomepageColumnContent[];
	columnsDesktop: 2 | 3;
};

export type HomepageEditorialContent = {
	heading: string;
	paragraphs: readonly string[];
	imagePosition: "left" | "right";
	ctaLabel: string;
	/** Editorial image URL; falls back to the brand placeholder when unset. */
	image?: string | null;
	imageAlt?: string;
};

/**
 * Copy for the shop-by-category tiles. The tiles themselves are derived from the
 * catalog (categories) in the page; only the section heading/eyebrow are editable.
 */
export type HomepageCategoriesContent = {
	heading: string;
	eyebrow?: string;
};

export type HomepagePhotoCredit = {
	name: string;
	href: string;
};

export type HomepageContent = {
	hero: HomepageHeroContent;
	featuredCollections: HomepageFeaturedCollectionsContent;
	featuredProducts: HomepageFeaturedProductsContent;
	featuredCollection: HomepageFeaturedCollectionContent;
	categories: HomepageCategoriesContent;
	/** Photographer attribution for hero + category lifestyle images. */
	photoCredits: readonly HomepagePhotoCredit[];
	brandStory: HomepageBrandStoryContent;
	values: HomepageValuesContent;
	editorial: HomepageEditorialContent;
};

export type CartEmptyContent = {
	title: string;
	body: string;
	ctaLabel: string;
};

export type CartTrustContent = {
	/** Prefix before a formatted money amount (e.g. "Free delivery over"). */
	freeShippingPrefix: string;
	returnsLabel: string;
};

/**
 * Editorial cart-drawer copy only. Functional drawer chrome (totals, buttons, a11y
 * labels, item count) lives in the code-owned i18n catalog (`messages/*.json`,
 * namespace `cart.drawer`) — see ADR 0002.
 */
export type CartDrawerContent = {
	title: string;
	/** e.g. `Add {amount} more for free shipping` — `{amount}` is pre-formatted money */
	addForFreeShipping: string;
	freeShippingQualified: string;
};

export type CartContent = {
	empty: CartEmptyContent;
	trust: CartTrustContent;
	drawer: CartDrawerContent;
};

export type CheckoutEmptyCartContent = {
	title: string;
	body: string;
	startShoppingLabel: string;
	goBackLabel: string;
};

export type CheckoutEmptySessionContent = {
	title: string;
	message: string;
};

export type CheckoutTrustContent = {
	secureCheckout: string;
	stripeProcessor: string;
};

export type CheckoutContent = {
	emptyCart: CheckoutEmptyCartContent;
	emptySession: CheckoutEmptySessionContent;
	marketingOptInLabel: string;
	trust: CheckoutTrustContent;
};

export type StorefrontChromeContent = {
	announcementBar: AnnouncementBarContent;
	nav: NavChromeContent;
};

export type NavChromeContent = {
	/** Top-level “All products” link in the mega menu. */
	allProductsLabel: string;
	/** Footer link in mega menu panels — e.g. `View all {label}`. */
	viewAllLabel: string;
};

/**
 * Editorial listing copy. Breadcrumb labels (Home / Products) are functional chrome and
 * live in the code-owned i18n catalog (`messages/*.json`, namespace `productsListing`).
 */
export type ProductsListingContent = {
	title: string;
	description: string;
};

/** Editorial About page (`/a-propos`). Founder block renders only when provided. */
export type AboutContent = {
	eyebrow?: string;
	title: string;
	intro: string;
	paragraphs: readonly string[];
	image?: string | null;
	imageAlt?: string;
	founder?: {
		name: string;
		role?: string;
		bio: readonly string[];
		image?: string | null;
	} | null;
};

/** Collections index (`/collections`). */
export type CollectionsIndexContent = {
	title: string;
	description: string;
};

export type StorefrontSurfacesContent = {
	homepage: HomepageContent;
	about: AboutContent;
	collections: CollectionsIndexContent;
	products: ProductsListingContent;
	cart: CartContent;
	checkout: CheckoutContent;
};

/**
 * Brand contact channels. Unverified details stay `null` — the footer omits them
 * rather than showing invented numbers or addresses.
 */
export type ContactContent = {
	instagram: string | null;
	/** TikTok profile URL (« Ma vitrine »). Absent or `null`: no link. */
	tiktok?: string | null;
	email: string | null;
	/** Optional info pages (Saleor Page slugs served at `/pages/{slug}`). */
	pages: {
		contact: string | null;
		delivery: string | null;
		returns: string | null;
		legal: string | null;
		privacy: string | null;
	};
};

/**
 * Manual settlement (no online payment): the customer places a real unpaid Saleor
 * order, pays by mobile money outside the site, then sends the receipt on WhatsApp
 * (merchant settings, see `@/lib/merchant-settings`). The merchant marks the order as paid in Saleor after checking.
 *
 * Provider credentials and gateway settings stay in the Saleor Dashboard — this is
 * customer-facing copy only.
 */
export type ManualSettlementContent = {
	/** When true the checkout's last step is "Confirmation" and no gateway UI is shown. */
	enabled: boolean;
	/**
	 * Verified, brand-approved settlement steps. Empty → the generic steps from the
	 * code-owned i18n catalog (`checkout.settlement.steps`).
	 */
	instructions: readonly string[];
	/** Optional extra note (e.g. processing hours). `null` hides it. */
	infoMessage: string | null;
};

export type PaymentContent = {
	manualSettlement: ManualSettlementContent;
};

export type StorefrontContent = {
	version: typeof STOREFRONT_CONTENT_VERSION;
	/** « Ma vitrine » revision this content was built from (`null`: never saved from Studio). */
	settingsRevision?: string | null;
	policies: StorefrontPolicies;
	contact: ContactContent;
	payment: PaymentContent;
	chrome: StorefrontChromeContent;
	surfaces: StorefrontSurfacesContent;
};

export type ContentProviderId = "code" | "saleor" | "url";

export type StorefrontContentRequest = {
	channel: string;
	/** URL locale slug (`en`, `pl`) — passed to Saleor `languageCode` when provider is `saleor`. */
	locale?: string;
};
