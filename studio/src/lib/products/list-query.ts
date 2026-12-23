/**
 * Products list: URL search params → Saleor `products` variables (pure). The quick views
 * and the counters use the same conditions (`VIEW_FILTERS`), so a counter always matches
 * the list it opens. Unknown values are ignored, never forwarded to Saleor.
 */
import type { ProductFilterInput } from "@studio/gql/graphql";

export const PRODUCT_PAGE_SIZES = [20, 50] as const;
export const DEFAULT_PRODUCT_PAGE_SIZE = 20;

export const PRODUCT_VIEWS = {
	publies: { label: "Publiés", chip: "Publiés" },
	brouillons: { label: "Brouillons", chip: "Brouillons" },
	rupture: { label: "En rupture", chip: "En rupture" },
} as const;
export type ProductView = keyof typeof PRODUCT_VIEWS;

/** Saleor condition of each quick view (and of its counter). */
export const VIEW_FILTERS: Record<ProductView, ProductFilterInput> = {
	publies: { isPublished: true },
	brouillons: { isPublished: false },
	rupture: { stockAvailability: "OUT_OF_STOCK" },
};

export type ProductListParams = {
	q?: string;
	vue?: ProductView;
	categorie?: string;
	apres?: string;
	avant?: string;
	par?: number;
	page?: number;
};

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);
const CURSOR = /^[A-Za-z0-9+/=_-]{1,200}$/;
const GLOBAL_ID = /^[A-Za-z0-9+/=]{4,120}$/;

export function parseProductListParams(
	raw: Record<string, string | string[] | undefined>,
): ProductListParams {
	const params: ProductListParams = {};
	const q = first(raw.q)?.trim().slice(0, 100);
	if (q) params.q = q;
	const vue = first(raw.vue);
	if (vue && vue in PRODUCT_VIEWS) params.vue = vue as ProductView;
	const categorie = first(raw.categorie);
	if (categorie && GLOBAL_ID.test(categorie)) params.categorie = categorie;
	const apres = first(raw.apres);
	const avant = first(raw.avant);
	if (apres && CURSOR.test(apres)) params.apres = apres;
	else if (avant && CURSOR.test(avant)) params.avant = avant;
	const par = Number(first(raw.par));
	if ((PRODUCT_PAGE_SIZES as readonly number[]).includes(par)) params.par = par;
	const page = Number(first(raw.page));
	if (Number.isInteger(page) && page > 1 && page < 10_000) params.page = page;
	return params;
}

export function productListFilter(params: ProductListParams): ProductFilterInput {
	return {
		...(params.vue ? VIEW_FILTERS[params.vue] : {}),
		...(params.q ? { search: params.q } : {}),
		// Saleor includes the subcategories of the chosen category.
		...(params.categorie ? { categories: [params.categorie] } : {}),
	};
}

export function productListVariables(params: ProductListParams, channel: string) {
	const size = params.par ?? DEFAULT_PRODUCT_PAGE_SIZE;
	return {
		channel,
		filter: productListFilter(params),
		...(params.avant ? { last: size, before: params.avant } : { first: size, after: params.apres ?? null }),
	};
}

export function productListHref(params: ProductListParams, change: Partial<ProductListParams> = {}): string {
	const merged: ProductListParams = { ...params, ...change };
	// A new filter starts again on the first page.
	const paging = "apres" in change || "avant" in change || "page" in change;
	const search = new URLSearchParams();
	if (merged.q) search.set("q", merged.q);
	if (merged.vue) search.set("vue", merged.vue);
	if (merged.categorie) search.set("categorie", merged.categorie);
	if (merged.par) search.set("par", String(merged.par));
	if (paging) {
		if (merged.apres) search.set("apres", merged.apres);
		else if (merged.avant) search.set("avant", merged.avant);
		if (merged.page && merged.page > 1) search.set("page", String(merged.page));
	}
	const query = search.toString();
	return query ? `/catalogue/produits?${query}` : "/catalogue/produits";
}
