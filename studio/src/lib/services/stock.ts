import "server-only";

import { DashboardStockDocument } from "@studio/gql/graphql";
import type { StaffSession } from "@studio/lib/auth/session";
import { getStudioEnv } from "@studio/lib/env";
import { collectPages } from "@studio/lib/metrics/pagination";
import { stockAlerts, type StockAlerts, type StockVariantInput } from "@studio/lib/metrics/stock";
import { readStoreChannel } from "./channel";
import { MESSAGES, unavailable, type ServiceResult } from "./result";

const MAX_PAGES = 20;

/** Out-of-stock and low-stock variants of the store channel (read-only). */
export async function readStockAlerts(
	session: StaffSession,
): Promise<ServiceResult<StockAlerts & { threshold: number }>> {
	if (!session.can("inventory.manage").allowed) return { status: "forbidden" };
	const channel = await readStoreChannel(session);
	if (channel.status !== "ok") return channel;
	const { lowStockThreshold } = getStudioEnv();

	const pages = await collectPages<StockVariantInput>(async (after) => {
		const result = await session.saleor(DashboardStockDocument, {
			variables: { channel: channel.data.slug, after },
		});
		if (!result.ok) return { error: result.error };
		const variants = result.data.productVariants;
		return {
			items: (variants?.edges ?? []).map(({ node }) => node),
			hasNextPage: variants?.pageInfo.hasNextPage ?? false,
			endCursor: variants?.pageInfo.endCursor ?? null,
		};
	}, MAX_PAGES);
	if (!pages.ok) return unavailable(pages.reason === "too_large" ? MESSAGES.tooLarge : MESSAGES.saleor);

	return {
		status: "ok",
		data: {
			...stockAlerts(pages.items, {
				threshold: lowStockThreshold,
				channelWarehouseIds: new Set(channel.data.warehouses.map((warehouse) => warehouse.id)),
			}),
			threshold: lowStockThreshold,
		},
	};
}
