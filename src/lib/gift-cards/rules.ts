/**
 * MURIDEEN gift card rules shared by the storefront and Studio (pure, no I/O).
 *
 * Saleor issues a gift card when a gift card line is fulfilled; non-shippable cards are fulfilled
 * automatically when the order becomes fully paid. These rules keep that native flow safe for a
 * shop paid by hand (Wave / Orange Money):
 * - gift cards are bought on their own (a mixed cart would be partly fulfilled on payment);
 * - no discount code, promotion or gift card may pay for a gift card (Saleor issues the card at
 *   the price paid, and a card must never buy another card).
 *
 * Markers written on the checkout (copied onto the order) only drive customer-facing wording:
 * checkout metadata is customer-writable, so Studio never trusts them and reads product types.
 */

export const GIFT_CARD_KIND = "GIFT_CARD";

/** Order markers (public metadata) read by the e-mail templates and the order page. */
export const GIFT_CARD_METADATA_KEYS = {
	/** "1" when every line is a gift card. */
	order: "murideen_gift_card_order",
	/** Value of gift cards used on the order, formatted (« 12 000 F CFA »). */
	usedLabel: "murideen_gift_card_label",
	/** Same value, plain amount (« 12000 »). */
	usedAmount: "murideen_gift_card_amount",
} as const;

export type GiftCardLine = {
	quantity?: number | null;
	unitPrice?: { gross?: { amount: number } | null } | null;
	undiscountedUnitPrice?: { amount: number } | null;
	totalPrice?: { gross?: { amount: number } | null } | null;
	variant?: { product?: { productType?: { kind?: string | null } | null } | null } | null;
};

export const isGiftCardLine = (line: GiftCardLine): boolean =>
	line.variant?.product?.productType?.kind === GIFT_CARD_KIND;

export function cartComposition(lines: ReadonlyArray<GiftCardLine>) {
	const giftCards = lines.filter(isGiftCardLine).length;
	const others = lines.length - giftCards;
	return {
		giftCards,
		others,
		mixed: giftCards > 0 && others > 0,
		giftCardsOnly: giftCards > 0 && others === 0,
	};
}

export type GiftCardCheckoutProblem = "mixed" | "promo-code" | "gift-card" | "discounted";

/**
 * Why this checkout cannot be ordered as it is, or null. Physical-only checkouts are never
 * concerned (gift cards may pay for them, within the delivery-request restriction).
 */
export function giftCardCheckoutProblem(checkout: {
	lines: ReadonlyArray<GiftCardLine>;
	voucherCode?: string | null;
	giftCards?: ReadonlyArray<unknown> | null;
}): GiftCardCheckoutProblem | null {
	const composition = cartComposition(checkout.lines);
	if (composition.giftCards === 0) return null;
	if (composition.mixed) return "mixed";
	if (checkout.voucherCode) return "promo-code";
	if ((checkout.giftCards?.length ?? 0) > 0) return "gift-card";
	// A catalogue promotion lowering a gift card's price would issue a card worth less than its
	// face value (Saleor issues at the price paid): refused until the price is back to normal.
	const discounted = checkout.lines.some((line) => {
		const paid = line.unitPrice?.gross?.amount;
		const list = line.undiscountedUnitPrice?.amount;
		return paid !== undefined && list !== undefined && paid + 0.0005 < list;
	});
	return discounted ? "discounted" : null;
}

/**
 * Value covered by gift cards: what the lines and delivery cost after every discount, minus what
 * is left to pay. Saleor deducts gift cards from the total only (lines and delivery are net of
 * promotions and codes), so this is exact for checkouts and orders alike.
 */
export function giftCardCoverage(input: {
	lineTotals: ReadonlyArray<number>;
	shipping: number;
	total: number;
}): number {
	const gross = input.lineTotals.reduce((sum, amount) => sum + amount, 0) + input.shipping;
	return Math.max(0, Math.round((gross - input.total) * 100) / 100);
}
