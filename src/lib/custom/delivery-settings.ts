import "server-only";

import { ChannelDeliverySettingsLiveDocument, ChannelMerchantSettingsDocument } from "@/gql/graphql";
import { CACHE_PROFILES, cachedQuery, liveQuery } from "@/lib/saleor";
import {
	DELIVERY_SETTINGS_KEY,
	EMPTY_DELIVERY_SETTINGS,
	NO_DELIVERY_VIEW,
	allDestinations,
	isInternationalArea,
	parseDeliverySettings,
	quoteMethodKeys,
	type CheckoutDeliveryView,
	type DeliverySettings,
} from "@/lib/merchant-settings/delivery";
import { activeThreshold } from "@/lib/merchant-settings/free-delivery";

async function fetchCachedDeliverySettings(channel: string): Promise<DeliverySettings | null> {
	"use cache";
	// Cached under the `channels` tag: Saleor's `channel_metadata_updated` webhook busts it.
	const data = await cachedQuery(ChannelMerchantSettingsDocument, {
		profile: CACHE_PROFILES.channels,
		variables: { channel, keys: [DELIVERY_SETTINGS_KEY] },
	});
	const raw = (data.channel?.metafields as Record<string, string> | null)?.[DELIVERY_SETTINGS_KEY];
	return parseDeliverySettings(raw);
}

/** Cached settings for display (advertised national threshold). `null` = unreadable. */
export async function getCachedDeliverySettings(channel: string): Promise<DeliverySettings | null> {
	return fetchCachedDeliverySettings(channel);
}

/** Display only (address form, pickup card). A Saleor outage shows no list rather than a stale one. */
export async function getCheckoutDeliveryView(channel: string): Promise<CheckoutDeliveryView> {
	try {
		const settings = await fetchCachedDeliverySettings(channel);
		if (!settings) return NO_DELIVERY_VIEW;
		return {
			home: settings.home ?? null,
			destinations: allDestinations(settings),
			acceptsOthers: settings.areas.some(
				(area) => area.offered !== false && area.acceptOthers === true && !isInternationalArea(area),
			),
			quoteMethods: quoteMethodKeys(settings),
			freeDeliveryThreshold: activeThreshold(settings.freeDelivery),
			pickup: {
				enabled: settings.pickup.enabled,
				name: settings.pickup.name,
				hours: settings.pickup.hours,
				instructions: settings.pickup.instructions,
			},
		};
	} catch (error) {
		console.error("[delivery] settings unavailable", error);
		return NO_DELIVERY_VIEW;
	}
}

/**
 * Live settings for server-side checks. `null` = unreadable (Saleor down or a damaged value):
 * callers refuse instead of allowing.
 */
export async function getLiveDeliverySettings(channel: string): Promise<DeliverySettings | null> {
	const result = await liveQuery(ChannelDeliverySettingsLiveDocument, { variables: { channel } });
	if (!result.ok) return null;
	if (!result.data.channel) return EMPTY_DELIVERY_SETTINGS;
	return parseDeliverySettings(result.data.channel.metafield);
}
