import "server-only";

import { gapBlocks, gapFromOrder, gapRefundState } from "@studio/lib/giftcards/discrepancy";
import { parseRestorations } from "@studio/lib/giftcards/rules";

import {
	OrderDetailDocument,
	OrdersListDocument,
	type OrdersListQuery,
	type OrdersListQueryVariables,
	RefundReasonPagesDocument,
	RefundReasonsDocument,
	type StudioOrderFragment,
} from "@studio/gql/graphql";
import type { StaffSession } from "@studio/lib/auth/session";
import { getStudioEnv } from "@studio/lib/env";
import { refundDueAmount, refundedInFullFrom, type MoneyState } from "@studio/lib/orders/business-status";
import {
	DEFAULT_PAGE_SIZE,
	planOrdersQuery,
	visibleViews,
	type ListParams,
	type QuickView,
} from "@studio/lib/orders/list-query";
import { collectPages } from "@studio/lib/metrics/pagination";
import { readStoreChannel, type StoreChannel } from "./channel";
import { MESSAGES, unavailable, type ServiceResult } from "./result";

export type OrderRow = {
	id: string;
	number: string;
	createdAt: string;
	status: string;
	chargeStatus: string;
	customerName: string | null;
	email: string | null;
	/** Only for staff allowed to see amounts (finance.view); otherwise never requested. */
	total: { amount: number; currency: string } | null;
	/** Held, refunded and balance (finance.view only): input of the business status. */
	money: MoneyState | null;
	/** Refunded in full (no amounts): never preparable. Computed on the server for everyone. */
	refundedInFull: boolean;
	/** « Livraison à chiffrer » (storefront flag, display only): unconfirmed request without a confirmed fee. */
	quotePending: boolean;
	/** Wording only (storefront marker): the request qualified for the national free delivery. */
	quoteOffered: boolean;
	pickup: boolean;
	pickupReady: boolean;
	/** Gift card purchase: nothing to deliver (only MURIDEEN gift cards are digital). */
	giftCard: boolean;
	/** Studio restored the gift cards this cancelled order used (every claim settled). */
	giftCardRestored: boolean;
	/** « Écart carte cadeau » not settled, or not checkable (yes/no only: no amounts). */
	giftCardGapBlocked: boolean;
	/** Cancelled order whose gap payment (held by Studio) is still owed back to the customer. */
	gapRefundDue: boolean;
};

export type OrdersPage = {
	rows: OrderRow[];
	totalCount: number | null;
	/** "cursor": Saleor paginates; "computed": Studio filtered every candidate, then paginated. */
	mode: "cursor" | "computed";
	pageInfo: {
		hasNextPage: boolean;
		hasPreviousPage: boolean;
		startCursor: string | null;
		endCursor: string | null;
	};
};

/** Candidate limit for filters Saleor cannot express (20 pages of 100). */
const MAX_CANDIDATE_PAGES = 20;

type ListNode = NonNullable<OrdersListQuery["orders"]>["edges"][number]["node"];

function toRow(node: ListNode, withMoney: boolean): OrderRow {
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
		quotePending: node.status === "UNCONFIRMED" && node.quoteFlag === "1" && node.quoteConfirmed !== "1",
		quoteOffered: node.offeredFlag === "national-request",
		pickup: Boolean(node.collectionPointName),
		pickupReady: node.pickupReady === "1",
		giftCard: node.isShippingRequired === false,
		giftCardRestored: (() => {
			const claims = parseRestorations(node.giftCardRestorations);
			return claims.length > 0 && claims.every((claim) => claim.status === "done");
		})(),
		giftCardGapBlocked: gapBlocks(gapFromOrder(node)),
		gapRefundDue: gapRefundState(node).state === "due",
		customerName: name || null,
		email: node.userEmail ?? null,
		total:
			withMoney && node.total
				? { amount: node.total.gross.amount, currency: node.total.gross.currency }
				: null,
		money:
			withMoney && node.totalCharged && node.totalRefunded && node.totalBalance
				? {
						held: node.totalCharged.amount,
						refunded: node.totalRefunded.amount,
						balance: node.totalBalance.amount,
					}
				: null,
		refundedInFull: refundedInFullFrom(node.preparationCharged, node.preparationRefunded),
	};
}

/** Every order matching `variables` (newest first), or "too_large" past the candidate limit. */
async function collectAll(
	session: StaffSession,
	variables: OrdersListQueryVariables,
): Promise<{ ok: true; nodes: ListNode[] } | { ok: false; reason: "too_large" | "error" }> {
	const pages = await collectPages<ListNode>(async (after) => {
		const result = await session.saleor(OrdersListDocument, {
			variables: { ...variables, first: 100, after },
		});
		if (!result.ok || !result.data.orders) return { error: true };
		return {
			items: result.data.orders.edges.map(({ node }) => node),
			hasNextPage: result.data.orders.pageInfo.hasNextPage,
			endCursor: result.data.orders.pageInfo.endCursor ?? null,
		};
	}, MAX_CANDIDATE_PAGES);
	return pages.ok ? { ok: true, nodes: pages.items } : { ok: false, reason: pages.reason };
}

