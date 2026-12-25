import "server-only";

import {
	CustomerChannelOrdersDocument,
	CustomerDetailDocument,
	CustomerOrderHistoryDocument,
	CustomersListDocument,
	type StudioCustomerAddressFragment,
} from "@studio/gql/graphql";
import type { StaffSession } from "@studio/lib/auth/session";
import { idFromNumber, numberFromId } from "@studio/lib/catalogue/ids";
import { customerStats, normalizePhone, parseNotes, type CustomerNote } from "@studio/lib/customers/rules";
import { getStudioEnv } from "@studio/lib/env";
import { collectPages } from "@studio/lib/metrics/pagination";
import { startOfMonthInZone } from "@studio/lib/metrics/time";
import {
	fulfilmentBadge,
	paymentBadge,
	refundedInFullFrom,
	type StatusInput,
} from "@studio/lib/orders/business-status";
import { readStoreChannel } from "./channel";
import { MESSAGES, unavailable, type ServiceResult } from "./result";

const denied = { status: "forbidden" as const };
const MAX_PAGES = 30;

/** What this staff member may see (enforced here, on the server: never sent otherwise). */
function access(session: StaffSession) {
	return {
		orders: session.can("orders.view").allowed,
		money: session.can("orders.view").allowed && session.can("finance.view").allowed,
		notes: session.can("customers.notes").allowed,
		edit: session.can("customers.edit").allowed,
		deactivate: session.can("customers.deactivate").allowed,
	};
}
export type CustomerAccess = ReturnType<typeof access>;

/** Contact phone: the one recorded in Studio, else the default addresses' phone. */
function contactPhone(node: {
	contactPhone?: string | null;
	defaultShippingAddress?: { phone?: string | null } | null;
	defaultBillingAddress?: { phone?: string | null } | null;
}): { phone: string | null; fromAddress: boolean } {
	const own = normalizePhone(node.contactPhone);
	if (own) return { phone: own, fromAddress: false };
	const fallback =
		normalizePhone(node.defaultShippingAddress?.phone) ?? normalizePhone(node.defaultBillingAddress?.phone);
	return { phone: fallback, fromAddress: Boolean(fallback) };
}

type ChannelOrder = { created: string; status: string; held: number | null; userId: string | null };

async function readChannelOrders(
	session: StaffSession,
	channelId: string,
	withMoney: boolean,
): Promise<ChannelOrder[] | "too_large" | null> {
	const pages = await collectPages<ChannelOrder>(async (after) => {
		const result = await session.saleor(CustomerChannelOrdersDocument, {
			variables: { channel: channelId, after, withMoney },
		});
		if (!result.ok) return { error: result.error };
		const connection = result.data.orders;
		return {
			items: (connection?.edges ?? []).map(({ node }) => ({
				created: node.created,
				status: node.status,
				held: withMoney ? (node.totalCharged?.amount ?? 0) : null,
				userId: node.user?.id ?? null,
			})),
			hasNextPage: connection?.pageInfo.hasNextPage ?? false,
			endCursor: connection?.pageInfo.endCursor ?? null,
		};
	}, MAX_PAGES);
	if (!pages.ok) return pages.reason === "too_large" ? "too_large" : null;
	return pages.items;
}

export type CustomerRow = {
	number: number;
	firstName: string;
	lastName: string;
	email: string;
	phone: string | null;
	isActive: boolean;
	dateJoined: string;
	/** Only with order access; `spent` only with financial access. */
	stats: { orders: number; lastOrderAt: string | null; recurring: boolean; spent?: number } | null;
};

export type CustomerDirectory = {
	access: CustomerAccess;
	currency: string;
	rows: CustomerRow[];
	summary: { total: number; newThisMonth: number; recurring: number | null; guestOrders: number | null };
};

/**
 * Every customer account (global in Saleor, staff accounts excluded) with, when allowed, their
 * figures in the Studio channel. Read in full so counters, filters and pages agree.
 */
