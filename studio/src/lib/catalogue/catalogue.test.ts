import { beforeEach, describe, expect, it, vi } from "vitest";
import { testEnv } from "@studio/test/fixtures";
import { cat, CHANNEL, col, fakeCatalogue, prod, sessionWith } from "./fake-saleor";

vi.mock("server-only", () => ({}));
vi.mock("@studio/lib/env", () => ({ getStudioEnv: () => ({ ...testEnv, channel: "boutique" }) }));
vi.mock("react", async (original) => ({
	...(await original<typeof import("react")>()),
	cache: <T>(fn: T) => fn,
}));

const rules = await import("@studio/lib/categories/rules");
const collectionRules = await import("@studio/lib/collections/rules");
const categories = await import("@studio/lib/categories/operations");
const collections = await import("@studio/lib/collections/operations");
const ids = await import("./ids");
const references = await import("@studio/lib/services/catalogue-references");

const MANAGER = ["catalogue.manage"];

/** Robes › Abayas › Abayas brodées (3 levels), Robes › Robes longues, Accessoires. */
function catalogue() {
	const fake = fakeCatalogue();
	fake.addCategory(1, "Robes");
	fake.addCategory(2, "Abayas", 1);
	fake.addCategory(3, "Abayas brodées", 2);
	fake.addCategory(4, "Robes longues", 1);
	fake.addCategory(5, "Accessoires");
	fake.addCategory(6, "Écharpes", 5);
	fake.addProduct(10, "Abaya bissap", 2);
	fake.addProduct(11, "Abaya nuit", 2);
	fake.addProduct(12, "Abaya brodée or", 3);
	fake.addProduct(13, "Robe longue sable", 4);
	fake.addProduct(14, "Foulard wax", 5, false);
	return fake;
}

/* =================================================================== tree */

describe("category tree", () => {
	const tree = () =>
		rules.buildCategoryTree([
			{ id: "a", name: "Robes", slug: "robes", parentId: null, image: null, total: 4 },
			{ id: "b", name: "Abayas", slug: "abayas", parentId: "a", image: null, total: 3 },
			{ id: "c", name: "Abayas brodées", slug: "abayas-brodees", parentId: "b", image: null, total: 1 },
			{ id: "d", name: "Robes longues", slug: "robes-longues", parentId: "a", image: null, total: 1 },
			{ id: "e", name: "Accessoires", slug: "accessoires", parentId: null, image: null, total: 0 },
			{ id: "z", name: "Orpheline", slug: "orpheline", parentId: "absent", image: null, total: 0 },
		]);

	it("derives direct counts from Saleor's subtree totals, at any depth", () => {
		const [accessoires, orpheline, robes] = tree();
		expect(robes!.name).toBe("Robes");
		expect(robes).toMatchObject({ total: 4, direct: 0, depth: 0 });
		const abayas = robes!.children.find((child) => child.name === "Abayas")!;
		expect(abayas).toMatchObject({ total: 3, direct: 2, depth: 1 });
		expect(abayas.children[0]).toMatchObject({ name: "Abayas brodées", total: 1, direct: 1, depth: 2 });
		expect(abayas.children[0]!.path).toEqual(["Robes", "Abayas", "Abayas brodées"]);
		expect(accessoires!.direct).toBe(0);
		expect(orpheline!.depth).toBe(0); // never dropped
	});

	it("summarises main categories, subcategories and the total", () => {
		expect(rules.treeSummary(tree())).toEqual({ main: 3, sub: 3, total: 6 });
	});

	it("searches names without accents or case and keeps matches in context", () => {
		const result = rules.filterTree(tree(), "BRODEES");
		expect(result.nodes.map((node) => node.name)).toEqual(["Robes"]);
		expect(result.nodes[0]!.children.map((child) => child.name)).toEqual(["Abayas"]);
		expect([...result.matches]).toEqual(["c"]);
		expect(result.expanded).toEqual(new Set(["a", "b"]));
		expect(rules.filterTree(tree(), "zzz").nodes).toEqual([]);
	});

	it("labels every category with its full path for the destination list", () => {
		expect(rules.categoryPaths(tree()).map((option) => option.label)).toContain(
			"Robes › Abayas › Abayas brodées",
		);
	});

	it("never loops on a cycle in the data", () => {
		const cyclic = rules.buildCategoryTree([
			{ id: "x", name: "X", slug: "x", parentId: "y", image: null, total: 0 },
			{ id: "y", name: "Y", slug: "y", parentId: "x", image: null, total: 0 },
		]);
		expect(cyclic).toEqual([]);
	});
});

