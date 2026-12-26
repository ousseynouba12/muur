import "server-only";

import { createHash, createHmac } from "node:crypto";
import { AUTO_OFFER_PREFIX, normalizePromoCode } from "./auto-offers";

/**
 * Server-side secret shared by the storefront and MURIDEEN Studio (`MURIDEEN_OFFER_CODE_SECRET`,
 * at least 32 characters). Without it, automatic cart offers are off: nothing is applied, and an
 * offer code still on a cart is removed (never a discount the server cannot account for).
 */
export function offerCodeSecret(): string | null {
	const secret = process.env.MURIDEEN_OFFER_CODE_SECRET?.trim() ?? "";
	return secret.length >= 32 ? secret : null;
}

/** The hidden voucher code of an automatic cart offer (same on both servers). */
export function autoOfferCode(secret: string, channel: string, key: string): string {
	const digest = createHmac("sha256", secret).update(`${channel}:${key}`).digest("hex").toUpperCase();
	return `${AUTO_OFFER_PREFIX}${digest.slice(0, 24)}`;
}

/** SHA-256 of a promotional code (« Livraison offerte » list), never the code itself. */
export function promoCodeHash(code: string): string {
	return createHash("sha256").update(normalizePromoCode(code)).digest("hex");
}
