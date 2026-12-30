import "server-only";

import {
	InventoryProductVariantsDocument,
	InventoryVariantDocument,
	InventoryVariantsDocument,
	type StudioInventoryVariantFragment,
} from "@studio/gql/graphql";
import type { StaffSession } from "@studio/lib/auth/session";
import {
	inventoryRow,
	parseHistory,
	type HistoryEntry,
	type InventoryRow,
} from "@studio/lib/inventory/rules";
import { collectPages } from "@studio/lib/metrics/pagination";
import { productNumberFromId } from "@studio/lib/products/rules";
import { channelWarehouseSets, readStoreChannel, type StoreChannel } from "./channel";
import { withRecordedStock } from "./stock-lines";
import { MESSAGES, unavailable, type ServiceResult } from "./result";

const denied = { status: "forbidden" as const };
/** 30 pages of 100 variants: beyond, the page says the data is too large (never truncates). */
const MAX_PAGES = 30;

export type Inventory = {
	channel: StoreChannel;
	threshold: number;
	rows: (InventoryRow & { productNumber: number | null })[];
	/** The variants as Saleor returned them (dashboard alerts reuse them). */
	rawVariants: StudioInventoryVariantFragment[];
	/** Every manual adjustment still kept (all variants), newest first. */
	history: (HistoryEntry & { variantId: string; productNumber: number | null })[];
};

const warehouseIdsOf = (channel: StoreChannel) => channelWarehouseSets(channel).recorded;
const rowOf = (variant: StudioInventoryVariantFragment, channel: StoreChannel) => {
	const sets = channelWarehouseSets(channel);
	return inventoryRow(variant, sets.recorded, channel.lowStockThreshold, sets.sellable, sets.blocked);
};

async function inventoryChannel(session: StaffSession): Promise<ServiceResult<StoreChannel>> {
	if (!session.can("inventory.manage").allowed) return denied;
	return readStoreChannel(session);
}

/** Every variant of the store channel with its stock in the channel's warehouses. */
export async function readInventory(session: StaffSession): Promise<ServiceResult<Inventory>> {
	const channel = await inventoryChannel(session);
	if (channel.status !== "ok") return channel;
	let forbidden = false;
	const pages = await collectPages<StudioInventoryVariantFragment>(async (after) => {
		const result = await session.saleor(InventoryVariantsDocument, {
			variables: { channel: channel.data.slug, after },
		});
		if (!result.ok) {
			forbidden = result.error.kind === "forbidden";
			return { error: result.error };
		}
		const connection = result.data.productVariants;
		return {
			items: connection?.edges.map(({ node }) => node) ?? [],
			hasNextPage: connection?.pageInfo.hasNextPage ?? false,
			endCursor: connection?.pageInfo.endCursor ?? null,
		};
	}, MAX_PAGES);
	if (forbidden) return denied;
	if (!pages.ok) return unavailable(pages.reason === "too_large" ? MESSAGES.tooLarge : MESSAGES.saleor);
	const variants = await withRecordedStock(session, channel.data, pages.items);
	const threshold = channel.data.lowStockThreshold;
	return {
		status: "ok",
		data: {
			channel: channel.data,
			threshold,
			rawVariants: variants,
			rows: variants.map((variant) => ({
				...rowOf(variant, channel.data),
				productNumber: productNumberFromId(variant.product.id),
			})),
			history: variants
				.flatMap((variant) =>
					parseHistory(variant.history).map((entry) => ({
						...entry,
						variantId: variant.id,
						productNumber: productNumberFromId(variant.product.id),
					})),
				)
				.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0)),
		},
	};
}

export type VariantStock = {
	variant: StudioInventoryVariantFragment;
	row: InventoryRow;
	/** Stock lines in the store channel's warehouses (others are never touched). */
	lines: {
		stockId: string;
		warehouseId: string;
		warehouseName: string;
		quantity: number;
		allocated: number;
		reserved: number;
	}[];
	channel: StoreChannel;
};

function linesOf(variant: StudioInventoryVariantFragment, channel: StoreChannel): VariantStock["lines"] {
	const warehouses = warehouseIdsOf(channel);
	return (variant.stocks ?? [])
		.filter((stock) => warehouses.has(stock.warehouse.id))
		.map((stock) => ({
			stockId: stock.id,
			warehouseId: stock.warehouse.id,
			warehouseName: stock.warehouse.name,
			quantity: stock.quantity,
			allocated: stock.quantityAllocated,
			reserved: stock.quantityReserved ?? 0,
		}));
}

/** One variant read fresh from Saleor (`null`: no such variant). */
export async function readVariantStock(
	session: StaffSession,
	variantId: string,
): Promise<ServiceResult<VariantStock | null>> {
	const channel = await inventoryChannel(session);
	if (channel.status !== "ok") return channel;
	const result = await session.saleor(InventoryVariantDocument, { variables: { id: variantId } });
	if (!result.ok) return result.error.kind === "forbidden" ? denied : unavailable(MESSAGES.saleor);
	const variant = result.data.productVariant;
	if (!variant) return { status: "ok", data: null };
	return {
		status: "ok",
		data: {
			variant,
			row: rowOf(variant, channel.data),
			lines: linesOf(variant, channel.data),
			channel: channel.data,
		},
	};
}

export type ProductStock = {
	productId: string;
	productName: string;
	productNumber: number | null;
	inChannel: boolean;
	variants: (VariantStock & { variantId: string })[];
	channel: StoreChannel;
};

/** One product's variants read fresh (bulk replenishment). `null`: no such product. */
export async function readProductStock(
	session: StaffSession,
	productId: string,
): Promise<ServiceResult<ProductStock | null>> {
	const channel = await inventoryChannel(session);
	if (channel.status !== "ok") return channel;
	const result = await session.saleor(InventoryProductVariantsDocument, { variables: { id: productId } });
	if (!result.ok) return result.error.kind === "forbidden" ? denied : unavailable(MESSAGES.saleor);
	const product = result.data.product;
	if (!product) return { status: "ok", data: null };
	return {
		status: "ok",
		data: {
			productId: product.id,
			productName: product.name,
			productNumber: productNumberFromId(product.id),
			inChannel: (product.channelListings ?? []).some(
				(listing) => listing.channel.slug === channel.data.slug,
			),
			channel: channel.data,
			variants: (product.variants ?? []).map((variant) => ({
				variantId: variant.id,
				variant,
				row: rowOf(variant, channel.data),
				lines: linesOf(variant, channel.data),
				channel: channel.data,
			})),
		},
	};
}
