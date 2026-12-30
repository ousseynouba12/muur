/**
 * Stock alerts (pure), with the inventory rules of Catalogue → Stocks: availability per stock
 * line in the store channel's warehouses (physical − allocated − reserved, never below zero;
 * not Saleor's `quantityAvailable`, which is capped by the per-checkout limit), the shop-wide
 * threshold, and untracked or pre-order variants left out (no stock limit).
 */
import type { BlockCause } from "@studio/lib/inventory/reach";
import { inventoryRow, isUnsellableStatus, type InventoryVariantInput } from "@studio/lib/inventory/rules";

export type StockVariantInput = InventoryVariantInput;

export type StockAlert = {
	variantId: string;
	productName: string;
	variantName: string;
	sku: string | null;
	available: number;
	level: "out" | "low";
	/** Physical / allocated / reserved per channel warehouse, as recorded by Saleor. */
	warehouses: { name: string; quantity: number; allocated: number; reserved: number }[];
};

export type StockAlerts = {
	out: number;
	low: number;
	/** Variants with units in stock that cannot be sold (no delivery area or pickup reaches them). */
	blocked: number;
	tracked: number;
	alerts: StockAlert[];
};

export function stockAlerts(
	variants: ReadonlyArray<StockVariantInput>,
	options: {
		threshold: number;
		channelWarehouseIds: ReadonlySet<string>;
		/** Warehouses Saleor sells from (default: all channel warehouses). */
		sellableWarehouseIds?: ReadonlySet<string>;
		/** Why each unsellable warehouse cannot sell. */
		blockedCauses?: ReadonlyMap<string, BlockCause>;
	},
): StockAlerts {
	const result: StockAlerts = { out: 0, low: 0, blocked: 0, tracked: 0, alerts: [] };
	for (const variant of variants) {
		const row = inventoryRow(
			variant,
			options.channelWarehouseIds,
			options.threshold,
			options.sellableWarehouseIds,
			options.blockedCauses,
		);
		if (!row.tracked) continue;
		result.tracked++;
		// Units there but not for sale (delivery setup): counted apart, never as out of stock.
		if (isUnsellableStatus(row.status)) {
			result.blocked++;
			continue;
		}
		const level = row.status === "rupture" ? "out" : row.status === "faible" ? "low" : null;
		if (!level) continue;
		result[level]++;
		result.alerts.push({
			variantId: variant.id,
			productName: variant.product.name,
			variantName: variant.name,
			sku: variant.sku ?? null,
			available: row.figures.available,
			level,
			warehouses: (variant.stocks ?? [])
				.filter((stock) => options.channelWarehouseIds.has(stock.warehouse.id))
				.map((stock) => ({
					name: stock.warehouse.name ?? "",
					quantity: stock.quantity,
					allocated: stock.quantityAllocated,
					reserved: stock.quantityReserved ?? 0,
				})),
		});
	}
	result.alerts.sort((a, b) => a.available - b.available || a.productName.localeCompare(b.productName, "fr"));
	return result;
}
