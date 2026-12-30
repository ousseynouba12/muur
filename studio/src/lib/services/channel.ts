import "server-only";

import { cache } from "react";
import { DashboardChannelDocument } from "@studio/gql/graphql";
import type { StaffSession } from "@studio/lib/auth/session";
import { getStudioEnv } from "@studio/lib/env";
import {
	parseMerchantSettlementMetadata,
	type MerchantSettlementSettings,
} from "@/lib/merchant-settings/settlement";
import { warehouseSellable } from "@studio/lib/inventory/reach";
import { parseThreshold } from "@studio/lib/inventory/rules";
import { MESSAGES, unavailable, type ServiceResult } from "./result";

export type StoreChannel = {
	id: string;
	slug: string;
	currency: string;
	/**
	 * The channel's warehouses. `sellable`: Saleor can sell this warehouse's stock in the channel
	 * (a delivery zone or pickup reaches it; lib/inventory/reach.ts).
	 */
	warehouses: { id: string; name: string; sellable: boolean }[];
	/** Merchant settlement settings (public channel metadata); invalid numbers read as disabled. */
	settlement: MerchantSettlementSettings;
	/** Shop-wide low-stock threshold (public channel metadata); 5 when absent or invalid. */
	lowStockThreshold: number;
};

/** Warehouse sets of the store channel: where stock is recorded, and where it can be sold. */
export function channelWarehouseSets(channel: Pick<StoreChannel, "warehouses">) {
	return {
		recorded: new Set(channel.warehouses.map((warehouse) => warehouse.id)),
		sellable: new Set(channel.warehouses.filter((w) => w.sellable).map((warehouse) => warehouse.id)),
	};
}

/** Channel warehouses holding stock that cannot be sold (none reached by delivery or pickup). */
export function unsellableWarehouses(channel: Pick<StoreChannel, "warehouses">) {
	return channel.warehouses.filter((warehouse) => !warehouse.sellable);
}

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
			warehouses: (channel.warehouses ?? []).map((warehouse) => ({
				id: warehouse.id,
				name: warehouse.name,
				sellable: warehouseSellable(
					warehouse,
					channel.id,
					result.data.shop?.useLegacyShippingZoneStockAvailability,
				),
			})),
			settlement: parseMerchantSettlementMetadata(channel.settlement),
			lowStockThreshold: parseThreshold(channel.lowStock),
		},
	};
});