export async function readCustomerDirectory(
	session: StaffSession,
): Promise<ServiceResult<CustomerDirectory>> {
	if (!session.can("customers.view").allowed) return denied;
	const rights = access(session);
	const channel = await readStoreChannel(session);
	if (channel.status !== "ok") return channel;
	let forbidden = false;
	const customers = await collectPages(async (after) => {
		const result = await session.saleor(CustomersListDocument, { variables: { after } });
		if (!result.ok) {
			forbidden = result.error.kind === "forbidden";
			return { error: result.error };
		}
		const connection = result.data.customers;
		return {
			items: connection?.edges.map(({ node }) => node) ?? [],
			hasNextPage: connection?.pageInfo.hasNextPage ?? false,
			endCursor: connection?.pageInfo.endCursor ?? null,
		};
	}, MAX_PAGES);
	if (forbidden) return denied;
	if (!customers.ok)
		return unavailable(customers.reason === "too_large" ? MESSAGES.tooLarge : MESSAGES.saleor);

	let byUser: Map<string, ChannelOrder[]> | null = null;
	let guestOrders: number | null = null;
	if (rights.orders) {
		const orders = await readChannelOrders(session, channel.data.id, rights.money);
		if (orders === "too_large") return unavailable(MESSAGES.tooLarge);
		if (!orders) return unavailable(MESSAGES.saleor);
		byUser = new Map();
		guestOrders = 0;
		for (const order of orders) {
			if (!order.userId) {
				if (order.status !== "CANCELED" && order.status !== "EXPIRED" && order.status !== "DRAFT")
					guestOrders++;
				continue;
			}
			byUser.set(order.userId, [...(byUser.get(order.userId) ?? []), order]);
		}
	}

	const monthStart = startOfMonthInZone(new Date(), getStudioEnv().timeZone).toISOString();
	const rows: CustomerRow[] = customers.items.flatMap((node) => {
		if (node.isStaff) return [];
		const number = numberFromId("User", node.id);
		if (number === null) return [];
		let stats: CustomerRow["stats"] = null;
		if (byUser) {
			const computed = customerStats(byUser.get(node.id) ?? []);
			stats = { orders: computed.orders, lastOrderAt: computed.lastOrderAt, recurring: computed.recurring };
			if (rights.money) stats.spent = computed.spent;
		}
		return [
			{
				number,
				firstName: node.firstName,
				lastName: node.lastName,
				email: node.email,
				phone: contactPhone(node).phone,
				isActive: node.isActive,
				dateJoined: node.dateJoined,
				stats,
			},
		];
	});
	return {
		status: "ok",
		data: {
			access: rights,
			currency: channel.data.currency,
			rows,
			summary: {
				total: rows.length,
				newThisMonth: rows.filter((row) => row.dateJoined >= monthStart).length,
				recurring: byUser ? rows.filter((row) => row.stats?.recurring).length : null,
				guestOrders,
			},
		},
	};
}

export type CustomerAddress = {
	id: string;
	firstName: string;
	lastName: string;
	companyName: string;
	streetAddress1: string;
	streetAddress2: string;
	city: string;
	postalCode: string;
	countryArea: string;
	country: { code: string; name: string };
	phone: string | null;
	defaultShipping: boolean;
	defaultBilling: boolean;
};

export type CustomerOrder = {
	number: string;
	created: string;
	total: { amount: number; currency: string } | null;
	payment: ReturnType<typeof paymentBadge>;
	fulfilment: ReturnType<typeof fulfilmentBadge>;
};

export type CustomerProfile = {
	access: CustomerAccess;
	id: string;
	number: number;
	firstName: string;
	lastName: string;
	email: string;
	phone: string | null;
	phoneFromAddress: boolean;
	ownPhone: string | null;
	isActive: boolean;
	isConfirmed: boolean;
	dateJoined: string;
	addresses: CustomerAddress[];
	currency: string;
	stats: { orders: number; lastOrderAt: string | null; recurring: boolean; spent?: number } | null;
	/** Studio channel orders, newest first (only with order access). */
	orders: CustomerOrder[] | null;
	/** Orders of this account in other channels (never listed here). */
	otherChannelOrders: number | null;
	notes: CustomerNote[] | null;
};

function address(
	node: StudioCustomerAddressFragment,
	defaults: { shipping?: string; billing?: string },
): CustomerAddress {
	return {
		id: node.id,
		firstName: node.firstName,
		lastName: node.lastName,
		companyName: node.companyName,
		streetAddress1: node.streetAddress1,
		streetAddress2: node.streetAddress2,
		city: node.city,
		postalCode: node.postalCode,
		countryArea: node.countryArea,
		country: { code: node.country.code, name: node.country.country },
		phone: normalizePhone(node.phone) ?? (node.phone || null),
		defaultShipping: node.id === defaults.shipping,
		defaultBilling: node.id === defaults.billing,
	};
}

