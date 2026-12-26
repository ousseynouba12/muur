/**
 * « Offre sur le panier » — automatic cart offers (pure rules, shared with MURIDEEN Studio).
 *
 * Each offer is a native Saleor whole-order voucher (minimum amount, percentage or fixed value,
 * dates, optional use limit) whose code the customer never sees. The storefront server applies
 * the best eligible offer to merchandise carts and never to gift card purchases; Saleor stays the
 * authority on eligibility and on the discount itself (the storefront only compares the amounts
 * Saleor computes).
 *
 * - Codes start with `OFFRE-` and are derived from a server-side secret (`auto-offer-code.ts`):
 *   unguessable, never stored where customers can read them. Merchant codes may not use the prefix.
 * - The channel's public metadata lists only non-secret descriptors (key, merchant-facing name,
 *   dates): `murideen_auto_offers`.
 * - « Livraison offerte » codes are refused on delivery requests (« Tarif sur devis »): the channel
 *   lists their SHA-256 (`murideen_free_delivery_codes`), never the codes themselves.
 */

export const AUTO_OFFERS_METADATA_KEY = "murideen_auto_offers";
export const FREE_DELIVERY_CODES_METADATA_KEY = "murideen_free_delivery_codes";
export const AUTO_OFFER_PREFIX = "OFFRE-";
/** Checkout / order public metadata: the discount as the customer sees it (e-mails, pages). */
export const DISCOUNT_NAME_METADATA_KEY = "murideen_discount_name";

const MAX_OFFERS = 20;

export type AutoOfferDescriptor = {
	/** Stable random key (the code is derived from it). */
	key: string;
	/** Merchant-defined name, shown to customers (« Offre : … »). */
	name: string;
	startsAt: string | null;
	endsAt: string | null;
};

const KEY_RE = /^[a-z0-9]{8,40}$/;

export function parseAutoOffers(raw: string | null | undefined): AutoOfferDescriptor[] {
	if (!raw) return [];
	let value: unknown;
	try {
		value = JSON.parse(raw);
	} catch {
		return [];
	}
	if (!Array.isArray(value)) return [];
	const offers: AutoOfferDescriptor[] = [];
	for (const entry of value.slice(0, MAX_OFFERS)) {
		if (!entry || typeof entry !== "object") continue;
		const { key, name, startsAt, endsAt } = entry as Record<string, unknown>;
		if (typeof key !== "string" || !KEY_RE.test(key)) continue;
		if (typeof name !== "string" || !name.trim() || name.length > 120) continue;
		const date = (input: unknown) =>
			typeof input === "string" && !Number.isNaN(Date.parse(input)) ? input : null;
		offers.push({ key, name: name.trim(), startsAt: date(startsAt), endsAt: date(endsAt) });
	}
	return offers;
}

/** Offers whose dates include `now` (Saleor checks the dates again when applying the code). */
export function activeAutoOffers(offers: readonly AutoOfferDescriptor[], now: Date): AutoOfferDescriptor[] {
	const time = now.getTime();
	return offers.filter(
		(offer) =>
			(!offer.startsAt || Date.parse(offer.startsAt) <= time) &&
			(!offer.endsAt || Date.parse(offer.endsAt) > time),
	);
}

export const isAutoOfferCode = (code: string | null | undefined): boolean =>
	typeof code === "string" && code.trim().toUpperCase().startsWith(AUTO_OFFER_PREFIX);

export type OfferTrial = { key: string; discount: number };

/** The offer giving the largest discount Saleor computed (ties: the first listed). */
export function pickBestOffer(trials: readonly OfferTrial[]): OfferTrial | null {
	let best: OfferTrial | null = null;
	for (const trial of trials) {
		if (trial.discount <= 0.0005) continue;
		if (!best || trial.discount > best.discount + 0.0005) best = trial;
	}
	return best;
}

export function parseCodeHashes(raw: string | null | undefined): Set<string> {
	if (!raw) return new Set();
	try {
		const value = JSON.parse(raw) as unknown;
		return new Set(
			Array.isArray(value)
				? value.filter((h): h is string => typeof h === "string" && /^[0-9a-f]{64}$/.test(h))
				: [],
		);
	} catch {
		return new Set();
	}
}

/** Codes are compared case-insensitively, without surrounding spaces (as Saleor does). */
export const normalizePromoCode = (code: string) => code.trim().toUpperCase();

/**
 * Before a checkout leaves the server: an automatic offer's code becomes the bare prefix, so the
 * browser knows an offer applies (its name is Saleor's `discountName`) without ever seeing the code.
 */
export function maskAutoOfferCode<T extends { voucherCode?: string | null }>(checkout: T): T {
	return isAutoOfferCode(checkout.voucherCode) ? { ...checkout, voucherCode: AUTO_OFFER_PREFIX } : checkout;
}