describe("category form and move plan", () => {
	it("requires a name, bounds lengths and checks the parent's shape", () => {
		expect(rules.checkCategoryForm({ name: "  " }, "create")).toMatchObject({ ok: false });
		expect(rules.checkCategoryForm({ name: "x".repeat(251) }, "create")).toMatchObject({ ok: false });
		expect(rules.checkCategoryForm({ name: "Robes", parentId: "<script>" }, "create")).toMatchObject({
			ok: false,
			fieldErrors: { parentId: expect.any(String) },
		});
		const update = rules.checkCategoryForm({ name: " Robes   de soirée ", parentId: cat(5) }, "update");
		expect(update).toMatchObject({ ok: true, value: { name: "Robes de soirée", parentId: null } });
	});

	it("refuses the same category, unknown destinations and forged selections", () => {
		const base = {
			sourceId: cat(2),
			directProductIds: [prod(10)],
			existingCategoryIds: new Set([cat(2), cat(4)]),
		};
		expect(rules.planProductMove({ ...base, destinationId: cat(2), requested: [prod(10)] })).toMatchObject({
			ok: false,
		});
		expect(rules.planProductMove({ ...base, destinationId: cat(99), requested: [prod(10)] })).toMatchObject({
			ok: false,
		});
		expect(
			rules.planProductMove({ ...base, destinationId: cat(4), requested: [prod(10), prod(10)] }),
		).toMatchObject({
			ok: false,
		});
		expect(rules.planProductMove({ ...base, destinationId: cat(4), requested: "all" })).toMatchObject({
			ok: false,
		});
		expect(
			rules.planProductMove({ ...base, destinationId: cat(4), requested: [prod(10), prod(77)] }),
		).toEqual({
			ok: true,
			destinationId: cat(4),
			toMove: [prod(10)],
			gone: 1,
		});
	});
});

/* ============================================================= categories */

