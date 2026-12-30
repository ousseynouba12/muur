import { describe, expect, it, vi } from "vitest";
import { checkProductForm, type TypeRules } from "./form";
import { parseProductListParams, productListFilter, productListHref, VIEW_FILTERS } from "./list-query";
import {
	combinationKey,
	deletionBlocker,
	generateCombinations,
	mediaAssociation,
	newCombinations,
	normalizeSku,
	parsePrice,
	parseQuantity,
	priceRange,
	productIdFromNumber,
	productNumberFromId,
	productStock,
	publicationKey,
	richTextToText,
	suggestSku,
	textToRichText,
	uniqueSku,
	variantDeletionBlocker,
	variantStock,
} from "./rules";

vi.mock("server-only", () => ({}));

const W = new Set(["w1"]);

describe("publication", () => {
	it("is « Publié » only when published in the store channel", () => {
		expect(publicationKey([{ channel: { slug: "boutique" }, isPublished: true }], "boutique", true)).toBe(
			"publie",
		);
		expect(publicationKey([{ channel: { slug: "autre" }, isPublished: true }], "boutique", true)).toBe(
			"brouillon",
		);
		expect(publicationKey([{ channel: { slug: "boutique" }, isPublished: false }], "boutique", true)).toBe(
			"brouillon",
		);
		expect(publicationKey(null, "boutique", true)).toBe("brouillon");
	});

	it("follows Saleor: without any price a product is neither published nor a draft", () => {
		expect(publicationKey([{ channel: { slug: "boutique" }, isPublished: true }], "boutique", false)).toBe(
			"a-completer",
		);
		expect(publicationKey([{ channel: { slug: "boutique" }, isPublished: false }], "boutique", false)).toBe(
			"a-completer",
		);
	});
});

describe("stock (Saleor's availability rule)", () => {
	it("subtracts allocations and reservations per stock line, never below zero", () => {
		const stock = variantStock(
			[
				{ warehouse: { id: "w1" }, quantity: 10, quantityAllocated: 3, quantityReserved: 2 },
				{ warehouse: { id: "w2" }, quantity: 50, quantityAllocated: 0 },
			],
			W,
		);
		expect(stock).toEqual({
			physical: 10,
			allocated: 3,
			reserved: 2,
			available: 5,
			blocked: 0,
			blockedCause: null,
		});
		expect(variantStock([{ warehouse: { id: "w1" }, quantity: 2, quantityAllocated: 5 }], W).available).toBe(
			0,
		);
	});

	it("reads a product as out of stock when no line has anything left", () => {
		const sold = { stocks: [{ warehouse: { id: "w1" }, quantity: 4, quantityAllocated: 4 }] };
		const left = { stocks: [{ warehouse: { id: "w1" }, quantity: 4, quantityAllocated: 1 }] };
		expect(productStock([sold], W).outOfStock).toBe(true);
		expect(productStock([sold, left], W)).toMatchObject({ outOfStock: false, available: 3, allocated: 5 });
		expect(productStock([], W).outOfStock).toBe(true);
	});
});

describe("prices", () => {
	it("returns the channel's price range", () => {
		const listing = (slug: string, amount: number) => ({
			channelListings: [{ channel: { slug }, price: { amount, currency: "XOF" } }],
		});
		expect(priceRange([listing("b", 9000), listing("b", 7500), listing("x", 1)], "b")).toEqual({
			min: 7500,
			max: 9000,
			currency: "XOF",
		});
		expect(priceRange([listing("x", 1)], "b")).toBeNull();
	});

	it("accepts whole F CFA amounts only, positive and bounded", () => {
		expect(parsePrice("15 000", "XOF")).toBe(15000);
		expect(parsePrice("0", "XOF")).toBeNull();
		expect(parsePrice("-5", "XOF")).toBeNull();
		expect(parsePrice("12,50", "XOF")).toBeNull();
		expect(parsePrice("999999999", "XOF")).toBeNull();
		expect(parsePrice("12,50", "EUR")).toBe(12.5);
	});

	it("accepts whole, non-negative quantities", () => {
		expect(parseQuantity("")).toBe(0);
		expect(parseQuantity("12")).toBe(12);
		expect(parseQuantity("-1")).toBeNull();
		expect(parseQuantity("2.5")).toBeNull();
		expect(parseQuantity("100001")).toBeNull();
	});
});

