import "server-only";

import {
	AutoOfferApplyDocument,
	AutoOfferCheckoutDocument,
	AutoOfferRemoveDocument,
	ChannelPromotionSettingsLiveDocument,
} from "@/gql/graphql";
import { cartComposition } from "@/lib/gift-cards/rules";
import { liveQuery, mutate } from "@/lib/saleor";
import { autoOfferCode, offerCodeSecret, promoCodeHash } from "@/lib/promotions/auto-offer-code";
import {
	AUTO_OFFERS_METADATA_KEY,
	FREE_DELIVERY_CODES_METADATA_KEY,
	activeAutoOffers,
	isAutoOfferCode,
	parseAutoOffers,
	parseCodeHashes,
	pickBestOffer,
	type AutoOfferDescriptor,
} from "@/lib/promotions/auto-offers";

export type PromotionSettings = { offers: AutoOfferDescriptor[]; freeDeliveryHashes: Set<string> };

/** Live read of the channel's promotion settings; `null` when Saleor cannot be read. */
export async function getLivePromotionSettings(channel: string): Promise<PromotionSettings | null> {
	const result = await liveQuery(ChannelPromotionSettingsLiveDocument, { variables: { channel } });
	if (!result.ok) return null;
	const meta = (result.data.channel?.metafields ?? {}) as Record<string, string>;
	return {
		offers: parseAutoOffers(meta[AUTO_OFFERS_METADATA_KEY]),
		freeDeliveryHashes: parseCodeHashes(meta[FREE_DELIVERY_CODES_METADATA_KEY]),
	};
}

/** Is this code one of the merchant's « Livraison offerte » codes (by hash)? */
export function isFreeDeliveryCode(settings: PromotionSettings | null, code: string): boolean {
	return Boolean(settings?.freeDeliveryHashes.has(promoCodeHash(code)));
}

export type AutoOfferOutcome =
	| {
			status: "unchanged" | "applied" | "removed" | "none";
			offer: AutoOfferDescriptor | null;
			discount: number;
	  }
	| { status: "customer-code"; offer: null; discount: number }
	| { status: "unavailable"; offer: null; discount: number };

// One evaluation at a time per checkout in this server process: interleaved trials of two
// requests would otherwise leave a non-best offer on. Saleor applies each code atomically; the
// check before ordering runs again regardless.
const running = new Map<string, Promise<AutoOfferOutcome>>();

/**
 * Puts the best eligible automatic cart offer on a merchandise checkout, or takes it off:
 * - gift card purchases: never an offer (one left on is removed);
 * - a code the customer entered is never touched;
 * - each active offer is tried in Saleor and the largest discount Saleor computes wins; an offer
 *   no longer eligible (minimum, dates, use limit) is simply refused by Saleor and skipped.
 */
export function syncAutoOffer(checkoutId: string): Promise<AutoOfferOutcome> {
	const previous = running.get(checkoutId) ?? Promise.resolve(null);
	const next = previous
		.catch(() => null)
		.then(() => evaluate(checkoutId))
		.finally(() => {
			if (running.get(checkoutId) === next) running.delete(checkoutId);
		});
	running.set(checkoutId, next);
	return next;
}

async function evaluate(checkoutId: string): Promise<AutoOfferOutcome> {
	const read = await liveQuery(AutoOfferCheckoutDocument, { variables: { id: checkoutId } });
	if (!read.ok || !read.data.checkout) return { status: "unavailable", offer: null, discount: 0 };
	const checkout = read.data.checkout;
	const current = checkout.voucherCode ?? null;
	const currentDiscount = checkout.discount?.amount ?? 0;
	if (current && !isAutoOfferCode(current))
		return { status: "customer-code", offer: null, discount: currentDiscount };

	const remove = async (): Promise<AutoOfferOutcome> => {
		if (!current) return { status: "none", offer: null, discount: 0 };
		const removed = await mutate(AutoOfferRemoveDocument, { variables: { id: checkoutId, code: current } });
		const errors = removed.ok ? (removed.data.checkoutRemovePromoCode?.errors ?? []) : null;
		if (errors === null || errors.length > 0)
			return { status: "unavailable", offer: null, discount: currentDiscount };
		return { status: "removed", offer: null, discount: 0 };
	};

	if (cartComposition(checkout.lines).giftCards > 0) return remove();
	const secret = offerCodeSecret();
	if (!secret) return remove();
	const settings = await getLivePromotionSettings(checkout.channel.slug);
	if (!settings) return { status: "unavailable", offer: null, discount: currentDiscount };
	const channel = checkout.channel.slug;
	const candidates = activeAutoOffers(settings.offers, new Date()).map((offer) => ({
		offer,
		code: autoOfferCode(secret, channel, offer.key),
	}));
	if (candidates.length === 0) return remove();

	// One candidate already applied by Saleor with a discount: nothing to compare.
	const applied = candidates.find((candidate) => candidate.code === current);
	if (candidates.length === 1 && applied && currentDiscount > 0.0005)
		return { status: "unchanged", offer: applied.offer, discount: currentDiscount };

	const trials: { key: string; discount: number; code: string }[] = [];
	let onCheckout = current;
	for (const candidate of candidates) {
		const result = await mutate(AutoOfferApplyDocument, {
			variables: { id: checkoutId, code: candidate.code },
		});
		if (!result.ok) return { status: "unavailable", offer: null, discount: currentDiscount };
		const payload = result.data.checkoutAddPromoCode;
		if (!payload?.checkout || (payload.errors?.length ?? 0) > 0) continue; // not eligible (Saleor)
		onCheckout = payload.checkout.voucherCode ?? null;
		trials.push({
			key: candidate.offer.key,
			discount: payload.checkout.discount?.amount ?? 0,
			code: candidate.code,
		});
	}
	const best = pickBestOffer(trials);
	if (!best) {
		if (!onCheckout) return { status: current ? "removed" : "none", offer: null, discount: 0 };
		const removed = await mutate(AutoOfferRemoveDocument, {
			variables: { id: checkoutId, code: onCheckout },
		});
		const errors = removed.ok ? (removed.data.checkoutRemovePromoCode?.errors ?? []) : null;
		if (errors === null || errors.length > 0) return { status: "unavailable", offer: null, discount: 0 };
		return { status: current ? "removed" : "none", offer: null, discount: 0 };
	}
	const bestCode = trials.find((trial) => trial.key === best.key)!.code;
	if (onCheckout !== bestCode) {
		const result = await mutate(AutoOfferApplyDocument, { variables: { id: checkoutId, code: bestCode } });
		const payload = result.ok ? result.data.checkoutAddPromoCode : null;
		if (!payload?.checkout || (payload.errors?.length ?? 0) > 0)
			return { status: "unavailable", offer: null, discount: 0 };
	}
	const offer = candidates.find((candidate) => candidate.offer.key === best.key)!.offer;
	return { status: bestCode === current ? "unchanged" : "applied", offer, discount: best.discount };
}
