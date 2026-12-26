import { describe, expect, it } from "vitest";
import {
	activeAutoOffers,
	isAutoOfferCode,
	maskAutoOfferCode,
	parseAutoOffers,
	parseCodeHashes,
	pickBestOffer,
} from "./auto-offers";
import { linesBeforeOrderDiscount } from "./display";

describe("automatic cart offers (rules)", () => {
	const offers = parseAutoOffers(
		JSON.stringify([
			{ key: "aaaaaaaa01", name: "Offre fidélité", startsAt: "2026-12-01T00:00:00Z", endsAt: null },
			{ key: "bbbbbbbb02", name: "Plus tard", startsAt: "2027-01-01T00:00:00Z", endsAt: null },
			{ key: "cccccccc03", name: "Finie", startsAt: "2026-11-01T00:00:00Z", endsAt: "2026-12-01T00:00:00Z" },
			{ key: "BAD KEY", name: "x" },
			{ key: "dddddddd04", name: "" },
		]),
	);
	it("keeps only valid descriptors", () => {
		expect(offers.map((offer) => offer.key)).toEqual(["aaaaaaaa01", "bbbbbbbb02", "cccccccc03"]);
		expect(parseAutoOffers("{")).toEqual([]);
	});
	it("keeps only offers whose dates include now", () => {
		expect(activeAutoOffers(offers, new Date("2026-12-26T12:00:00Z")).map((offer) => offer.key)).toEqual([
			"aaaaaaaa01",
		]);
	});
	it("recognises the hidden codes by their prefix, case-insensitively", () => {
		expect(isAutoOfferCode("OFFRE-ABC")).toBe(true);
		expect(isAutoOfferCode(" offre-abc ")).toBe(true);
		expect(isAutoOfferCode("BIENVENUE10")).toBe(false);
		expect(isAutoOfferCode(null)).toBe(false);
	});
	it("picks the largest discount Saleor computed; ignores zero", () => {
		expect(
			pickBestOffer([
				{ key: "a", discount: 500 },
				{ key: "b", discount: 800 },
				{ key: "c", discount: 0 },
			]),
		).toEqual({
			key: "b",
			discount: 800,
		});
		expect(pickBestOffer([{ key: "a", discount: 0 }])).toBeNull();
		expect(
			pickBestOffer([
				{ key: "a", discount: 500 },
				{ key: "b", discount: 500 },
			])?.key,
		).toBe("a");
	});
	it("never sends an automatic offer's code to the browser", () => {
		expect(maskAutoOfferCode({ voucherCode: "OFFRE-1234567890ABCDEF", id: "x" })).toEqual({
			voucherCode: "OFFRE-",
			id: "x",
		});
		expect(maskAutoOfferCode({ voucherCode: "BIENVENUE10" })).toEqual({ voucherCode: "BIENVENUE10" });
	});
	it("reads only well-formed hashes", () => {
		const hash = "a".repeat(64);
		expect([...parseCodeHashes(JSON.stringify([hash, "nope"]))]).toEqual([hash]);
	});
});

describe("order-level discount presentation", () => {
	it("gives the discount back to the lines so the rows add up exactly", () => {
		// Saleor: 8 000 + 2 000 with −10 % → 7 200 + 1 800.
		expect(linesBeforeOrderDiscount([7200, 1800], 1000, 0)).toEqual([8000, 2000]);
		const out = linesBeforeOrderDiscount([3333, 3333, 3334], 1000, 0);
		expect(out.reduce((a, b) => a + b, 0)).toBe(11000);
		expect(linesBeforeOrderDiscount([4000], 0, 0)).toEqual([4000]);
	});
});