describe("combinations", () => {
	const sizes = { attributeId: "size", valueIds: ["s", "m"] };
	const colours = { attributeId: "colour", valueIds: ["red", "black"] };

	it("crosses every selected value and skips empty options", () => {
		expect(generateCombinations([sizes, colours])).toHaveLength(4);
		expect(generateCombinations([sizes, { attributeId: "colour", valueIds: [] }])).toHaveLength(2);
		expect(generateCombinations([])).toEqual([[]]);
	});

	it("identifies a combination regardless of order", () => {
		expect(
			combinationKey([
				{ attributeId: "size", valueId: "s" },
				{ attributeId: "colour", valueId: "red" },
			]),
		).toBe(
			combinationKey([
				{ attributeId: "colour", valueId: "red" },
				{ attributeId: "size", valueId: "s" },
			]),
		);
	});

	it("never proposes an existing variant again, nor an option-less one next to existing variants", () => {
		const existing = [
			{
				values: [
					{ attributeId: "size", valueId: "s" },
					{ attributeId: "colour", valueId: "red" },
				],
			},
		];
		const rows = newCombinations([sizes, colours], existing);
		expect(rows).toHaveLength(3);
		expect(rows.map(combinationKey)).not.toContain(combinationKey(existing[0]!.values));
		expect(newCombinations([], existing)).toEqual([]);
		expect(newCombinations([], [])).toEqual([[]]);
	});
});

describe("references (SKU)", () => {
	it("proposes readable references and keeps them unique", () => {
		expect(suggestSku("Robe Wax Élégance", ["Rouge", "M"])).toBe("ROBE-WAX-ELEGANCE-ROUGE-M");
		expect(uniqueSku("ROBE", new Set(["ROBE", "ROBE-2"]))).toBe("ROBE-3");
		expect(normalizeSku(" robe wax-m ")).toBe("ROBE-WAX-M");
		expect(normalizeSku("robe/wax")).toBeNull();
	});
});

describe("description", () => {
	it("round-trips plain text through Saleor's rich text, escaping HTML", () => {
		const json = textToRichText("Bonjour <b>vous</b>\nligne 2\n\nParagraphe 2", 1);
		expect(JSON.parse(json!).blocks).toHaveLength(2);
		expect(json).toContain("&lt;b&gt;");
		expect(richTextToText(json)).toEqual({
			text: "Bonjour <b>vous</b>\nligne 2\n\nParagraphe 2",
			simplified: false,
		});
		expect(textToRichText("   ")).toBeNull();
	});

	it("flags formatting the plain editor cannot keep", () => {
		const rich = JSON.stringify({
			blocks: [
				{ type: "header", data: { text: "Titre" } },
				{ type: "paragraph", data: { text: "<b>gras</b>" } },
			],
		});
		expect(richTextToText(rich)).toEqual({ text: "Titre\n\ngras", simplified: true });
	});
});

describe("deletion", () => {
	const safe = { published: false, allocated: 0, variantsWithoutSku: 0, orderCount: 0 };
	it("allows only never-ordered drafts", () => {
		expect(deletionBlocker(safe)).toBeNull();
		expect(deletionBlocker({ ...safe, published: true })).toMatch(/Dépubliez/);
		expect(deletionBlocker({ ...safe, allocated: 1 })).toMatch(/réservées/);
		expect(deletionBlocker({ ...safe, orderCount: 2 })).toMatch(/commandes/);
		expect(deletionBlocker({ ...safe, variantsWithoutSku: 1 })).toMatch(/référence/);
	});

	it("keeps at least one variant", () => {
		expect(variantDeletionBlocker({ allocated: 0, orderCount: 0, hasSku: true, lastVariant: true })).toMatch(
			/au moins une/,
		);
		expect(
			variantDeletionBlocker({ allocated: 0, orderCount: 0, hasSku: true, lastVariant: false }),
		).toBeNull();
	});
});

describe("photo links", () => {
	const v = (id: string, colour: string, mediaIds: string[] = []) => ({
		id,
		values: [{ attributeId: "c", valueId: colour }],
		mediaIds,
	});
	it("reads « all », one colour, or a mixed set-up", () => {
		expect(mediaAssociation("m", [v("1", "red"), v("2", "black")], "c")).toEqual({ kind: "all" });
		expect(mediaAssociation("m", [v("1", "red", ["m"]), v("2", "red", ["m"]), v("3", "black")], "c")).toEqual(
			{ kind: "colour", valueId: "red" },
		);
		expect(mediaAssociation("m", [v("1", "red", ["m"]), v("2", "red")], "c")).toEqual({ kind: "mixed" });
		expect(mediaAssociation("m", [v("1", "red", ["m"]), v("2", "black", ["m"])], "c")).toEqual({
			kind: "mixed",
		});
	});
});

describe("identifiers", () => {
	it("maps product numbers and Saleor ids both ways, refusing other types", () => {
		expect(productNumberFromId(productIdFromNumber(166))).toBe(166);
		expect(productNumberFromId(btoa("Order:1"))).toBeNull();
		expect(productNumberFromId("%%%")).toBeNull();
	});
});