describe("category operations", () => {
	let fake: ReturnType<typeof catalogue>;
	beforeEach(() => {
		fake = catalogue();
	});

	it("creates a subcategory under an existing parent, without sending a slug", async () => {
		const result = await categories.createCategory(
			sessionWith(MANAGER, fake.saleor),
			{ name: "Abayas de fête", parentId: cat(2), requestId: "req-0000000000000001" },
			null,
		);
		expect(result).toMatchObject({ ok: true, number: 100 });
		const create = fake.state.calls.find((call) => call.name === "StudioCategoryCreate")!;
		expect(create.variables).toMatchObject({ name: "Abayas de fête", parent: cat(2) });
		expect(create.variables).not.toHaveProperty("slug");
		expect(fake.state.categories.get(cat(100))?.parentId).toBe(cat(2));
	});

	it("replays a double submission instead of creating twice", async () => {
		const session = sessionWith(MANAGER, fake.saleor);
		const input = { name: "Ensembles", requestId: "req-0000000000000002" };
		const [first, second] = await Promise.all([
			categories.createCategory(session, input, null),
			categories.createCategory(session, input, null),
		]);
		expect(second).toEqual(first);
		expect(fake.mutations().filter((name) => name === "StudioCategoryCreate")).toHaveLength(1);
	});

	it("refuses a parent that no longer exists", async () => {
		const result = await categories.createCategory(
			sessionWith(MANAGER, fake.saleor),
			{ name: "X", parentId: cat(99), requestId: "req-0000000000000003" },
			null,
		);
		expect(result.ok).toBe(false);
		expect(fake.mutations()).toEqual([]);
	});

	it("renames without ever sending a parent or a slug (the parent is read-only)", async () => {
		const result = await categories.updateCategory(sessionWith(MANAGER, fake.saleor), 2, {
			name: "Abayas d'exception",
			parentId: cat(5),
		});
		expect(result.ok).toBe(true);
		const update = fake.state.calls.find((call) => call.name === "StudioCategoryUpdate")!;
		expect(update.variables.input).toEqual({ name: "Abayas d'exception" });
		expect(fake.state.categories.get(cat(2))).toMatchObject({ name: "Abayas d'exception", parentId: cat(1) });
	});

	it("does not write when nothing changed", async () => {
		const result = await categories.updateCategory(sessionWith(MANAGER, fake.saleor), 2, { name: "Abayas" });
		expect(result).toMatchObject({ ok: true, message: "Aucune modification à enregistrer." });
		expect(fake.mutations()).toEqual([]);
	});

	it("adds, replaces and removes the image", async () => {
		const session = sessionWith(MANAGER, fake.saleor);
		const png = new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0])], { type: "image/png" });
		expect(await categories.setCategoryImage(session, 2, png)).toMatchObject({
			ok: true,
			message: "Image ajoutée.",
		});
		expect(await categories.setCategoryImage(session, 2, png)).toMatchObject({
			ok: true,
			message: "Image remplacée.",
		});
		expect(await categories.removeCategoryImage(session, 2)).toMatchObject({
			ok: true,
			message: "Image retirée.",
		});
		expect(fake.state.categories.get(cat(2))!.image).toBe(false);
		const text = new Blob(["<svg onload=alert(1)>"], { type: "image/png" });
		expect(await categories.setCategoryImage(session, 2, text)).toMatchObject({ ok: false });
	});

	it("blocks deletion while products, subcategories or menu links remain — no cascade ever", async () => {
		const session = sessionWith(MANAGER, fake.saleor);
		const withChildren = await categories.deleteCategory(session, 1);
		expect(withChildren).toMatchObject({
			ok: false,
			blockers: expect.arrayContaining([expect.stringMatching(/sous-catégories/)]),
		});
		const withProducts = await categories.deleteCategory(session, 4);
		expect(withProducts).toMatchObject({ ok: false, blockers: [expect.stringMatching(/produit/)] });
		fake.state.menus = [
			{ name: "navbar", items: [{ name: "Écharpes", category: { id: cat(6) }, collection: null }] },
		];
		const inMenu = await categories.deleteCategory(session, 6);
		expect(inMenu).toMatchObject({ ok: false, blockers: [expect.stringMatching(/menu « navbar »/)] });
		expect(fake.mutations()).not.toContain("StudioCategoryDelete");
		expect(fake.state.categories.size).toBe(6);
	});

	it("re-checks Saleor right before deleting (a product filed meanwhile blocks it)", async () => {
		const session = sessionWith(MANAGER, fake.saleor);
		fake.addProduct(20, "Nouvelle écharpe", 6); // filed after the merchant opened the page
		expect(await categories.deleteCategory(session, 6)).toMatchObject({ ok: false });
		fake.state.products.delete(prod(20));
		expect(await categories.deleteCategory(session, 6)).toMatchObject({ ok: true });
		expect(fake.state.categories.has(cat(6))).toBe(false);
		expect(fake.state.categories.has(cat(5))).toBe(true);
	});

	it("moves only the category of each product, and retries only what failed", async () => {
		const session = sessionWith(MANAGER, fake.saleor);
		fake.state.failOnce.add(`StudioProductSetCategory:${prod(11)}`);
		const first = await categories.moveCategoryProducts(session, 2, cat(4), [prod(10), prod(11)]);
		expect(first).toMatchObject({ ok: false, moved: [prod(10)], failed: [prod(11)] });
		expect(first.message).toMatch(/1 sur 2 produits déplacés/);
		// Only `category` is ever sent: identity, variants, stock, prices, collections untouched.
		for (const call of fake.state.calls.filter((entry) => entry.name === "StudioProductSetCategory"))
			expect(Object.keys(call.variables).sort()).toEqual(["category", "id"]);
		// Retry with the same selection: the moved product is reported, the failed one moves.
		const retry = await categories.moveCategoryProducts(session, 2, cat(4), [prod(10), prod(11)]);
		expect(retry).toMatchObject({ ok: true, moved: [prod(11)] });
		expect(retry.message).toMatch(/déjà plus dans cette catégorie/);
		expect(fake.state.products.get(prod(10))!.categoryId).toBe(cat(4));
		expect(fake.state.products.get(prod(11))!.categoryId).toBe(cat(4));
		expect(fake.state.categories.has(cat(2))).toBe(true); // never deleted automatically
	});

	it("never moves products of a subcategory through its parent", async () => {
		const result = await categories.moveCategoryProducts(sessionWith(MANAGER, fake.saleor), 2, cat(4), [
			prod(12),
		]);
		expect(result).toMatchObject({ ok: true, moved: [] });
		expect(fake.state.products.get(prod(12))!.categoryId).toBe(cat(3));
	});

	it("refuses staff without catalogue access before any Saleor write", async () => {
		const session = sessionWith(["orders.view"], fake.saleor);
		expect(await categories.deleteCategory(session, 6)).toMatchObject({ ok: false });
		expect(await categories.moveCategoryProducts(session, 2, cat(4), [prod(10)])).toMatchObject({
			ok: false,
		});
		expect(await categories.updateCategory(session, 2, { name: "Pirate" })).toMatchObject({ ok: false });
		expect(fake.mutations()).toEqual([]);
	});
});

