import "server-only";

import { getDefaultLocaleSlug, resolveLocaleFromSlug } from "@/config/locale";
import { ChannelMerchantSettingsDocument } from "@/gql/graphql";
import { bindCacheProfile, CACHE_PROFILES, cachedQuery } from "@/lib/saleor";
import { loadStorefrontContent } from "@/lib/content/provider";
import { applyStorefrontSettings } from "@/lib/content/apply-storefront-settings";
import { STOREFRONT_SETTINGS_KEY_LIST, parseStorefrontSettings } from "@/lib/merchant-settings/storefront";
import type { StorefrontContent } from "@/lib/content/types";
import { DELIVERY_SETTINGS_KEY, parseDeliverySettings } from "@/lib/merchant-settings/delivery";
import { activeThreshold } from "@/lib/merchant-settings/free-delivery";

/**
 * Cached storefront marketing copy for a channel + browse locale slug.
 * Cache tags use BCP 47; GraphQL uses Saleor base language codes from the slug.
 *
 * « Ma vitrine » settings (this channel's public metadata) are read under the same
 * `storefront-content:{channel}:{locale}` tag; Saleor's CHANNEL_METADATA_UPDATED webhook
 * busts it for that channel only (src/app/api/revalidate). An outage throws — never cached.
 */
export async function getStorefrontContent(
	channel: string,
	localeSlug: string = getDefaultLocaleSlug(),
): Promise<StorefrontContent> {
	"use cache";
	const bcp47 = resolveLocaleFromSlug(localeSlug).bcp47;
	bindCacheProfile(CACHE_PROFILES.storefrontContent, { channel, locale: bcp47 });

	const [content, settings] = await Promise.all([
		loadStorefrontContent({ channel, locale: localeSlug }),
		cachedQuery(ChannelMerchantSettingsDocument, {
			profile: CACHE_PROFILES.storefrontContent,
			tag: { channel, locale: bcp47 },
			variables: { channel, keys: [...STOREFRONT_SETTINGS_KEY_LIST, DELIVERY_SETTINGS_KEY] },
		}),
	]);
	const metafields = settings.channel?.metafields as Record<string, string> | null;
	const applied = applyStorefrontSettings(content, parseStorefrontSettings(metafields));
	// « Livraison offerte partout au Sénégal », once configured, is the only free-delivery threshold:
	// it feeds the `{freeShippingThreshold}` placeholder of the merchant's copy (announcement bar) —
	// empty while the policy is off.
	const delivery = parseDeliverySettings(metafields?.[DELIVERY_SETTINGS_KEY]);
	if (!delivery || delivery.freeDelivery === undefined) return applied;
	return {
		...applied,
		policies: {
			...applied.policies,
			shipping: {
				...applied.policies.shipping,
				freeShippingThreshold: activeThreshold(delivery.freeDelivery),
			},
		},
	};
}
