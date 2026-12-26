import "server-only";

import { NationalDeliveryOfferDocument, type CountryCode } from "@/gql/graphql";
import { liveQuery } from "@/lib/saleor";
import { getCachedDeliverySettings, getLiveDeliverySettings } from "@/lib/custom/delivery-settings";
import { nationalOfferConsistent, type DeliverySettings } from "@/lib/merchant-settings/delivery";
import {
	activeThreshold,
	checkoutEligibilityLines,
	freeDeliveryStatus,
	type FreeDeliveryStatus,
} from "@/lib/merchant-settings/free-delivery";

type CartLines = Parameters<typeof checkoutEligibilityLines>[0];

/**
 * « Never advertise an inconsistent policy »: is every domestic area's free twin listed by Saleor
 * right now (public query)? Unknown → false (nothing is promised).
 */
async function offeredEverywhere(channel: string, settings: DeliverySettings): Promise<boolean> {
	if (!settings.home) return false;
	const result = await liveQuery(NationalDeliveryOfferDocument, {
		variables: { channel, country: settings.home as CountryCode },
	});
	if (!result.ok) return false;
	return nationalOfferConsistent(
		settings,
		(result.data.shop.availableShippingMethods ?? []).map((method) => ({
			id: method.id,
			price: method.price.amount,
			// Saleor's public bound fields are deprecated: Studio checks the bounds (staff API).
			minimum: null,
			maximum: null,
		})),
	);
}

/** The national policy as the cart sees it. `configured: false` = never set up (Phase 7B rules). */
export type CartFreeDelivery = { configured: boolean; status: FreeDeliveryStatus | null };

/**
 * The cart's national free-delivery status, from the live policy and the cart's own Saleor lines:
 * the same calculation as the checkout and the shipping filter. `status: null` when it cannot be
 * known (the indicator then shows nothing rather than a possibly wrong promise).
 */
export async function cartFreeDeliveryStatus(channel: string, lines: CartLines): Promise<CartFreeDelivery> {
	try {
		const settings = await getLiveDeliverySettings(channel);
		if (!settings) return { configured: true, status: null };
		if (settings.freeDelivery === undefined) return { configured: false, status: null };
		if (!lines || lines.length === 0) return { configured: true, status: null };
		const status = freeDeliveryStatus(settings.freeDelivery, { lines: checkoutEligibilityLines(lines) });
		if (
			(status.kind === "below" || status.kind === "reached") &&
			!(await offeredEverywhere(channel, settings))
		)
			return { configured: true, status: null };
		return { configured: true, status };
	} catch {
		return { configured: true, status: null };
	}
}

/**
 * The advertised policy (« dès X F CFA ») — cached, busted by Saleor's channel metadata webhook.
 * `configured: false`: never set up; `threshold: null`: off (nothing advertised).
 */
export async function advertisedFreeDelivery(
	channel: string,
): Promise<{ configured: boolean; threshold: number | null }> {
	try {
		const settings = await getCachedDeliverySettings(channel);
		if (!settings) return { configured: true, threshold: null };
		const threshold = activeThreshold(settings.freeDelivery);
		if (threshold !== null && !(await offeredEverywhere(channel, settings)))
			return { configured: true, threshold: null };
		return { configured: settings.freeDelivery !== undefined, threshold };
	} catch {
		return { configured: true, threshold: null };
	}
}