/* ============================================================ collections */

describe("collection rules", () => {
	it("is « Publiée » only when published in the Studio channel and its date has passed", () => {
		const now = Date.parse("2026-12-23T12:00:00Z");
		const listing = (isPublished: boolean, publishedAt: string | null = null, slug = "boutique") => [
			{ channel: { slug }, isPublished, publishedAt },
		];
		expect(collectionRules.collectionPublication(listing(true), "boutique", now)).toBe("publiee");
		expect(collectionRules.collectionPublication(listing(false), "boutique", now)).toBe("brouillon");
		expect(
			collectionRules.collectionPublication(listing(true, null, "default-channel"), "boutique", now),
		).toBe("brouillon");
		expect(
			collectionRules.collectionPublication(listing(true, "2027-01-01T00:00:00Z"), "boutique", now),
		).toBe("brouillon");
		expect(collectionRules.collectionPublication([], "boutique", now)).toBe("brouillon");
	});

	it("counters and quick views use the same rows and rule", () => {
		const rows = [
			{ name: "Été", status: "publiee" as const },
			{ name: "Hiver", status: "brouillon" as const },
			{ name: "Fêtes", status: "brouillon" as const },
		];
		const counts = collectionRules.collectionCounts(rows);
		expect(counts).toEqual({ all: 3, publiees: 1, brouillons: 2 });
		expect(collectionRules.filterCollections(rows, { vue: "brouillons" })).toHaveLength(counts.brouillons);
		expect(collectionRules.filterCollections(rows, { q: "HIVER" })).toEqual([rows[1]]);
		expect(collectionRules.filterCollections(rows, { q: "ete" })).toEqual([rows[0], rows[2]]); // « Été », « Fêtes »
		expect(collectionRules.parseCollectionListParams({ vue: "x", page: "-3", par: "7" })).toEqual({
			q: undefined,
			vue: undefined,
			page: undefined,
			par: undefined,
		});
	});

	it("adds without duplicates and moves one step from the order the merchant saw", () => {
		expect(collectionRules.planAdd([prod(1), prod(1), prod(2)], [prod(2)])).toEqual({
			ok: true,
			toAdd: [prod(1)],
			already: 1,
		});
		const current = [prod(1), prod(2), prod(3)];
		expect(
			collectionRules.planMove({
				currentIds: current,
				expectedIds: current,
				productId: prod(2),
				direction: "up",
			}),
		).toEqual({
			ok: true,
			productId: prod(2),
			delta: -1,
		});
		expect(
			collectionRules.planMove({
				currentIds: current,
				expectedIds: [prod(2), prod(1), prod(3)],
				productId: prod(2),
				direction: "up",
			}),
		).toMatchObject({ ok: false, stale: true });
		expect(
			collectionRules.planMove({
				currentIds: current,
				expectedIds: current,
				productId: prod(1),
				direction: "up",
			}),
		).toMatchObject({
			ok: false,
		});
		expect(collectionRules.movedOrder(current, prod(3), -1)).toEqual([prod(1), prod(3), prod(2)]);
	});
});

