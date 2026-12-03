import "server-only";

import {
	DashboardOutstandingDocument,
	DashboardPaymentEventsDocument,
	DashboardRecentOrdersDocument,
	DashboardToPrepareDocument,
} from "@studio/gql/graphql";
import type { StaffSession } from "@studio/lib/auth/session";
import { getStudioEnv } from "@studio/lib/env";
import { outstandingAmount, type Outstanding } from "@studio/lib/metrics/orders";
import { collectPages } from "@studio/lib/metrics/pagination";
import {
	collectedPaymentsInPeriod,
	type CollectedPayments,
	type OrderPaymentsInput,
} from "@studio/lib/metrics/payments";
import { monthLabel, startOfMonthInZone } from "@studio/lib/metrics/time";
import { readStoreChannel, type StoreChannel } from "./channel";
import { MESSAGES, unavailable, type ServiceResult } from "./result";

/** Pages of 100 orders; beyond this the dashboard reports "too large" instead of guessing. */
const MAX_PAGES = 20;

type Saleor = StaffSession["saleor"];

async function withChannel<T>(
	session: StaffSession,
	run: (channel: StoreChannel, saleor: Saleor) => Promise<ServiceResult<T>>,
): Promise<ServiceResult<T>> {
	const channel = await readStoreChannel(session);
	if (channel.status !== "ok") return channel;
	return run(channel.data, session.saleor);
}

export type MonthlyCollections = CollectedPayments & { currency: string; monthLabel: string; from: string };

/** "Encaissements du mois": recorded payments minus refunds dated this month (Dakar time). */
export async function readMonthlyCollections(
	session: StaffSession,
	now = new Date(),
): Promise<ServiceResult<MonthlyCollections>> {
	if (!session.can("finance.view").allowed) return { status: "forbidden" };
	const { timeZone } = getStudioEnv();
	const from = startOfMonthInZone(now, timeZone);

	return withChannel<MonthlyCollections>(session, async (channel, saleor) => {
		const pages = await collectPages<OrderPaymentsInput>(async (after) => {
			const result = await saleor(DashboardPaymentEventsDocument, {
				variables: { channelId: channel.id, since: from.toISOString(), after },
			});
			if (!result.ok) return { error: result.error };
			const orders = result.data.orders;
			return {
				items: (orders?.edges ?? []).map(({ node }) => node),
				hasNextPage: orders?.pageInfo.hasNextPage ?? false,
				endCursor: orders?.pageInfo.endCursor ?? null,
			};
		}, MAX_PAGES);
		if (!pages.ok) return unavailable(pages.reason === "too_large" ? MESSAGES.tooLarge : MESSAGES.saleor);

		const totals = collectedPaymentsInPeriod(pages.items, { from, to: now, currency: channel.currency });
		return {
			status: "ok",
			data: {
				...totals,
				currency: channel.currency,
				monthLabel: monthLabel(now, timeZone),
				from: from.toISOString(),
			},
		};
	});
}

/** "En attente de règlement": amount still owed on unpaid or partially paid live orders. */
export async function readOutstanding(
	session: StaffSession,
): Promise<ServiceResult<Outstanding & { currency: string }>> {
	if (!session.can("finance.view").allowed) return { status: "forbidden" };
	return withChannel<Outstanding & { currency: string }>(session, async (channel, saleor) => {
		const pages = await collectPages(async (after) => {
			const result = await saleor(DashboardOutstandingDocument, {
				variables: { channelId: channel.id, after },
			});
			if (!result.ok) return { error: result.error };
			const orders = result.data.orders;
			return {
				items: (orders?.edges ?? []).map(({ node }) => node),
				hasNextPage: orders?.pageInfo.hasNextPage ?? false,
				endCursor: orders?.pageInfo.endCursor ?? null,
			};
		}, MAX_PAGES);
		if (!pages.ok) return unavailable(pages.reason === "too_large" ? MESSAGES.tooLarge : MESSAGES.saleor);
		return {
			status: "ok",
			data: { ...outstandingAmount(pages.items, channel.currency), currency: channel.currency },
		};
	});
}

export type ToPrepare = {
	total: number;
	unconfirmed: number;
	unfulfilled: number;
	partiallyFulfilled: number;
};

/** "À préparer": fully paid orders still awaiting (complete) fulfilment. Counts only. */
export async function readToPrepare(session: StaffSession): Promise<ServiceResult<ToPrepare>> {
	if (!session.can("orders.view").allowed) return { status: "forbidden" };
	return withChannel<ToPrepare>(session, async (channel, saleor) => {
		const result = await saleor(DashboardToPrepareDocument, { variables: { channelId: channel.id } });
		if (!result.ok)
			return result.error.kind === "forbidden" ? { status: "forbidden" } : unavailable(MESSAGES.saleor);
		const count = (connection: { totalCount?: number | null } | null | undefined) => connection?.totalCount;
		const [unconfirmed, unfulfilled, partiallyFulfilled] = [
			count(result.data.unconfirmed),
			count(result.data.unfulfilled),
			count(result.data.partiallyFulfilled),
		];
		if (
			typeof unconfirmed !== "number" ||
			typeof unfulfilled !== "number" ||
			typeof partiallyFulfilled !== "number"
		) {
			return unavailable(MESSAGES.saleor);
		}
		return {
			status: "ok",
			data: {
				total: unconfirmed + unfulfilled + partiallyFulfilled,
				unconfirmed,
				unfulfilled,
				partiallyFulfilled,
			},
		};
	});
}

export type RecentOrder = {
	id: string;
	number: string;
	createdAt: string;
	status: string;
	chargeStatus: string;
	customerName: string | null;
	/** Only for staff allowed to see amounts (finance.view). */
	total: { amount: number; currency: string } | null;
};

/** Latest orders (summary). Amounts are withheld from staff without the finance capability. */
export async function readRecentOrders(
	session: StaffSession,
	first = 6,
): Promise<ServiceResult<RecentOrder[]>> {
	if (!session.can("orders.view").allowed) return { status: "forbidden" };
	const showAmounts = session.can("finance.view").allowed;
	return withChannel<RecentOrder[]>(session, async (channel, saleor) => {
		const result = await saleor(DashboardRecentOrdersDocument, {
			variables: { channelId: channel.id, first },
		});
		if (!result.ok)
			return result.error.kind === "forbidden" ? { status: "forbidden" } : unavailable(MESSAGES.saleor);
		return {
			status: "ok",
			data: (result.data.orders?.edges ?? []).map(({ node }) => {
				const name = [node.billingAddress?.firstName, node.billingAddress?.lastName]
					.filter(Boolean)
					.join(" ")
					.trim();
				return {
					id: node.id,
					number: node.number,
					createdAt: node.created,
					status: node.status,
					chargeStatus: node.chargeStatus,
					customerName: name || null,
					total: showAmounts
						? { amount: node.total.gross.amount, currency: node.total.gross.currency }
						: null,
				};
			}),
		};
	});
}