/** One customer account by its number (`null`: no such customer — staff accounts included). */
export async function readCustomerProfile(
	session: StaffSession,
	number: number,
): Promise<ServiceResult<CustomerProfile | null>> {
	if (!session.can("customers.view").allowed) return denied;
	const rights = access(session);
	const channel = await readStoreChannel(session);
	if (channel.status !== "ok") return channel;
	const id = idFromNumber("User", number);
	const detail = await session.saleor(CustomerDetailDocument, { variables: { id } });
	if (!detail.ok) return detail.error.kind === "forbidden" ? denied : unavailable(MESSAGES.saleor);
	const user = detail.data.user;
	if (!user || user.isStaff) return { status: "ok", data: null };

	let orders: CustomerOrder[] | null = null;
	let stats: CustomerProfile["stats"] = null;
	let otherChannelOrders: number | null = null;
	if (rights.orders) {
		type Node = NonNullable<
			NonNullable<NonNullable<Awaited<ReturnType<typeof fetchOrders>>>["edges"]>[number]
		>["node"];
		async function fetchOrders(after: string | null) {
			const result = await session.saleor(CustomerOrderHistoryDocument, {
				variables: { id, after, withMoney: rights.money },
			});
			return result.ok ? (result.data.user?.orders ?? null) : null;
		}
		const pages = await collectPages<Node>(async (after) => {
			const connection = await fetchOrders(after);
			if (!connection) return { error: "orders" };
			return {
				items: connection.edges.map(({ node }) => node),
				hasNextPage: connection.pageInfo.hasNextPage,
				endCursor: connection.pageInfo.endCursor ?? null,
			};
		}, 10);
		if (!pages.ok) return unavailable(pages.reason === "too_large" ? MESSAGES.tooLarge : MESSAGES.saleor);
		const mine = pages.items.filter((order) => order.channel.id === channel.data.id);
		otherChannelOrders = pages.items.length - mine.length;
		mine.sort((a, b) => (a.created < b.created ? 1 : -1));
		orders = mine.map((order) => {
			const input: StatusInput = {
				status: order.status,
				chargeStatus: order.chargeStatus,
				giftCard: order.isShippingRequired === false,
				money: rights.money
					? {
							held: order.totalCharged?.amount ?? 0,
							refunded: order.totalRefunded?.amount ?? 0,
							balance: order.totalBalance?.amount ?? 0,
						}
					: null,
				refundedInFull: refundedInFullFrom(order.preparationCharged, order.preparationRefunded),
			};
			return {
				number: order.number,
				created: order.created,
				total:
					rights.money && order.total
						? { amount: order.total.gross.amount, currency: order.total.gross.currency }
						: null,
				payment: paymentBadge(input),
				fulfilment: fulfilmentBadge(input),
			};
		});
		const computed = customerStats(
			mine.map((order) => ({
				created: order.created,
				status: order.status,
				held: rights.money ? (order.totalCharged?.amount ?? 0) : null,
			})),
		);
		stats = { orders: computed.orders, lastOrderAt: computed.lastOrderAt, recurring: computed.recurring };
		if (rights.money) stats.spent = computed.spent;
	}

	const defaults = { shipping: user.defaultShippingAddress?.id, billing: user.defaultBillingAddress?.id };
	const phone = contactPhone(user);
	return {
		status: "ok",
		data: {
			access: rights,
			id: user.id,
			number,
			firstName: user.firstName,
			lastName: user.lastName,
			email: user.email,
			phone: phone.phone,
			phoneFromAddress: phone.fromAddress,
			ownPhone: normalizePhone(user.contactPhone),
			isActive: user.isActive,
			isConfirmed: user.isConfirmed,
			dateJoined: user.dateJoined,
			addresses: (user.addresses ?? [])
				.map((entry) => address(entry, defaults))
				.sort(
					(a, b) =>
						Number(b.defaultShipping || b.defaultBilling) - Number(a.defaultShipping || a.defaultBilling),
				),
			currency: channel.data.currency,
			stats,
			orders,
			otherChannelOrders,
			notes: rights.notes ? parseNotes(user.notes) : null,
		},
	};
}
