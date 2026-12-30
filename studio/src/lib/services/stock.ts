import "server-only";

import type { StaffSession } from "@studio/lib/auth/session";
import { stockAlerts, type StockAlerts } from "@studio/lib/metrics/stock";
import { channelWarehouseSets, unsellableWarehouses } from "./channel";
import { readInventory } from "./inventory";
import type { ServiceResult } from "./result";

/**
 * Out-of-stock and low-stock variants of the store channel (read-only): the very rows and
 * threshold of Catalogue → Stocks, so the dashboard and the inventory never disagree.
 */
export async function readStockAlerts(
	session: StaffSession,
): Promise<ServiceResult<StockAlerts & { threshold: number; unsellableWarehouses: string[] }>> {
	const inventory = await readInventory(session);
	if (inventory.status !== "ok") return inventory;
	const { channel, threshold, rawVariants } = inventory.data;
	return {
		status: "ok",
		data: {
			...stockAlerts(rawVariants, {
				threshold,
				channelWarehouseIds: channelWarehouseSets(channel).recorded,
				sellableWarehouseIds: channelWarehouseSets(channel).sellable,
			}),
			threshold,
			unsellableWarehouses: unsellableWarehouses(channel).map((warehouse) => warehouse.name),
		},
	};
}
