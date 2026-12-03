import "server-only";

import { ChannelMerchantSettingsDocument } from "@/gql/graphql";
import { CACHE_PROFILES, cachedQuery } from "@/lib/saleor";
import {
	EMPTY_MERCHANT_SETTLEMENT_SETTINGS,
	SETTLEMENT_METADATA_KEY_LIST,
	parseMerchantSettlementMetadata,
	type MerchantSettlementSettings,
} from "@/lib/merchant-settings/settlement";

async function fetchMerchantSettlementSettings(channel: string): Promise<MerchantSettlementSettings> {
	"use cache";
	// Cached under the `channels` tag: Saleor's `channel_metadata_updated` webhook busts it
	// via /api/revalidate, so merchant edits go live without a deployment.
	const data = await cachedQuery(ChannelMerchantSettingsDocument, {
		profile: CACHE_PROFILES.channels,
		variables: { channel, keys: [...SETTLEMENT_METADATA_KEY_LIST] },
	});
	return parseMerchantSettlementMetadata(data.channel?.metafields as Record<string, string> | null);
}

/**
 * Public merchant settlement settings for a channel. A Saleor outage is never cached
 * (the cached read throws) and degrades to "not configured": no number is shown rather
 * than a stale or invalid one.
 */
export async function getMerchantSettlementSettings(channel: string): Promise<MerchantSettlementSettings> {
	try {
		return await fetchMerchantSettlementSettings(channel);
	} catch (error) {
		console.error("[merchant-settings] settlement settings unavailable", error);
		return EMPTY_MERCHANT_SETTLEMENT_SETTINGS;
	}
}
