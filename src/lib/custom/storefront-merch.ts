import "server-only";

import {
	LatestProductsDocument,
	ProductsBySlugsDocument,
	StorefrontCategoriesDocument,
	type StorefrontCategoriesQuery,
	StorefrontCollectionsDocument,
	type ProductListItemFragment,
} from "@/gql/graphql";
import { graphqlLanguageCodeVariables } from "@/lib/graphql-locale";
import { buildSaleorSrcSet } from "@/lib/images";
import { pickTranslatedName, pickTranslatedSlug } from "@/lib/saleor-translations";
import { CATEGORY_NAVIGATION_TAG_PARAMS } from "@/lib/listing/invalidate";
import { CACHE_PROFILES, cachedQuery, liveQuery } from "@/lib/saleor";
import { buildCategoryTree, type CategoryNode, type FlatCategory } from "@/lib/catalog/category-tree";
import {
	FEATURED_COLLECTIONS_MAX,
	FEATURED_PRODUCTS_MAX,
	type HomepageFeaturedProductsContent,
} from "@/lib/content/types";

/**
 * MURIDEEN merchandising loaders (homepage rails, /collections index, favourites).
 *
 * Every read is anonymous and channel-scoped, so Saleor itself drops anything that
 * is unpublished or not visible in the current channel. Content references (slugs)
 * that no longer resolve simply disappear — the UI never renders a dead card.
 * Failures throw (never cache an outage as an empty rail) — see data-access rule.
 */

/** Normalized collection card (presentation-ready, server-built). */
export type CollectionCardView = {
	id: string;
	name: string;
	slug: string;
	/** Translated slug for the URL. */
	urlSlug: string;
	description: string | null;
	image: string | null;
	imageSrcSet?: string;
	imageAlt: string;
	/** Products visible in this channel. */
	productCount: number | null;
};

const COLLECTIONS_INDEX_LIMIT = 48;

async function fetchCollections(channel: string, localeSlug: string, slugs: readonly string[] | null) {
	"use cache";
	const data = await cachedQuery(StorefrontCollectionsDocument, {
		profile: CACHE_PROFILES.collections,
		tag: { slug: slugs?.length ? `rail:${slugs.join(",")}` : "index" },
		variables: {
			channel,
			first: slugs?.length ? slugs.length : COLLECTIONS_INDEX_LIMIT,
			filter: slugs?.length ? { slugs: [...slugs] } : undefined,
			...graphqlLanguageCodeVariables(localeSlug),
		},
	});
	return data.collections?.edges.map(({ node }) => node) ?? [];
}

type CollectionNode = Awaited<ReturnType<typeof fetchCollections>>[number];

function toCollectionCard(node: CollectionNode): CollectionCardView {
	const name = pickTranslatedName(node);
	const fallbackThumb = node.products?.edges[0]?.node.thumbnail;
	const image = node.backgroundImage?.url ?? fallbackThumb?.url ?? null;
	return {
		id: node.id,
		name,
		slug: node.slug,
		urlSlug: pickTranslatedSlug(node),
		description: node.seoDescription?.trim() || null,
		image,
		// Always a Saleor rung srcset → plain <img> on the Saleor CDN (no optimizer hop).
		imageSrcSet: node.backgroundImage?.url
			? buildSaleorSrcSet([
					{ width: 512, url: node.backgroundImage512?.url },
					{ width: 1024, url: node.backgroundImage.url },
				])
			: buildSaleorSrcSet([
					{ width: 512, url: node.products?.edges[0]?.node.thumbnail512?.url },
					{ width: 1024, url: fallbackThumb?.url },
				]),
		imageAlt: node.backgroundImage?.alt || fallbackThumb?.alt || name,
		productCount: node.products?.totalCount ?? null,
	};
}

/** All collections published in the channel (for `/collections`). */
export async function getAllCollections(channel: string, localeSlug: string): Promise<CollectionCardView[]> {
	const nodes = await fetchCollections(channel, localeSlug, null);
	return nodes.map(toCollectionCard);
}

/**
 * Homepage "Nos collections." — merchant-ordered slugs, max 4, channel-valid only.
 * Empty selection → the first published collections that actually contain products.
 */
export async function getFeaturedCollections(
	channel: string,
	localeSlug: string,
	slugs: readonly string[],
): Promise<CollectionCardView[]> {
	const wanted = [...new Set(slugs.map((s) => s.trim()).filter(Boolean))].slice(0, FEATURED_COLLECTIONS_MAX);

	if (wanted.length === 0) {
		const all = await getAllCollections(channel, localeSlug);
		return all.filter((c) => (c.productCount ?? 0) > 0).slice(0, FEATURED_COLLECTIONS_MAX);
	}

	const nodes = await fetchCollections(channel, localeSlug, wanted);
	const bySlug = new Map(nodes.map((node) => [node.slug, node]));
	return wanted.flatMap((slug) => {
		const node = bySlug.get(slug);
		return node ? [toCollectionCard(node)] : [];
	});
}

