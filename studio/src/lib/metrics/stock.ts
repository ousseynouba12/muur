/**
 * Stock alerts (pure). Availability is Saleor's own `quantityAvailable` for the channel
 * (stock in the channel's warehouses minus allocations and active reservations, capped by
 * the site's per-checkout limit — irrelevant at alert thresholds). Variants that do not
 * track inventory, and pre-order variants (separate threshold rules), are excluded.
 */
export type StockVariantInput = {
	id: string;
	name: string;
	sku?: string | null;
	trackInventory: boolean;
	preorder?: unknown;
	quantityAvailable?: number | null;
	product: { id: string; name: string };
	stocks?: ReadonlyArray<{
		warehouse: { id: string; name: string };
		quantity: number;
		quantityAllocated: number;
		quantityReserved?: number | null;
	}> | null;
};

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
	tracked: number;
	unknown: number;
	alerts: StockAlert[];
};

export function stockAlerts(
	variants: ReadonlyArray<StockVariantInput>,
	options: { threshold: number; channelWarehouseIds: ReadonlySet<string> },
): StockAlerts {
	const result: StockAlerts = { out: 0, low: 0, tracked: 0, unknown: 0, alerts: [] };
	for (const variant of variants) {
		if (!variant.trackInventory || variant.preorder) continue;
		result.tracked++;
		const available = variant.quantityAvailable;
		if (typeof available !== "number" || !Number.isFinite(available)) {
			result.unknown++;
			continue;
		}
		const level = available <= 0 ? "out" : available <= options.threshold ? "low" : null;
		if (!level) continue;
		result[level]++;
		result.alerts.push({
			variantId: variant.id,
			productName: variant.product.name,
			variantName: variant.name,
			sku: variant.sku ?? null,
			available: Math.max(0, available),
			level,
			warehouses: (variant.stocks ?? [])
				.filter((stock) => options.channelWarehouseIds.has(stock.warehouse.id))
				.map((stock) => ({
					name: stock.warehouse.name,
					quantity: stock.quantity,
					allocated: stock.quantityAllocated,
					reserved: stock.quantityReserved ?? 0,
				})),
		});
	}
	result.alerts.sort((a, b) => a.available - b.available || a.productName.localeCompare(b.productName, "fr"));
	return result;
}
