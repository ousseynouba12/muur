import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const { autoOfferCode, offerCodeSecret, promoCodeHash } = await import("./auto-offer-code");

describe("hidden offer codes", () => {
	it("are deterministic per channel and key, prefixed, and differ across keys and secrets", () => {
		const secret = "s".repeat(40);
		const code = autoOfferCode(secret, "studio-test", "aaaaaaaa01");
		expect(code).toMatch(/^OFFRE-[0-9A-F]{24}$/);
		expect(autoOfferCode(secret, "studio-test", "aaaaaaaa01")).toBe(code);
		expect(autoOfferCode(secret, "studio-test", "bbbbbbbb02")).not.toBe(code);
		expect(autoOfferCode("t".repeat(40), "studio-test", "aaaaaaaa01")).not.toBe(code);
		expect(autoOfferCode(secret, "default-channel", "aaaaaaaa01")).not.toBe(code);
	});
	it("need a secret of at least 32 characters", () => {
		const previous = process.env.MURIDEEN_OFFER_CODE_SECRET;
		process.env.MURIDEEN_OFFER_CODE_SECRET = "short";
		expect(offerCodeSecret()).toBeNull();
		process.env.MURIDEEN_OFFER_CODE_SECRET = "x".repeat(32);
		expect(offerCodeSecret()).toBe("x".repeat(32));
		process.env.MURIDEEN_OFFER_CODE_SECRET = previous;
	});
	it("hash codes case-insensitively", () => {
		expect(promoCodeHash(" livraison ")).toBe(promoCodeHash("LIVRAISON"));
	});
});
