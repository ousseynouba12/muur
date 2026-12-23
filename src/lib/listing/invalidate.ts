import {
	CACHE_PROFILES,
	buildCatchAllTag,
	buildTag,
	bustListingAllOnProductEvent,
	type CacheProfile,
	type PaperCacheLifeProfile,
	type WebhookEntity,
} from "@/lib/saleor";

export type ListingTag = { tag: string; profile: PaperCacheLifeProfile };

export type ListingInvalidationTarget = {
	slug?: string;
	categorySlug?: string;
	/**
	 * `undefined` — payload did not say, use the channel catch-all.
	 * `[]` — known to be in no collection.
	 */
	collectionSlugs?: string[];
	/**
	 * Slugs of the product category's ancestors (`category.ancestors` in an enriched
	 * payload). A parent category grid lists its subcategories' products, so those grids
	 * change too. `undefined` — payload did not say, use the category catch-all.
	 */
	categoryAncestorSlugs?: string[];
	/**
	 * The event may have moved the product to another category or changed its collections
	 * (`product_updated` — also what Saleor emits for collectionAddProducts /
	 * collectionRemoveProducts — or a manual POST). Saleor only sends the new state, so the
	 * category or collection the product left is unknown: use the category and collection
	 * catch-alls, which refresh the old and the new grids, and the collection cards.
	 */
	membershipMayHaveChanged?: boolean;
};

/** Events after which the product's previous category or collections are unknown. */
const MEMBERSHIP_CHANGING_EVENTS = new Set(["product_updated"]);

/**
 * Tag of the cached category navigation (header dropdown, mobile drawer, catalogue pills).
 * It hides branches without products in the channel, so publishing the first product of a
 * category (or moving or removing the last one) changes it: product and category events
 * refresh it along with the listing grids.
 */
export const CATEGORY_NAVIGATION_TAG_PARAMS = { slug: "nav" } as const;

function categoryNavigationTag(): ListingTag {
	return {
		tag: buildTag(CACHE_PROFILES.categories, CATEGORY_NAVIGATION_TAG_PARAMS),
		profile: CACHE_PROFILES.categories.cacheProfile,
	};
}

/**
 * Every cached collection entry (`collections` shared tag): the collection pages' own data,
 * the `/collections` index and the homepage rails (keyed by their slug lists, so they
 * cannot be named one by one). Collections are few; publishing, renaming, deleting a
 * collection or changing its products must not leave a stale card or a dead link.
 */
function collectionCardsTag(): ListingTag {
	return {
		tag: CACHE_PROFILES.collections.sharedTag ?? "collections",
		profile: CACHE_PROFILES.collections.cacheProfile,
	};
}

/**
 * A category's name is printed on product cards and in product-page breadcrumbs, wherever
 * the products are listed: renaming it (`category_updated`, rare) refreshes every grid of the
 * channel and the product pages, not only the category's own page.
 */
function categoryShownOnProducts(channel: string): ListingTag[] {
	return [
		{
			tag: buildTag(CACHE_PROFILES.listingAll, { channel }),
			profile: CACHE_PROFILES.listingAll.cacheProfile,
		},
		listingTag(CACHE_PROFILES.listingCategory, channel, undefined),
		listingTag(CACHE_PROFILES.listingCollection, channel, undefined),
		{
			tag: CACHE_PROFILES.products.sharedTag ?? "products",
			profile: CACHE_PROFILES.products.cacheProfile,
		},
	];
}

function listingTag(profile: CacheProfile, channel: string, slug: string | undefined): ListingTag {
	return {
		tag: slug ? buildTag(profile, { slug, channel }) : buildCatchAllTag(profile, channel),
		profile: profile.cacheProfile,
	};
}

/**
 * Sharded listing tags for one product, category, or collection event.
 * Stock and metadata must not call this — see `listingTagsForDelivery`.
 */
export function planListingTags(
	entity: "product" | "category" | "collection",
	parsed: ListingInvalidationTarget,
	channel: string,
): ListingTag[] {
	switch (entity) {
		case "product": {
			const tags: ListingTag[] = [];
			if (bustListingAllOnProductEvent()) {
				tags.push({
					tag: buildTag(CACHE_PROFILES.listingAll, { channel }),
					profile: CACHE_PROFILES.listingAll.cacheProfile,
				});
			}
			const categoryKnown =
				!parsed.membershipMayHaveChanged && parsed.categorySlug && parsed.categoryAncestorSlugs !== undefined;
			if (categoryKnown) {
				for (const categorySlug of [parsed.categorySlug, ...(parsed.categoryAncestorSlugs ?? [])]) {
					tags.push(listingTag(CACHE_PROFILES.listingCategory, channel, categorySlug));
				}
			} else {
				tags.push(listingTag(CACHE_PROFILES.listingCategory, channel, undefined));
			}
			if (parsed.collectionSlugs && !parsed.membershipMayHaveChanged) {
				for (const collectionSlug of parsed.collectionSlugs) {
					tags.push(listingTag(CACHE_PROFILES.listingCollection, channel, collectionSlug));
				}
			} else {
				tags.push(listingTag(CACHE_PROFILES.listingCollection, channel, undefined));
			}
			if (parsed.membershipMayHaveChanged) tags.push(collectionCardsTag());
			tags.push(categoryNavigationTag());
			return tags;
		}
		case "category":
			return [listingTag(CACHE_PROFILES.listingCategory, channel, parsed.slug), categoryNavigationTag()];
		case "collection":
			return [listingTag(CACHE_PROFILES.listingCollection, channel, parsed.slug), collectionCardsTag()];
	}
}

/**
 * Tags to bust for one webhook delivery.
 * A missing scope (manual POST) still busts listings. `affectsListing: false`
 * (stock, metadata) busts none.
 */
export function listingTagsForDelivery(
	eventScope: { entity: WebhookEntity; affectsListing: boolean } | null,
	parsedType: string,
	parsed: ListingInvalidationTarget,
	channel: string,
	/** `saleor-event` header; `null`/absent for a manual POST. */
	event?: string | null,
): ListingTag[] {
	if (eventScope && !eventScope.affectsListing) return [];
	const entity = eventScope?.entity ?? parsedType;
	if (entity !== "product" && entity !== "category" && entity !== "collection") return [];
	const name = event?.trim().toLowerCase();
	const membershipMayHaveChanged = !name || MEMBERSHIP_CHANGING_EVENTS.has(name);
	const tags = planListingTags(entity, { ...parsed, membershipMayHaveChanged }, channel);
	if (entity === "category" && name === "category_updated") tags.push(...categoryShownOnProducts(channel));
	return tags;
}
