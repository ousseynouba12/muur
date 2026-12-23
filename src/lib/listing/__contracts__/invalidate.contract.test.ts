import { describe, expect, it } from "vitest";
import { listingTagsForDelivery, planListingTags } from "@/lib/listing/invalidate";
import { buildTag, CACHE_PROFILES, resolveWebhookEventScope } from "@/lib/saleor";

const NAV = buildTag(CACHE_PROFILES.categories, { slug: "nav" });

describe("listing invalidation", () => {
	it("busts the product's category and named collections, plus the all-products grid", () => {
		const tags = planListingTags("product", { categorySlug: "shoes", collectionSlugs: ["summer"] }, "us").map(
			(entry) => entry.tag,
		);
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
			const tags = planListingTags("product", { categorySlug: "shoes", collectionSlugs: [] }, "us").map(
				(entry) => entry.tag,
			);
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
});
