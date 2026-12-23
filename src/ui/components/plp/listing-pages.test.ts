import { describe, expect, it } from "vitest";
import type { ListingPageInfo } from "@/lib/catalog/listing-query";
import { appendPage, visibleListing } from "./listing-pages";

const card = (n: number) => ({ id: `Product:${n}` });
const cards = (...ns: number[]) => ns.map(card);
const info = (endCursor: string | null, hasNextPage = endCursor !== null): ListingPageInfo => ({
	hasNextPage,
	hasPreviousPage: false,
	startCursor: null,
	endCursor,
});
const ids = (list: { id: string }[]) => list.map((product) => product.id);
const unique = (list: { id: string }[]) => new Set(ids(list)).size === list.length;

// The local default-channel catalogue, as observed when the duplicate-key warning appeared.
const featuredPage1 = cards(152, 134, 130, 154, 145, 153, 128, 137, 155, 161, 138, 136);
const newestPage1 = cards(157, 156, 155, 154, 153, 152, 151, 150, 147, 146, 145, 144);
const newestPage2 = cards(143, 141, 138, 137, 136, 135, 134, 131, 130, 129, 128, 126);
const newestPage3 = cards(164, 163, 162, 161, 160);

describe("« Afficher plus » pages", () => {
	it("regression: back to the default sort after loading more never shows the other sort's pages", () => {
		// « Nouveautés » + « Afficher plus » twice.
		let appended = appendPage(null, newestPage1, { products: newestPage2, pageInfo: info("c2") });
		appended = appendPage(appended, newestPage1, { products: newestPage3, pageInfo: info(null) });
		expect(visibleListing(newestPage1, info("c1"), appended).products).toHaveLength(29);

		// The shopper returns to the default sort: a new base listing, in the same render.
		const shown = visibleListing(featuredPage1, info("f1"), appended);
		expect(ids(shown.products)).toEqual(ids(featuredPage1));
		expect(unique(shown.products)).toBe(true);
		// …and « Afficher plus » continues the default sort, not « Nouveautés ».
		expect(shown.pageInfo.endCursor).toBe("f1");
	});

	it("regression: the old merge combined those lists and repeated seven products", () => {
		// What the previous implementation rendered for one frame before its reset effect.
		const stale = [...featuredPage1, ...newestPage2, ...newestPage3];
		const repeated = ids(stale).filter((id, index) => ids(stale).indexOf(id) !== index);
		expect(repeated.sort()).toEqual(ids(cards(128, 130, 134, 136, 137, 138, 161)).sort());
	});

	it("ignores a page that arrives after the shopper changed the view", () => {
		const late = appendPage(null, newestPage1, { products: newestPage2, pageInfo: info("c2") });
		expect(visibleListing(featuredPage1, info("f1"), late).products).toBe(featuredPage1);
	});

	it("never repeats a product when the catalogue changed between two page requests", () => {
		// A product shown on page 1 moved to page 2 (e.g. its price changed under a price sort).
		const page1 = cards(1, 2, 3);
		const page2 = cards(3, 4, 5);
		const appended = appendPage(null, page1, { products: page2, pageInfo: info("c2") });
		const shown = visibleListing(page1, info("c1"), appended);
		expect(ids(shown.products)).toEqual(ids(cards(1, 2, 3, 4, 5)));
		const next = appendPage(appended, page1, { products: cards(5, 6), pageInfo: info(null) });
		expect(ids(visibleListing(page1, info("c1"), next).products)).toEqual(ids(cards(1, 2, 3, 4, 5, 6)));
	});

	it("keeps Saleor's order and the latest cursor", () => {
		const appended = appendPage(null, featuredPage1, { products: cards(129, 144), pageInfo: info("f2") });
		const shown = visibleListing(featuredPage1, info("f1"), appended);
		expect(ids(shown.products).slice(-2)).toEqual(ids(cards(129, 144)));
		expect(shown.pageInfo.endCursor).toBe("f2");
	});

	it("starts again when a page is appended for a different base", () => {
		const old = appendPage(null, newestPage1, { products: newestPage2, pageInfo: info("c2") });
		const fresh = appendPage(old, featuredPage1, { products: cards(129), pageInfo: info("f2") });
		expect(ids(visibleListing(featuredPage1, info("f1"), fresh).products)).toEqual(
			ids([...featuredPage1, card(129)]),
		);
	});
});
