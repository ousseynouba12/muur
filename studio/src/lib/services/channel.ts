import "server-only";

import { cache } from "react";
import { DashboardChannelDocument } from "@studio/gql/graphql";
import type { StaffSession } from "@studio/lib/auth/session";
import { getStudioEnv } from "@studio/lib/env";
import {
	parseMerchantSettlementMetadata,
	type MerchantSettlementSettings,
} from "@/lib/merchant-settings/settlement";
import { MESSAGES, unavailable, type ServiceResult } from "./result";

export type StoreChannel = {
	id: string;
	slug: string;
	currency: string;
	warehouses: { id: string; name: string }[];
	/** Merchant settlement settings (public channel metadata); invalid numbers read as disabled. */
	settlement: MerchantSettlementSettings;
};

/** The store channel Studio operates on (once per request). */
export const readStoreChannel = cache(async (session: StaffSession): Promise<ServiceResult<StoreChannel>> => {
	const result = await session.saleor(DashboardChannelDocument, {
		variables: { slug: getStudioEnv().channel },
	});
	if (!result.ok)
		return result.error.kind === "forbidden" ? { status: "forbidden" } : unavailable(MESSAGES.saleor);
	const channel = result.data.channel;
	if (!channel) return unavailable(MESSAGES.noChannel);
	return {
		status: "ok",
		data: {
			id: channel.id,
			slug: channel.slug,
			currency: channel.currencyCode,
			warehouses: (channel.warehouses ?? []).map((warehouse) => ({ id: warehouse.id, name: warehouse.name })),
			settlement: parseMerchantSettlementMetadata(channel.settlement),
		},
	};
});
