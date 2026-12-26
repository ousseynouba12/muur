import "server-only";

import {
	DeliveryChannelDocument,
	DeliveryStateDocument,
	type DeliveryAddressFragment,
	type DeliveryMethodFragment,
	type WarehouseClickAndCollectOptionEnum,
} from "@studio/gql/graphql";
import type { StaffSession } from "@studio/lib/auth/session";
import { getStudioEnv } from "@studio/lib/env";
import { MESSAGES, unavailable, type ServiceResult } from "@studio/lib/services/result";
import {
	DELIVERY_METHOD_KEYS,
	DELIVERY_PRIVATE_KEYS,
	parseDeliverySettings,
	shippingMethodKey,
	type DeliveryPricing,
	type DeliverySettings,
} from "@/lib/merchant-settings/delivery";
import { DELIVERY_PRICING_LEASE_KEY, parseLease, type PricingLease } from "./quote";
import {
	parseFreeDeliveryHistory,
	type FreeDeliveryHistoryEntry,
} from "@/lib/merchant-settings/free-delivery";

/** One delivery area as the merchant sees it (Saleor fields + the channel's destination map). */
export type AreaView = {
	id: string;
	name: string;
	methodId: string;
	freeMethodId: string | null;
	destinations: string[];
	pricing: DeliveryPricing;
	/** Quote areas: the hidden pricing twin, whether it is listed right now, and its lease. */
	quoteMethodId: string | null;
	quoteListed: boolean;
	quoteLease: PricingLease | null;
	/** International areas: the foreign countries served, and their own Saleor zone. */
	countries: string[];
	zoneId: string | null;
	acceptOthers: boolean;
	/** Delivery fee in the channel currency (whole units). */
	fee: number | null;
	/** Free delivery from this merchandise subtotal, or null (Phase 7B per-area threshold). */
	freeFrom: number | null;
	/** The free twin still exists in Saleor (it can be deleted outside Studio). */
	freeExists: boolean;
	/** The free twin's channel listing (national free delivery: price 0, no bounds), or null. */
	freeListing: { price: number; minimum: number | null; maximum: number | null } | null;
	/** The fee's listing bounds (national free delivery: none). */
	paidBounds: { minimum: number | null; maximum: number | null } | null;
	minDays: number | null;
	maxDays: number | null;
	/** Listed in the channel (offered at checkout). */
	active: boolean;
	/** Something Studio cannot repair silently (method deleted or edited outside Studio). */
	problem: string | null;
};

export type ForeignMethodView = { id: string; name: string; zone: string; fee: number | null };

export type WarehouseView = {
	id: string;
	name: string;
	isPrivate: boolean;
	clickAndCollect: WarehouseClickAndCollectOptionEnum;
	address: DeliveryAddressFragment | null;
};

export type DeliveryState = {
	channel: { id: string; slug: string; name: string; currency: string; country: string };
	/** Raw `murideen.delivery` value (stale-form check) and its parsed form (`null` = unreadable). */
	raw: string | null;
	settings: DeliverySettings | null;
	/** National free-delivery history (`null` = unreadable). */
	freeHistory: FreeDeliveryHistoryEntry[] | null;
	zoneId: string | null;
	areas: AreaView[];
	/** Methods of the channel's other shipping zones (Dashboard, older tests): not offered once areas exist. */
	foreign: ForeignMethodView[];
	warehouses: WarehouseView[];
};

const meta = (items: { key: string; value: string }[] | null | undefined, key: string) =>
	items?.find((item) => item.key === key)?.value ?? null;

const whole = (value: string | null): number | null => {
	if (value === null || value === "") return null;
	const number = Number(value);
	return Number.isInteger(number) ? number : null;
};

function listing(method: DeliveryMethodFragment | undefined, channelId: string) {
	return method?.channelListings?.find((entry) => entry.channel.id === channelId) ?? null;
}

export function deliveryRevision(raw: string | null): string {
	return raw === null ? "none" : String(parseDeliverySettings(raw)?.rev ?? "invalid");
}