describe("collection operations", () => {
	let fake: ReturnType<typeof catalogue>;
	beforeEach(() => {
		fake = catalogue();
		fake.addCollection(1, "Été", [10, 11, 13]);
		fake.addCollection(2, "Fêtes", [12], true);
	});

	it("creates a draft (no channel listing)", async () => {
		const result = await collections.createCollection(
			sessionWith(MANAGER, fake.saleor),
			{ name: "Ramadan", requestId: "req-0000000000000010" },
			null,
		);
		expect(result).toMatchObject({ ok: true, number: 100 });
		expect(fake.state.collections.get(col(100))!.listings).toEqual([]);
	});

	it("publishes in the Studio channel only, then notifies the storefront once", async () => {
		fake.state.collections.get(col(1))!.listings.push({
			channel: { id: "Q2hhbm5lbDoy", slug: "default-channel" },
			isPublished: false,
			publishedAt: null,
		});
		const result = await collections.setCollectionPublication(sessionWith(MANAGER, fake.saleor), 1, true);
		expect(result).toEqual({ ok: true, message: "Collection publiée." });
		const publication = fake.state.calls.filter((call) => call.name === "StudioCollectionPublication");
		expect(publication).toHaveLength(1);
		expect(publication[0]!.variables).toEqual({ id: col(1), channel: CHANNEL.id, published: true });
		expect(fake.mutations()).toEqual(["StudioCollectionPublication", "StudioCollectionNotify"]);
		// The other channel's listing is untouched.
		expect(
			fake.state.collections.get(col(1))!.listings.find((entry) => entry.channel.slug === "default-channel"),
		).toMatchObject({ isPublished: false });
	});

	it("notification: never sent when nothing changed or when the change failed", async () => {
		const session = sessionWith(MANAGER, fake.saleor);
		expect(await collections.setCollectionPublication(session, 2, true)).toMatchObject({
			ok: true,
			message: "La collection est déjà publiée.",
		});
		fake.state.failOnce.add("StudioCollectionPublication");
		expect(await collections.setCollectionPublication(session, 1, true)).toMatchObject({ ok: false });
		expect(fake.mutations()).not.toContain("StudioCollectionNotify");
	});

	it("reports a saved change whose notification failed, and the retry", async () => {
		const session = sessionWith(MANAGER, fake.saleor);
		fake.state.failOnce.add("StudioCollectionNotify");
		const result = await collections.setCollectionPublication(session, 1, true);
		expect(result).toMatchObject({ ok: true, syncFailed: true });
		expect(result.message).toMatch(/n'a pas pu être prévenue/);
		expect(fake.state.collections.get(col(1))!.listings[0]!.isPublished).toBe(true);
		expect(await collections.resyncCollection(session, 1)).toMatchObject({ ok: true });
		expect(fake.mutations().filter((name) => name === "StudioCollectionPublication")).toHaveLength(1);
	});

	it("the notification is an empty update: content, order and publication stay as they are", async () => {
		const before = structuredClone(fake.state.collections.get(col(2)));
		await collections.resyncCollection(sessionWith(MANAGER, fake.saleor), 2);
		const notify = fake.state.calls.find((call) => call.name === "StudioCollectionNotify")!;
		expect(notify.variables).toEqual({ id: col(2) });
		expect(fake.state.collections.get(col(2))).toEqual(before);
	});

	it("adds several products without duplicates, at the end, then notifies", async () => {
		const result = await collections.addCollectionProducts(sessionWith(MANAGER, fake.saleor), 1, [
			prod(14),
			prod(12),
			prod(10),
		]);
		expect(result.ok).toBe(true);
		expect(result.message).toMatch(/2 produits ajoutés en fin de collection\. 1 déjà présent/);
		expect(fake.order(1)).toEqual([prod(10), prod(11), prod(13), prod(12), prod(14)]);
		expect(fake.mutations()).toEqual([
			"StudioCollectionAddProducts",
			"StudioCollectionReorder",
			"StudioCollectionNotify",
		]);
	});

	it("removes from the collection only: the product keeps its category and other collections", async () => {
		fake.addCollection(3, "Dakar", [10]);
		const result = await collections.removeCollectionProducts(sessionWith(MANAGER, fake.saleor), 1, [
			prod(10),
		]);
		expect(result.ok).toBe(true);
		expect(fake.order(1)).toEqual([prod(11), prod(13)]);
		expect(fake.order(3)).toEqual([prod(10)]);
		expect(fake.state.products.get(prod(10))!.categoryId).toBe(cat(2));
		expect(fake.mutations()).toEqual(["StudioCollectionRemoveProducts"]);
	});

	it("moves one place with Saleor's ordering and notifies", async () => {
		const session = sessionWith(MANAGER, fake.saleor);
		const result = await collections.moveCollectionProduct(session, 1, prod(13), "up", fake.order(1));
		expect(result).toEqual({ ok: true, message: "Ordre enregistré." });
		expect(fake.order(1)).toEqual([prod(10), prod(13), prod(11)]);
		expect(fake.mutations().at(-1)).toBe("StudioCollectionNotify");
	});

	it("regression: products added outside Studio (no position) never make a move land elsewhere", async () => {
		// Shown first by the storefront's order, but counted last by Saleor's reordering.
		fake.state.collections.get(col(1))!.members.push({ productId: prod(14), sortOrder: null });
		const seen = fake.order(1); // what the merchant's page showed: Foulard first
		expect(seen[0]).toBe(prod(14));
		const result = await collections.moveCollectionProduct(
			sessionWith(MANAGER, fake.saleor),
			1,
			prod(11),
			"up",
			seen,
		);
		expect(result).toMatchObject({ ok: false, stale: true });
		// Positions are now settled: the page reloads with the real order, and the next move works.
		const settled = fake.order(1);
		expect(settled.at(-1)).toBe(prod(14));
		const retry = await collections.moveCollectionProduct(
			sessionWith(MANAGER, fake.saleor),
			1,
			prod(11),
			"up",
			settled,
		);
		expect(retry.ok).toBe(true);
		expect(fake.order(1)).toEqual([prod(11), prod(10), prod(13), prod(14)]);
	});

	it("blocks deletion while a menu or a content page points to it; products survive", async () => {
		const owner = sessionWith(MANAGER, fake.saleor, ["MANAGE_PRODUCTS", "MANAGE_PAGES"]);
		fake.state.readsDrafts = true;
		fake.state.models = [{ name: "Featured collection", entityType: "COLLECTION" }];
		fake.state.pages = [
			{ title: "Accueil", isPublished: true, references: [{ entity: "COLLECTION", id: col(1) }] },
		];
		expect(await collections.deleteCollection(owner, 1)).toMatchObject({
			ok: false,
			blockers: [expect.stringMatching(/page de contenu « Accueil »/)],
		});
		fake.state.pages[0]!.isPublished = false; // a draft page counts too: Saleor would drop its reference
		expect(await collections.deleteCollection(owner, 1)).toMatchObject({
			ok: false,
			blockers: [expect.stringMatching(/« Accueil \(non publiée\) »/)],
		});
		fake.state.pages = [];
		fake.state.menus = [
			{
				name: "footer",
				items: [
					{
						name: "Nos collections",
						category: null,
						collection: null,
						children: [{ name: "Été", category: null, collection: { id: col(1) } }],
					},
				],
			},
		];
		expect(await collections.deleteCollection(owner, 1)).toMatchObject({
			ok: false,
			blockers: [expect.stringMatching(/footer/)],
		});
		fake.state.menus = [];
		const deleted = await collections.deleteCollection(owner, 1);
		expect(deleted).toMatchObject({ ok: true });
		expect(fake.state.collections.has(col(1))).toBe(false);
		expect(fake.state.products.size).toBe(5);
		expect(fake.mutations()).toEqual(["StudioCollectionDelete"]);
	});

	it("regression: without MANAGE_PAGES a hidden draft reference is possible, so deletion is refused (fail safe)", async () => {
		const merchant = sessionWith(MANAGER, fake.saleor, ["MANAGE_PRODUCTS"]);
		fake.state.models = [{ name: "Featured collection", entityType: "COLLECTION" }];
		// The reference sits in an unpublished page this account cannot read.
		fake.state.pages = [
			{
				title: "Accueil (brouillon)",
				isPublished: false,
				references: [{ entity: "COLLECTION", id: col(1) }],
			},
		];
		const result = await collections.deleteCollection(merchant, 1);
		expect(result).toMatchObject({
			ok: false,
			blockers: [expect.stringMatching(/permission Saleor « Pages »/)],
		});
		expect(fake.state.collections.has(col(1))).toBe(true);
		// A model that can only reference products does not block collections or categories.
		fake.state.models = [{ name: "Produits liés", entityType: "PRODUCT" }];
		expect(await categories.deleteCategory(merchant, 6)).toMatchObject({ ok: true });
		expect(await collections.deleteCollection(merchant, 1)).toMatchObject({ ok: true });
	});

	it("refuses when the reference check cannot be read (never treated as « no reference »)", async () => {
		fake.state.failOnce.add("CatalogueReferenceModels");
		expect(await collections.deleteCollection(sessionWith(MANAGER, fake.saleor), 1)).toMatchObject({
			ok: false,
		});
		fake.state.failOnce.add("CatalogueMenuReferences");
		expect(await categories.deleteCategory(sessionWith(MANAGER, fake.saleor), 6)).toMatchObject({
			ok: false,
		});
		expect(fake.mutations()).toEqual([]);
	});

	it("refuses staff without catalogue access before any Saleor write", async () => {
		const session = sessionWith(["orders.view"], fake.saleor);
		expect(await collections.setCollectionPublication(session, 1, true)).toMatchObject({ ok: false });
		expect(await collections.addCollectionProducts(session, 1, [prod(14)])).toMatchObject({ ok: false });
		expect(await collections.moveCollectionProduct(session, 1, prod(13), "up", fake.order(1))).toMatchObject({
			ok: false,
		});
		expect(await collections.deleteCollection(session, 1)).toMatchObject({ ok: false });
		expect(fake.mutations()).toEqual([]);
	});

	it("rejects forged product lists", async () => {
		const session = sessionWith(MANAGER, fake.saleor);
		expect(await collections.addCollectionProducts(session, 1, "*")).toMatchObject({ ok: false });
		expect(await collections.addCollectionProducts(session, 1, ["') OR 1=1"])).toMatchObject({ ok: false });
		expect(
			await collections.addCollectionProducts(
				session,
				1,
				Array.from({ length: 51 }, (_, n) => prod(n)),
			),
		).toMatchObject({
			ok: false,
		});
		expect(await collections.removeCollectionProducts(session, 1, [prod(99)])).toMatchObject({ ok: false });
		expect(
			await collections.moveCollectionProduct(session, 1, prod(13), "sideways", fake.order(1)),
		).toMatchObject({
			ok: false,
		});
		expect(fake.mutations().filter((name) => name !== "StudioCollectionReorder")).toEqual([]);
	});
});

describe("homepage merchandising references", () => {
	it("protects the collection chosen for the main banner and the featured collections", () => {
		const homepage = {
			hero: { collectionSlug: "ramadan" },
			featuredCollections: { collectionSlugs: ["ete", " ramadan "] },
		};
		expect(references.homepageCollectionReferences("ramadan", homepage)).toEqual([
			{ kind: "homepage", label: "Bannière principale", href: "/vitrine/banniere" },
			{ kind: "homepage", label: "Collections à la une", href: "/vitrine/collections" },
		]);
		expect(references.homepageCollectionReferences("hiver", homepage)).toEqual([]);
		expect(
			rules.categoryDeletionBlockers({
				totalProducts: 0,
				subcategories: 0,
				references: [{ kind: "homepage", label: "Bannière principale" }],
			}),
		).toEqual([expect.stringMatching(/page d'accueil \(« Bannière principale »\)/)]);
	});

	it("reads the storefront's own homepage configuration (today: automatic, nothing named)", () => {
		expect(references.homepageCollectionReferences("featured-products")).toEqual([]);
	});

	it("blocks deleting a collection named by the homepage configuration", async () => {
		const fake = catalogue();
		fake.addCollection(1, "Ramadan");
		const slug = fake.state.collections.get(col(1))!.slug;
		const mod = await import("@/lib/content/defaults");
		const homepage = mod.defaultStorefrontContent.surfaces.homepage as {
			featuredCollections: { collectionSlugs: string[] };
		};
		const saved = homepage.featuredCollections.collectionSlugs;
		homepage.featuredCollections.collectionSlugs = [slug];
		try {
			const result = await collections.deleteCollection(sessionWith(MANAGER, fake.saleor), 1);
			expect(result).toMatchObject({ ok: false, blockers: [expect.stringMatching(/Collections à la une/)] });
			expect(fake.mutations()).toEqual([]);
		} finally {
			homepage.featuredCollections.collectionSlugs = saved;
		}
	});
});

describe("identifiers", () => {
	it("round-trips numbers and refuses other kinds", () => {
		expect(ids.numberFromId("Category", cat(12))).toBe(12);
		expect(ids.numberFromId("Collection", cat(12))).toBeNull();
		expect(ids.idFromNumber("Collection", 7)).toBe(col(7));
		expect(ids.parseCatalogueNumber("12")).toBe(12);
		expect(ids.parseCatalogueNumber("0")).toBeNull();
		expect(ids.parseCatalogueNumber("1e3")).toBeNull();
	});
});
