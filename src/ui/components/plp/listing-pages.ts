/**
 * "Afficher plus" pages (pure). Appended pages belong to the first page they were loaded
 * for: they are shown only while that same first page is displayed, so changing the sort or
 * a filter can never combine the new first page with the previous view's later pages.
 */
import type { ListingPageInfo } from "@/lib/catalog/listing-query";

export type AppendedPages<T> = {
	/** The first page (base listing) these pages continue. Compared by identity. */
	base: readonly T[];
	products: T[];
	pageInfo: ListingPageInfo;
};

/** Base listing plus the pages appended to it; stale pages (other base) are ignored. */
export function visibleListing<T>(
	base: T[],
	basePageInfo: ListingPageInfo,
	appended: AppendedPages<T> | null,
): { products: T[]; pageInfo: ListingPageInfo } {
	if (!appended || appended.base !== base) return { products: base, pageInfo: basePageInfo };
	return { products: [...base, ...appended.products], pageInfo: appended.pageInfo };
}

/**
 * Adds the next cursor page loaded for `base`. A product already shown is not shown again:
 * the catalogue can change between two page requests (a price or publication change, a
 * cached first page next to a live next page), which shifts items across page boundaries.
 */
export function appendPage<T extends { id: string }>(
	current: AppendedPages<T> | null,
	base: readonly T[],
	page: { products: readonly T[]; pageInfo: ListingPageInfo },
): AppendedPages<T> {
	const previous = current?.base === base ? current.products : [];
	const shown = new Set([...base, ...previous].map((product) => product.id));
	const added = page.products.filter((product) => {
		if (shown.has(product.id)) return false;
		shown.add(product.id);
		return true;
	});
	return { base, products: [...previous, ...added], pageInfo: page.pageInfo };
}
