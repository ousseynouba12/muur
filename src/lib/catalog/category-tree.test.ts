import { describe, expect, it } from "vitest";
import { buildCategoryTree, findCategoryPath, getCategoryPillNav, type FlatCategory } from "./category-tree";

const cat = (id: string, parentId: string | null, productCount = 1): FlatCategory => ({
	id,
	parentId,
	name: id.toUpperCase(),
	slug: id,
	urlSlug: id,
	productCount,
});

const flat = [
	cat("robes", null, 5),
	cat("longues", "robes", 3),
	cat("courtes", "robes", 2),
	cat("ceremonie", "longues", 1),
	cat("ensembles", null, 2),
	cat("vide", null, 0),
	cat("vide-enfant", "robes", 0),
];

describe("buildCategoryTree", () => {
	it("nests children and drops branches without channel products", () => {
		const tree = buildCategoryTree(flat);
		expect(tree.map((n) => n.slug)).toEqual(["robes", "ensembles"]);
		expect(tree[0].children.map((n) => n.slug)).toEqual(["longues", "courtes"]);
		expect(tree[0].children[0].children.map((n) => n.slug)).toEqual(["ceremonie"]);
		expect(tree[1].children).toEqual([]);
		expect(tree[0].href).toBe("/categories/robes");
	});

	it("ignores cycles, self-parents, orphans and duplicates", () => {
		const tree = buildCategoryTree([
			cat("a", null),
			cat("b", "c"),
			cat("c", "b"),
			cat("self", "self"),
			cat("orphan", "missing"),
			cat("a", "b"),
			cat("child", "a"),
		]);
		expect(tree.map((n) => n.slug)).toEqual(["a"]);
		expect(tree[0].children.map((n) => n.slug)).toEqual(["child"]);
	});

	it("caps depth", () => {
		const deep = [cat("l0", null), cat("l1", "l0"), cat("l2", "l1"), cat("l3", "l2")];
		const tree = buildCategoryTree(deep, 2);
		expect(tree[0].children[0].children).toEqual([]);
	});
});

describe("category navigation helpers", () => {
	const tree = buildCategoryTree(flat);

	it("finds the ancestor path", () => {
		expect(findCategoryPath(tree, "ceremonie").map((n) => n.slug)).toEqual(["robes", "longues", "ceremonie"]);
		expect(findCategoryPath(tree, "unknown")).toEqual([]);
	});

	it("shows children on a parent page", () => {
		const nav = getCategoryPillNav(tree, "robes");
		expect(nav?.all.slug).toBe("robes");
		expect(nav?.items.map((n) => n.slug)).toEqual(["longues", "courtes"]);
		expect(nav?.activeId).toBe("robes");
	});

	it("shows parent + siblings on a leaf page", () => {
		const nav = getCategoryPillNav(tree, "courtes");
		expect(nav?.all.slug).toBe("robes");
		expect(nav?.items.map((n) => n.slug)).toEqual(["longues", "courtes"]);
		expect(nav?.activeId).toBe("courtes");
	});

	it("hides the row for a root without children", () => {
		expect(getCategoryPillNav(tree, "ensembles")).toBeNull();
	});
});
