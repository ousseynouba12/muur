import { describe, expect, it } from "vitest";
import { isTechnicalIdentifier, variantLabelForEmail } from "./line-labels";

describe("variantLabelForEmail", () => {
	it("uses translated attribute values (size, colour)", () => {
		expect(
			variantLabelForEmail({
				name: "M / Red",
				sku: "BOUBOU-M-RED",
				attributes: [
					{ values: [{ name: "M" }] },
					{ values: [{ name: "Red", translation: { name: "Bordeaux" } }] },
				],
			}),
		).toBe("M · Bordeaux");
	});

	it("falls back to a meaningful variant name", () => {
		expect(variantLabelForEmail({ name: "Coffret cadeau", sku: "GIFT-01", attributes: [] })).toBe(
			"Coffret cadeau",
		);
	});

	it("never shows technical identifiers", () => {
		// Demo data: the variant's name is its base64 global id ("ProductVariant:384").
		expect(variantLabelForEmail({ name: "UHJvZHVjdFZhcmlhbnQ6Mzg0", sku: null, attributes: [] })).toBe("");
		expect(variantLabelForEmail({ name: "SKU-123", sku: "SKU-123", attributes: [] })).toBe("");
		expect(variantLabelForEmail({ name: "ID:384", attributes: [] })).toBe("");
		expect(variantLabelForEmail(null)).toBe("");
	});
});

describe("isTechnicalIdentifier", () => {
	it("keeps ordinary words", () => {
		expect(isTechnicalIdentifier("Bordeaux")).toBe(false);
		expect(isTechnicalIdentifier("Wax")).toBe(false);
		expect(isTechnicalIdentifier("Ensemble")).toBe(false);
	});
});