/** Latest products published in the channel (`PUBLISHED_AT` desc — channel listing date). */
export async function getLatestProducts(
	channel: string,
	localeSlug: string,
	limit: number = FEATURED_PRODUCTS_MAX,
): Promise<ProductListItemFragment[]> {
	"use cache";
	const data = await cachedQuery(LatestProductsDocument, {
		profile: CACHE_PROFILES.listingAll,
		tag: { channel },
		variables: {
			channel,
			first: Math.min(limit, FEATURED_PRODUCTS_MAX),
			...graphqlLanguageCodeVariables(localeSlug),
		},
	});
	return data.products?.edges.map(({ node }) => node) ?? [];
}

/**
 * Products by slug, returned in the requested order. Unknown / unpublished /
 * channel-hidden slugs are dropped (Saleor never returns them anonymously).
 */
export async function getProductsBySlugs(
	channel: string,
	localeSlug: string,
	slugs: readonly string[],
	max: number,
): Promise<ProductListItemFragment[]> {
	"use cache";
	const wanted = [...new Set(slugs.map((s) => s.trim()).filter(Boolean))].slice(0, max);
	if (wanted.length === 0) return [];

	const data = await cachedQuery(ProductsBySlugsDocument, {
		profile: CACHE_PROFILES.listingAll,
		tag: { channel },
		variables: {
			channel,
			slugs: wanted,
			first: wanted.length,
			...graphqlLanguageCodeVariables(localeSlug),
		},
	});
	const bySlug = new Map((data.products?.edges ?? []).map(({ node }) => [node.slug, node]));
	return wanted.flatMap((slug) => {
		const node = bySlug.get(slug);
		return node ? [node] : [];
	});
}

/**
 * "À découvrir." selection. Manual mode keeps the merchant's order; when none of the
 * manual picks is currently visible, falls back to automatic so the rail never
 * advertises products a shopper cannot open.
 */
export async function getFeaturedProductsForHome(
	channel: string,
	localeSlug: string,
	config: Pick<HomepageFeaturedProductsContent, "mode" | "productSlugs">,
): Promise<ProductListItemFragment[]> {
	if (config.mode === "manual" && config.productSlugs.length > 0) {
		const manual = await getProductsBySlugs(channel, localeSlug, config.productSlugs, FEATURED_PRODUCTS_MAX);
		if (manual.length > 0) return manual;
	}
	return getLatestProducts(channel, localeSlug, FEATURED_PRODUCTS_MAX);
}

export type { CategoryNode } from "@/lib/catalog/category-tree";

/** Saleor caps `first` at 100; 5 pages = 500 categories, far beyond a fashion catalogue. */
const CATEGORY_PAGE_SIZE = 100;
const CATEGORY_MAX_PAGES = 5;

/**
 * Full visible category tree for the channel (header dropdown, mobile drawer, catalogue
 * pills, breadcrumbs). One cached flat read — names, slugs, parent ids and channel
 * product counts only, never product data.
 */
export async function getCategoryTree(channel: string, localeSlug: string): Promise<CategoryNode[]> {
	"use cache";
	const flat: FlatCategory[] = [];
	let after: string | null = null;
	for (let page = 0; page < CATEGORY_MAX_PAGES; page++) {
		const data: StorefrontCategoriesQuery = await cachedQuery(StorefrontCategoriesDocument, {
			profile: CACHE_PROFILES.categories,
			tag: CATEGORY_NAVIGATION_TAG_PARAMS,
			variables: { channel, first: CATEGORY_PAGE_SIZE, after, ...graphqlLanguageCodeVariables(localeSlug) },
		});
		for (const { node } of data.categories?.edges ?? []) {
			flat.push({
				id: node.id,
				parentId: node.parent?.id ?? null,
				name: pickTranslatedName(node),
				slug: node.slug,
				urlSlug: pickTranslatedSlug(node),
				productCount: node.products?.totalCount ?? 0,
			});
		}
		const pageInfo = data.categories?.pageInfo;
		if (!pageInfo?.hasNextPage || !pageInfo.endCursor) break;
		after = pageInfo.endCursor;
	}
	return buildCategoryTree(flat);
}

/**
 * Favourites lookup — **live** (never `"use cache"`): every shopper's slug list is a
 * unique permutation, and caching them would only churn the shared cache.
 * Returns products in list order plus the slugs Saleor no longer exposes.
 */
export async function getFavoriteProductsLive(
	channel: string,
	localeSlug: string,
	slugs: readonly string[],
	max: number,
): Promise<{ products: ProductListItemFragment[]; missing: string[] } | null> {
	const wanted = [...new Set(slugs.map((s) => s.trim()).filter(Boolean))].slice(0, max);
	if (wanted.length === 0) return { products: [], missing: [] };

	const result = await liveQuery(ProductsBySlugsDocument, {
		variables: { channel, slugs: wanted, first: wanted.length, ...graphqlLanguageCodeVariables(localeSlug) },
	});
	if (!result.ok) return null;

	const bySlug = new Map((result.data.products?.edges ?? []).map(({ node }) => [node.slug, node]));
	return {
		products: wanted.flatMap((slug) => {
			const node = bySlug.get(slug);
			return node ? [node] : [];
		}),
		missing: wanted.filter((slug) => !bySlug.has(slug)),
	};
}
