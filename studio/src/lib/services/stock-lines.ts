import "server-only";

import { StudioWarehouseStockLinesDocument } from "@studio/gql/graphql";
import type { StaffSession } from "@studio/lib/auth/session";
import { unsellableWarehouses, type StoreChannel } from "./channel";

/** One recorded stock line, as Studio's stock queries select it. */
export type RecordedStockLine = {
	id: string;
	warehouse: { id: string; name: string };
	quantity: number;
	quantityAllocated: number;
	quantityReserved?: number | null;
};

const CHUNK = 100;

/**
 * Channel-scoped reads (product editor, product lists, Catalogue → Stocks, dashboard) get no stock
 * line from a warehouse Saleor cannot sell from (lib/inventory/reach.ts): its units would read as 0.
 * When the store channel has such a warehouse, the recorded lines of these variants are read again
 * without the channel; otherwise nothing is fetched and Saleor's lines are used as they are.
 * `null`: the lines could not be read (the caller keeps the channel-scoped lines).
 */
async function recordedLines(
	session: StaffSession,
	channel: StoreChannel,
	variantIds: readonly string[],
): Promise<ReadonlyMap<string, RecordedStockLine[]> | null> {
	if (unsellableWarehouses(channel).length === 0 || variantIds.length === 0) return null;
	const ids = [...new Set(variantIds)];
	const lines = new Map<string, RecordedStockLine[]>();
	for (let start = 0; start < ids.length; start += CHUNK) {
		const chunk = ids.slice(start, start + CHUNK);
		const result = await session.saleor(StudioWarehouseStockLinesDocument, {
			variables: { ids: chunk, first: chunk.length },
		});
		if (!result.ok) return null;
		for (const { node } of result.data.productVariants?.edges ?? []) {
			lines.set(node.id, node.stocks ?? []);
		}
	}
	return lines;
}

type WithStocks = { id: string; stocks?: readonly unknown[] | null };

function replaced<V extends WithStocks>(variant: V, lines: ReadonlyMap<string, RecordedStockLine[]>): V {
	const recorded = lines.get(variant.id);
	// The recorded lines select every stock field Studio's queries read (a superset of each).
	return recorded ? ({ ...variant, stocks: recorded } as V) : variant;
}

/** Variants with their recorded stock lines (see `recordedLines`). */
export async function withRecordedStock<V extends WithStocks>(
	session: StaffSession,
	channel: StoreChannel,
	variants: readonly V[],
): Promise<V[]> {
	const lines = await recordedLines(
		session,
		channel,
		variants.map((variant) => variant.id),
	);
	return lines ? variants.map((variant) => replaced(variant, lines)) : [...variants];
}

/** Products whose variants carry their recorded stock lines (see `recordedLines`). */
export async function withRecordedProductStock<P extends { variants?: readonly WithStocks[] | null }>(
	session: StaffSession,
	channel: StoreChannel,
	products: readonly P[],
): Promise<P[]> {
	const lines = await recordedLines(
		session,
		channel,
		products.flatMap((product) => (product.variants ?? []).map((variant) => variant.id)),
	);
	if (!lines) return [...products];
	return products.map((product) =>
		product.variants
			? { ...product, variants: product.variants.map((variant) => replaced(variant, lines)) }
			: product,
	);
}
