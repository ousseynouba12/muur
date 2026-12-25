import { describe, expect, it } from "vitest";
import { cartComposition, giftCardCheckoutProblem, giftCardCoverage, isGiftCardLine } from "./rules";

const card = (paid = 25000, list = 25000) => ({
	unitPrice: { gross: { amount: paid } },
	undiscountedUnitPrice: { amount: list },
	variant: { product: { productType: { kind: "GIFT_CARD" } } },
});
const dress = { variant: { product: { productType: { kind: "NORMAL" } } } };

describe("gift card rules", () => {
	it("recognises gift card lines by product type", () => {
		expect(isGiftCardLine(card())).toBe(true);
		expect(isGiftCardLine(dress)).toBe(false);
		expect(isGiftCardLine({})).toBe(false);
	});

	it("gift cards are bought on their own", () => {
		expect(cartComposition([card(), dress])).toMatchObject({ mixed: true, giftCardsOnly: false });
		expect(cartComposition([card(), card()])).toMatchObject({ mixed: false, giftCardsOnly: true });
		expect(giftCardCheckoutProblem({ lines: [card(), dress] })).toBe("mixed");
	});

	it("no code, gift card or reduced price may pay for a gift card", () => {
		expect(giftCardCheckoutProblem({ lines: [card()], voucherCode: "BIENVENUE" })).toBe("promo-code");
		expect(giftCardCheckoutProblem({ lines: [card()], giftCards: [{}] })).toBe("gift-card");
		expect(giftCardCheckoutProblem({ lines: [card(22500, 25000)] })).toBe("discounted");
		expect(giftCardCheckoutProblem({ lines: [card()] })).toBeNull();
	});

	it("physical orders are not concerned (cards and codes may pay for them)", () => {
		expect(giftCardCheckoutProblem({ lines: [dress], voucherCode: "X", giftCards: [{}] })).toBeNull();
	});

	it("measures the value covered by gift cards", () => {
		expect(giftCardCoverage({ lineTotals: [9000], shipping: 1500, total: 0 })).toBe(10500);
		expect(giftCardCoverage({ lineTotals: [4000], shipping: 1500, total: 4000 })).toBe(1500);
		expect(giftCardCoverage({ lineTotals: [9000], shipping: 1500, total: 10500 })).toBe(0);
	});
});
