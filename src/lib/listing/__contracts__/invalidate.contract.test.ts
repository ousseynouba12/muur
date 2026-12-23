import { describe, expect, it } from "vitest";
import { listingTagsForDelivery, planListingTags } from "@/lib/listing/invalidate";
import { buildTag, CACHE_PROFILES, resolveWebhookEventScope } from "@/lib/saleor";

const NAV = buildTag(CACHE_PROFILES.categories, { slug: "nav" });

describe("listing invalidation", () => {
	it("busts the product's category and named collections, plus the all-products grid", () => {
		const tags = planListingTags(
			"product",
			{ categorySlug: "shoes", categoryAncestorSlugs: [], collectionSlugs: ["summer"] },
			"us",
		).map((entry) => entry.tag);
		expect(tags).toContain("listing:all:us");
		expect(tags).toContain("listing:category:us:shoes");
		expect(tags).toContain("listing:collection:us:summer");
		expect(tags).not.toContain("listing:collection-any:us");
	});

	it("uses the collection catch-all when the payload does not name collections", () => {
		const tags = planListingTags("product", { categorySlug: "shoes" }, "us").map((entry) => entry.tag);
		expect(tags).toContain("listing:collection-any:us");
	});

	it("skips listing:all when the env flag is off", () => {
		const previous = process.env.PAPER_BUST_LISTING_ALL_ON_PRODUCT_EVENT;
		process.env.PAPER_BUST_LISTING_ALL_ON_PRODUCT_EVENT = "0";
		try {
			const tags = planListingTags(
				"product",
				{ categorySlug: "shoes", categoryAncestorSlugs: [], collectionSlugs: [] },
				"us",
			).map((entry) => entry.tag);
			expect(tags).not.toContain("listing:all:us");
			expect(tags).toContain("listing:category:us:shoes");
		} finally {
			if (previous === undefined) delete process.env.PAPER_BUST_LISTING_ALL_ON_PRODUCT_EVENT;
			else process.env.PAPER_BUST_LISTING_ALL_ON_PRODUCT_EVENT = previous;
		}
	});

	it("does not bust listings for stock or metadata, and does for product updates", () => {
		const stock = resolveWebhookEventScope("product_variant_stock_updated");
		const updated = resolveWebhookEventScope("product_updated");
		expect(stock?.affectsListing).toBe(false);
		expect(updated?.affectsListing).toBe(true);
		expect(listingTagsForDelivery(stock, "product", { categorySlug: "shoes" }, "us")).toEqual([]);
		expect(
			listingTagsForDelivery(updated, "product", { categorySlug: "shoes" }, "us").length,
		).toBeGreaterThan(0);
		expect(
			listingTagsForDelivery(null, "category", { slug: "shoes" }, "us").map((entry) => entry.tag),
		).toEqual(["listing:category:us:shoes", NAV]);
	});

	it("refreshes the category navigation on product and category events, never on stock", () => {
		// Regression: publishing the first product of a category left the menu without it
		// until the catalog cache expired (the menu hides categories without products).
		expect(
			planListingTags("product", { categorySlug: "foulards" }, "studio-test").map((e) => e.tag),
		).toContain(NAV);
		expect(planListingTags("category", { slug: "foulards" }, "studio-test").map((e) => e.tag)).toContain(NAV);
		const stock = resolveWebhookEventScope("product_variant_stock_updated");
		expect(listingTagsForDelivery(stock, "product", { categorySlug: "foulards" }, "studio-test")).toEqual([]);
	});

	describe("category grids", () => {
		const ANY = "listing:category-any:studio-test";
		const tagsFor = (event: string | null, target: Parameters<typeof planListingTags>[1]) =>
			listingTagsForDelivery(resolveWebhookEventScope(event), "product", target, "studio-test", event).map(
				(entry) => entry.tag,
			);
		const abaya = { categorySlug: "abayas", categoryAncestorSlugs: ["robes"], collectionSlugs: [] };

		it("regression: moving a product refreshes its previous category, which the payload does not name", () => {
			// Abayas → Foulards: Saleor's product_updated payload only carries the new category.
			const tags = tagsFor("product_updated", {
				...abaya,
				categorySlug: "foulards",
				categoryAncestorSlugs: ["accessoires"],
			});
			expect(tags).toContain(ANY); // every category grid of the channel, so « Abayas » and « Robes » too
			expect(tags).not.toContain("listing:category-any:default-channel");
		});

		it("refreshes the parent category grids, which list their subcategories' products", () => {
			const tags = tagsFor("product_variant_updated", abaya);
			expect(tags).toContain("listing:category:studio-test:abayas");
			expect(tags).toContain("listing:category:studio-test:robes");
			expect(tags).not.toContain(ANY);
		});

		it("stays precise for events that cannot move a product", () => {
			for (const event of [
				"product_created",
				"product_deleted",
				"product_media_created",
				"product_variant_created",
			]) {
				expect(tagsFor(event, abaya)).not.toContain(ANY);
			}
		});

		it("falls back to the category catch-all when the payload does not carry the ancestors", () => {
			expect(tagsFor("product_variant_updated", { categorySlug: "abayas", collectionSlugs: [] })).toContain(
				ANY,
			);
		});

		it("treats a manual POST (no event header) as a possible move", () => {
			expect(tagsFor(null, abaya)).toContain(ANY);
		});
	});

	describe("collections", () => {
		const ANY = "listing:collection-any:studio-test";
		const CARDS = CACHE_PROFILES.collections.sharedTag!;
		const tagsFor = (event: string | null, target: Parameters<typeof planListingTags>[1], type = "product") =>
			listingTagsForDelivery(resolveWebhookEventScope(event), type, target, "studio-test", event).map(
				(entry) => entry.tag,
			);
		const tee = { categorySlug: "t-shirts", categoryAncestorSlugs: ["apparel"], collectionSlugs: ["ete"] };

		it("regression: removing a product from a collection refreshes that collection, which the payload no longer names", () => {
			// collectionRemoveProducts emits product_updated with the product's remaining collections only.
			const tags = tagsFor("product_updated", { ...tee, collectionSlugs: [] });
			expect(tags).toContain(ANY);
			expect(tags).toContain(CARDS); // collection cards: product counts and fallback images
		});

		it("stays precise for product events that cannot change collections", () => {
			const tags = tagsFor("product_variant_updated", tee);
			expect(tags).toContain("listing:collection:studio-test:ete");
			expect(tags).not.toContain(ANY);
			expect(tags).not.toContain(CARDS);
		});

		it("regression: a collection event refreshes its grid and every collection card (index, homepage rails)", () => {
			// Publishing a collection left /collections and the homepage rails stale until the cache expired.
			for (const event of ["collection_created", "collection_updated", "collection_deleted"]) {
				const tags = tagsFor(event, { slug: "ete" }, "collection");
				expect(tags).toContain("listing:collection:studio-test:ete");
				expect(tags).toContain(CARDS);
			}
		});

		it("collection metadata alone refreshes nothing listed", () => {
			expect(tagsFor("collection_metadata_updated", { slug: "ete" }, "collection")).toEqual([]);
		});
	});

	it("regression: renaming a category refreshes the product cards and pages that print its name", () => {
		const tags = listingTagsForDelivery(
			resolveWebhookEventScope("category_updated"),
			"category",
			{ slug: "abayas" },
			"studio-test",
			"category_updated",
		).map((entry) => entry.tag);
		expect(tags).toEqual(
			expect.arrayContaining([
				"listing:category:studio-test:abayas",
				NAV,
				"listing:all:studio-test",
				"listing:category-any:studio-test",
				"listing:collection-any:studio-test",
				CACHE_PROFILES.products.sharedTag!,
			]),
		);
		// Creating or deleting a category (always empty in Studio) stays precise.
		const created = listingTagsForDelivery(
			resolveWebhookEventScope("category_created"),
			"category",
			{ slug: "abayas" },
			"studio-test",
			"category_created",
		).map((entry) => entry.tag);
		expect(created).toEqual(["listing:category:studio-test:abayas", NAV]);
	});
});