describe("list filters", () => {
	it("uses the same conditions for quick views and counters", () => {
		expect(productListFilter({ vue: "rupture" })).toEqual(VIEW_FILTERS.rupture);
		expect(productListFilter({ vue: "publies", q: "robe", categorie: "Q2F0OjE=" })).toEqual({
			isPublished: true,
			search: "robe",
			categories: ["Q2F0OjE="],
		});
	});

	it("ignores unknown or malformed parameters", () => {
		expect(parseProductListParams({ vue: "tout", categorie: "<script>", par: "500", page: "-1" })).toEqual(
			{},
		);
	});

	it("starts again on page one when a filter changes", () => {
		expect(productListHref({ q: "robe", apres: "abc", page: 3 }, { vue: "brouillons" })).toBe(
			"/catalogue/produits?q=robe&vue=brouillons",
		);
	});
});

describe("editor payload (server-side check)", () => {
	const type: TypeRules = {
		options: [
			{
				id: "size",
				name: "Taille",
				required: false,
				values: [
					{ id: "s", name: "S" },
					{ id: "m", name: "M" },
				],
			},
			{ id: "colour", name: "Couleur", required: false, values: [{ id: "red", name: "Rouge" }] },
		],
		characteristics: [
			{ id: "mat", name: "Matière", kind: "choice", required: true, values: [{ id: "coton" }] },
		],
		unsupported: [],
	};
	const base = {
		name: "Robe",
		description: "",
		categoryId: "Q2F0OjE=",
		collectionIds: [],
		characteristics: [{ attributeId: "mat", valueIds: ["coton"] }],
		prices: [],
		created: [
			{ key: "k1", values: [{ attributeId: "size", valueId: "s" }], price: "15000", stock: "3", sku: "" },
		],
	};
	const creating = { currency: "XOF", existing: [], creating: true };

	it("accepts a valid creation", () => {
		const result = checkProductForm(base, type, creating);
		expect(result.ok && result.data.created[0]).toMatchObject({ price: 15000, stock: 3, sku: null });
	});

	it("rejects values outside the product type (forged payload)", () => {
		const forged = {
			...base,
			created: [{ ...base.created[0], values: [{ attributeId: "size", valueId: "xxl" }] }],
		};
		expect(checkProductForm(forged, type, creating)).toMatchObject({
			ok: false,
			message: expect.stringMatching(/inconnue/),
		});
		const foreignPrice = { ...base, prices: [{ id: "UHJvZHVjdFZhcmlhbnQ6MQ==", price: "1" }] };
		expect(checkProductForm(foreignPrice, type, creating)).toMatchObject({
			ok: false,
			message: expect.stringMatching(/n'appartient pas/),
		});
	});

	it("rejects duplicate combinations and references", () => {
		const twice = { ...base, created: [base.created[0], { ...base.created[0], key: "k2" }] };
		expect(checkProductForm(twice, type, creating)).toMatchObject({
			ok: false,
			fieldErrors: { "row:k2": expect.any(String) },
		});
		const sameSku = {
			...base,
			created: [
				{ ...base.created[0], sku: "ROBE-1" },
				{ ...base.created[0], key: "k2", values: [{ attributeId: "size", valueId: "m" }], sku: "robe-1" },
			],
		};
		expect(checkProductForm(sameSku, type, creating)).toMatchObject({
			ok: false,
			fieldErrors: { "sku:k2": expect.any(String) },
		});
	});

	it("refuses to recreate an existing combination when editing", () => {
		const existing = [
			{ id: "v1", values: [{ attributeId: "size", valueId: "s" }], price: 15000, sku: "ROBE-S" },
		];
		const result = checkProductForm(base, type, { currency: "XOF", existing, creating: false });
		expect(result).toMatchObject({ ok: false, fieldErrors: { "row:k1": "Cette déclinaison existe déjà." } });
	});

	it("only keeps prices that really changed", () => {
		const existing = [
			{ id: "v1", values: [{ attributeId: "size", valueId: "s" }], price: 15000, sku: "ROBE-S" },
		];
		const result = checkProductForm({ ...base, created: [], prices: [{ id: "v1", price: "15 000" }] }, type, {
			currency: "XOF",
			existing,
			creating: false,
		});
		expect(result.ok && result.data.prices).toEqual([]);
	});

	it("enforces required information and negative quantities", () => {
		const result = checkProductForm(
			{ ...base, name: " ", characteristics: [], created: [{ ...base.created[0], stock: "-2" }] },
			type,
			creating,
		);
		expect(result).toMatchObject({
			ok: false,
			fieldErrors: {
				name: expect.any(String),
				"attr:mat": expect.any(String),
				"stock:k1": expect.any(String),
			},
		});
	});

	it("refuses types with information Studio cannot enter", () => {
		expect(checkProductForm(base, { ...type, unsupported: ["Éditeur"] }, creating)).toMatchObject({
			ok: false,
		});
	});
});

describe("reference proposals for long names", () => {
	it("cuts between words", () => {
		expect(suggestSku("Test P5 Chemise Dakar (copie)", ["L", "black"])).toBe("TEST-P5-CHEMISE-DAKAR-L-BLACK");
		expect(suggestSku("Élégance", [])).toBe("ELEGANCE");
	});
});