/**
 * Orders of the store channel, newest first. Filters Saleor can express are paginated by
 * Saleor (cursors). Business statuses it cannot express (refunds, cancelled orders) are
 * computed by Studio over every candidate BEFORE pagination, so pages and counts are exact.
 */
export async function readOrdersList(
	session: StaffSession,
	params: ListParams,
): Promise<ServiceResult<OrdersPage>> {
	if (!session.can("orders.view").allowed) return { status: "forbidden" };
	const withMoney = session.can("finance.view").allowed;
	const channel = await readStoreChannel(session);
	if (channel.status !== "ok") return channel;
	const plan = planOrdersQuery(params, {
		channelId: channel.data.id,
		timeZone: getStudioEnv().timeZone,
		withMoney,
	});

	if (plan.keep) {
		const all = await collectAll(session, plan.variables);
		if (!all.ok) return unavailable(all.reason === "too_large" ? MESSAGES.tooLargeList : MESSAGES.saleor);
		const rows = all.nodes.map((node) => toRow(node, withMoney)).filter((row) => plan.keep!(row));
		const size = params.par ?? DEFAULT_PAGE_SIZE;
		const page = Math.min(params.page ?? 1, Math.max(1, Math.ceil(rows.length / size)));
		return {
			status: "ok",
			data: {
				mode: "computed",
				totalCount: rows.length,
				rows: rows.slice((page - 1) * size, page * size),
				pageInfo: {
					hasPreviousPage: page > 1,
					hasNextPage: page * size < rows.length,
					startCursor: null,
					endCursor: null,
				},
			},
		};
	}

	const result = await session.saleor(OrdersListDocument, { variables: plan.variables });
	if (!result.ok)
		return result.error.kind === "forbidden" ? { status: "forbidden" } : unavailable(MESSAGES.saleor);
	const orders = result.data.orders;
	if (!orders) return unavailable(MESSAGES.saleor);
	return {
		status: "ok",
		data: {
			mode: "cursor",
			totalCount: orders.totalCount ?? null,
			pageInfo: {
				hasNextPage: orders.pageInfo.hasNextPage,
				hasPreviousPage: orders.pageInfo.hasPreviousPage,
				startCursor: orders.pageInfo.startCursor ?? null,
				endCursor: orders.pageInfo.endCursor ?? null,
			},
			rows: orders.edges.map(({ node }) => toRow(node, withMoney)),
		},
	};
}

export type OrdersCounts = Partial<Record<QuickView, number>>;

/**
 * Orders per quick view (summary cards), with exactly the list's rules. Money-related views
 * (en attente de règlement, à rembourser) only for finance staff.
 */
export async function readOrdersCounts(session: StaffSession): Promise<ServiceResult<OrdersCounts>> {
	if (!session.can("orders.view").allowed) return { status: "forbidden" };
	const withMoney = session.can("finance.view").allowed;
	const channel = await readStoreChannel(session);
	if (channel.status !== "ok") return channel;
	const timeZone = getStudioEnv().timeZone;
	// Views are independent: counted in parallel (same rules as the list).
	const results = await Promise.all(
		visibleViews(withMoney).map(async (view): Promise<[QuickView, number | "too_large" | null]> => {
			const plan = planOrdersQuery({ vue: view }, { channelId: channel.data.id, timeZone, withMoney });
			if (plan.keep) {
				const all = await collectAll(session, plan.variables);
				if (!all.ok) return [view, all.reason === "too_large" ? "too_large" : null];
				return [
					view,
					all.nodes.map((node) => toRow(node, withMoney)).filter((row) => plan.keep!(row)).length,
				];
			}
			const result = await session.saleor(OrdersListDocument, { variables: { ...plan.variables, first: 1 } });
			const count = result.ok ? result.data.orders?.totalCount : null;
			return [view, typeof count === "number" ? count : null];
		}),
	);
	const counts: OrdersCounts = {};
	for (const [view, count] of results) {
		if (count === "too_large") return unavailable(MESSAGES.tooLargeList);
		if (count === null) return unavailable(MESSAGES.saleor);
		counts[view] = count;
	}
	return { status: "ok", data: counts };
}

export type PreparationQueue = {
	total: number;
	unconfirmed: number;
	unfulfilled: number;
	partiallyFulfilled: number;
	/** Pickup orders marked « Prête au retrait », waiting for the customer (counted apart). */
	readyForPickup: number;
};

/**
 * « À préparer » (dashboard): exactly the quick view's orders — fully paid, not shipped (or
 * partly), and not refunded in full. Counts only; no amounts leave this function.
 */