export async function readDeliveryState(session: StaffSession): Promise<ServiceResult<DeliveryState>> {
	if (!session.can("livraison.view").allowed) return { status: "forbidden" };
	const slug = getStudioEnv().channel;
	// The zone filter needs the channel id: read it first, then everything at once.
	const first = await session.saleor(DeliveryChannelDocument, { variables: { slug } });
	if (!first.ok)
		return first.error.kind === "forbidden" ? { status: "forbidden" } : unavailable(MESSAGES.saleor);
	const channelId = first.data.channel?.id;
	if (!channelId) return unavailable(MESSAGES.noChannel);
	const result = await session.saleor(DeliveryStateDocument, { variables: { slug, channelId } });
	if (!result.ok)
		return result.error.kind === "forbidden" ? { status: "forbidden" } : unavailable(MESSAGES.saleor);
	const channel = result.data.channel;
	if (!channel) return unavailable(MESSAGES.noChannel);

	const raw = channel.settings ?? null;
	const settings = parseDeliverySettings(raw);
	const zones = result.data.shippingZones?.edges.map((edge) => edge.node) ?? [];
	const studioZones = zones.filter(
		(zone) => meta(zone.metadata, DELIVERY_METHOD_KEYS.zoneChannel) === channel.slug,
	);
	// The domestic zone (the channel's country) and one zone per international area.
	const managed = studioZones.find((zone) => !meta(zone.metadata, DELIVERY_METHOD_KEYS.zoneArea)) ?? null;
	const areaZone = (areaId: string) =>
		studioZones.find((zone) => meta(zone.metadata, DELIVERY_METHOD_KEYS.zoneArea) === areaId) ?? null;
	const methods = new Map<string, DeliveryMethodFragment>();
	for (const zone of zones)
		for (const method of zone.shippingMethods ?? [])
			methods.set(shippingMethodKey(method.id) ?? method.id, method);
	const find = (id: string | null) => (id ? methods.get(shippingMethodKey(id) ?? id) : undefined);

	const areas: AreaView[] = (settings?.areas ?? []).map((area) => {
		const paid = find(area.methodId);
		const free = find(area.freeMethodId);
		const twin = find(area.quoteMethodId ?? null);
		const pricing: DeliveryPricing = area.pricing === "quote" ? "quote" : "fixed";
		const international = (area.countries?.length ?? 0) > 0;
		const zone = international ? areaZone(area.id) : null;
		const paidListing = listing(paid, channel.id);
		const freeListing = listing(free, channel.id);
		const storedFee = whole(meta(paid?.privateMetadata, DELIVERY_PRIVATE_KEYS.fee));
		const storedFreeFrom = whole(meta(paid?.privateMetadata, DELIVERY_PRIVATE_KEYS.freeFrom));
		const active = Boolean(paidListing);
		let problem: string | null = null;
		if (!paid) problem = "Le mode de livraison de cette zone a été supprimé en dehors de Studio.";
		else if (area.freeMethodId && !free)
			problem = "La livraison offerte de cette zone a été supprimée en dehors de Studio.";
		else if (active && area.freeMethodId && !freeListing)
			problem = "La livraison offerte de cette zone n'est plus proposée (modifiée en dehors de Studio).";
		else if (pricing === "quote" && area.quoteMethodId && !twin)
			problem = "Le mode de tarification de cette zone a été supprimé en dehors de Studio.";
		else if (international && !zone)
			problem = "La liste des pays de cette zone a été supprimée en dehors de Studio.";
		return {
			id: area.id,
			name: paid?.name ?? "Zone sans mode de livraison",
			methodId: area.methodId,
			freeMethodId: area.freeMethodId,
			destinations: area.destinations,
			pricing,
			quoteMethodId: area.quoteMethodId ?? null,
			quoteListed: Boolean(listing(twin, channel.id)),
			quoteLease: parseLease(meta(twin?.privateMetadata, DELIVERY_PRICING_LEASE_KEY)),
			countries: area.countries ?? [],
			zoneId: zone?.id ?? null,
			acceptOthers: area.acceptOthers === true,
			fee: paidListing ? Math.round(paidListing.price?.amount ?? 0) : storedFee,
			freeFrom: freeListing?.minimumOrderPrice
				? Math.round(freeListing.minimumOrderPrice.amount)
				: storedFreeFrom,
			freeExists: Boolean(free),
			freeListing: freeListing
				? {
						price: freeListing.price?.amount ?? 0,
						minimum: freeListing.minimumOrderPrice?.amount ?? null,
						maximum: freeListing.maximumOrderPrice?.amount ?? null,
					}
				: null,
			paidBounds: paidListing
				? {
						minimum: paidListing.minimumOrderPrice?.amount ?? null,
						maximum: paidListing.maximumOrderPrice?.amount ?? null,
					}
				: null,
			minDays: paid?.minimumDeliveryDays ?? null,
			maxDays: paid?.maximumDeliveryDays ?? null,
			active,
			problem,
		};
	});

	const known = new Set(
		(settings?.areas ?? []).flatMap((area) => [
			shippingMethodKey(area.methodId),
			shippingMethodKey(area.freeMethodId),
			shippingMethodKey(area.quoteMethodId ?? null),
		]),
	);
	const foreign: ForeignMethodView[] = [];
	for (const zone of zones)
		for (const method of zone.shippingMethods ?? []) {
			const entry = listing(method, channel.id);
			if (!entry || known.has(shippingMethodKey(method.id))) continue;
			foreign.push({
				id: method.id,
				name: method.name,
				zone: zone.name,
				fee: Math.round(entry.price?.amount ?? 0),
			});
		}

	return {
		status: "ok",
		data: {
			channel: {
				id: channel.id,
				slug: channel.slug,
				name: channel.name,
				currency: channel.currencyCode,
				country: channel.defaultCountry.code,
			},
			raw,
			settings,
			freeHistory: parseFreeDeliveryHistory(channel.freeHistory ?? null),
			zoneId: managed?.id ?? null,
			areas,
			foreign,
			warehouses: (channel.warehouses ?? []).map((warehouse) => ({
				id: warehouse.id,
				name: warehouse.name,
				isPrivate: warehouse.isPrivate,
				clickAndCollect: warehouse.clickAndCollectOption,
				address: warehouse.address ?? null,
			})),
		},
	};
}

export function areaById(state: DeliveryState, id: string): AreaView | null {
	return state.areas.find((area) => area.id === id) ?? null;
}