export async function readPreparationQueue(session: StaffSession): Promise<ServiceResult<PreparationQueue>> {
	if (!session.can("orders.view").allowed) return { status: "forbidden" };
	const channel = await readStoreChannel(session);
	if (channel.status !== "ok") return channel;
	const plan = planOrdersQuery(
		{ vue: "a-preparer" },
		{ channelId: channel.data.id, timeZone: getStudioEnv().timeZone, withMoney: false },
	);
	const all = await collectAll(session, plan.variables);
	if (!all.ok) return unavailable(all.reason === "too_large" ? MESSAGES.tooLarge : MESSAGES.saleor);
	const rows = all.nodes.map((node) => toRow(node, false)).filter((row) => plan.keep?.(row) ?? true);
	const count = (status: string) => rows.filter((row) => row.status === status).length;
	const ready = planOrdersQuery(
		{ vue: "pret-retrait" },
		{ channelId: channel.data.id, timeZone: getStudioEnv().timeZone, withMoney: false },
	);
	const readyResult = await session.saleor(OrdersListDocument, {
		variables: { ...ready.variables, first: 1 },
	});
	if (!readyResult.ok) return unavailable(MESSAGES.saleor);
	return {
		status: "ok",
		data: {
			total: rows.length,
			unconfirmed: count("UNCONFIRMED"),
			unfulfilled: count("UNFULFILLED"),
			partiallyFulfilled: count("PARTIALLY_FULFILLED"),
			readyForPickup: readyResult.data.orders?.totalCount ?? 0,
		},
	};
}

export type RefundsDue = { amount: number; orders: number; overpaid: number; currency: string };

/**
 * « À rembourser » (dashboard): what the merchant owes customers right now, from exactly the
 * quick view's candidates and rule (cancelled orders still holding money + overpayments).
 * Finance staff only.
 */
export async function readRefundsDue(session: StaffSession): Promise<ServiceResult<RefundsDue>> {
	if (!session.can("orders.view").allowed || !session.can("finance.view").allowed)
		return { status: "forbidden" };
	const channel = await readStoreChannel(session);
	if (channel.status !== "ok") return channel;
	const plan = planOrdersQuery(
		{ vue: "a-rembourser" },
		{ channelId: channel.data.id, timeZone: getStudioEnv().timeZone, withMoney: true },
	);
	const all = await collectAll(session, plan.variables);
	if (!all.ok) return unavailable(all.reason === "too_large" ? MESSAGES.tooLarge : MESSAGES.saleor);
	const rows = all.nodes.map((node) => toRow(node, true)).filter((row) => plan.keep?.(row) ?? true);
	let amount = 0;
	let overpaid = 0;
	for (const row of rows) {
		const due = refundDueAmount(row);
		amount += due;
		if (row.status !== "CANCELED" && row.status !== "EXPIRED" && due > 0) overpaid += 1;
	}
	return {
		status: "ok",
		data: { amount, orders: rows.length, overpaid, currency: channel.data.currency },
	};
}

export type LoadedOrder = { order: StudioOrderFragment; channel: StoreChannel; withMoney: boolean };

/** Parses "41" from the URL. Anything else is not an order of this store. */
export function parseOrderNumber(raw: string): number | null {
	return /^\d{1,9}$/.test(raw) ? Number(raw) : null;
}

/**
 * One order of the store channel, by number. Orders of other channels are never found here
 * (cross-channel access is impossible through Studio). Money fields are requested only
 * with finance.view.
 */
export async function readOrder(
	session: StaffSession,
	number: number,
	options: { withMoney?: boolean } = {},
): Promise<ServiceResult<LoadedOrder | null>> {
	if (!session.can("orders.view").allowed) return { status: "forbidden" };
	const withMoney = (options.withMoney ?? true) && session.can("finance.view").allowed;
	const channel = await readStoreChannel(session);
	if (channel.status !== "ok") return channel;
	const result = await session.saleor(OrderDetailDocument, {
		variables: { channelId: channel.data.id, number, withMoney },
	});
	if (!result.ok)
		return result.error.kind === "forbidden" ? { status: "forbidden" } : unavailable(MESSAGES.saleor);
	const order = result.data.orders?.edges[0]?.node ?? null;
	// Defence in depth: the filter already scopes to the channel.
	if (order && order.channel.id !== channel.data.id) return { status: "ok", data: null };
	return { status: "ok", data: order ? { order, channel: channel.data, withMoney } : null };
}

export type RefundReasons = { required: boolean; options: { id: string; title: string }[] };

/** Saleor's refund reasons. When a reason type is configured, Saleor requires one from staff. */
export async function readRefundReasons(session: StaffSession): Promise<ServiceResult<RefundReasons>> {
	const settings = await session.saleor(RefundReasonsDocument);
	if (!settings.ok) return unavailable(MESSAGES.saleor);
	const type = settings.data.refundSettings.reasonReferenceType;
	if (!type) return { status: "ok", data: { required: false, options: [] } };
	const pages = await session.saleor(RefundReasonPagesDocument, { variables: { pageTypeId: type.id } });
	if (!pages.ok) return unavailable(MESSAGES.saleor);
	return {
		status: "ok",
		data: {
			required: true,
			// MURIDEEN's French reasons (slug "murideen-…") first; others (e.g. demo data) after.
			options: (pages.data.pages?.edges ?? [])
				.map(({ node }) => node)
				.sort((a, b) => Number(!a.slug.startsWith("murideen-")) - Number(!b.slug.startsWith("murideen-")))
				.map((node) => ({ id: node.id, title: node.title })),
		},
	};
}
