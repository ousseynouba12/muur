/**
 * MURIDEEN « Livraison » — the typed delivery contract shared by the storefront (checkout,
 * shipping-filter webhook), and MURIDEEN Studio (write).
 *
 * Saleor stays the authority for every price and total. One fact lives in one place:
 * - **Saleor shipping methods** (one per delivery area, in a Studio-managed shipping zone of the
 *   channel): name, fee (channel listing price), delivery time (minimum / maximum days), active
 *   (listed in the channel or not), free-delivery threshold (a twin method at price 0 listed from
 *   the threshold, the paid one listed up to one unit below it — XOF has no decimals).
 * - **Channel public metadata** `murideen.delivery` (this module): which destinations each area
 *   covers, the display order, and the pickup texts (name, hours, instructions). Saleor has no
 *   city-level rule, so the shipping-filter webhook reads this map from the webhook payload and
 *   tells Saleor which methods to exclude for the checkout's address.
 * - **Pickup** is Saleor's native click & collect on the channel's warehouse: its address is the
 *   pickup address, Saleor sets it on the order, and pickup is free.
 * - **Delivery on request** (« Tarif sur devis »): the area's method is listed at 0 and stands for
 *   « fee to be confirmed », never for free delivery. The order is created unpaid (Saleor
 *   « unconfirmed », still editable); Studio sets the agreed fee through a hidden pricing twin
 *   (role `quote-price`, never offered at checkout) and Saleor recomputes the total.
 * - **International**: an area may serve whole foreign countries (its own Studio-managed Saleor
 *   zone, linked to the channel's existing warehouse). Domestic areas match destinations.
 *
 * - **Livraison offerte partout au Sénégal** (`freeDelivery`, Phase 8C): one national threshold on the
 *   original merchandise subtotal (src/lib/merchant-settings/free-delivery.ts). Each domestic area
 *   then has a free twin listed at 0 next to its fee (or its request method), both without Saleor
 *   price bounds: Saleor's bounds compare the subtotal after discounts, so the choice between the
 *   two is made here, by the shipping-filter webhook (Saleor refuses the excluded one), the
 *   storefront server and Studio, with the same calculation.
 *
 * Pure module (no I/O) — safe on the server and in the browser.
 */

import {
	freeDeliveryStatus,
	parseFreeDeliveryPolicy,
	qualifies,
	type EligibilityCart,
	type FreeDeliveryPolicy,
} from "./free-delivery";

export const DELIVERY_SETTINGS_KEY = "murideen.delivery";
export const DELIVERY_SETTINGS_VERSION = 1;

/** Public metadata on a Studio-managed Saleor shipping method / zone. */
export const DELIVERY_METHOD_KEYS = {
	/** The area id the method belongs to. */
	area: "murideen.delivery.area",
	/**
	 * `paid` (the area's fee), `free` (the free-delivery twin), `quote` (a delivery request, fee to
	 * be confirmed) or `quote-price` (the hidden twin Studio uses to set the agreed fee).
	 */
	role: "murideen.delivery.role",
	/** On the shipping zone: the channel slug Studio manages it for. */
	zoneChannel: "murideen.delivery.channel",
	/** On a zone created for one international area: that area's id. */
	zoneArea: "murideen.delivery.zone_area",
} as const;

export type DeliveryMethodRole = "paid" | "free" | "quote" | "quote-price";

/** Private metadata on the paid method: kept while the area is inactive (no channel listing). */
export const DELIVERY_PRIVATE_KEYS = {
	fee: "murideen.delivery.fee",
	freeFrom: "murideen.delivery.free_from",
} as const;

/** Order / checkout metadata written by the storefront just before the order is created. */
export const DELIVERY_SNAPSHOT_KEYS = {
	mode: "murideen_delivery_mode",
	area: "murideen_delivery_area",
	areaId: "murideen_delivery_area_id",
	delay: "murideen_delivery_delay",
	pickupName: "murideen_pickup_name",
	pickupHours: "murideen_pickup_hours",
	pickupInstructions: "murideen_pickup_instructions",
	/** `1`: the order is a delivery request whose fee is to be confirmed (e-mail wording only). */
	quote: "murideen_delivery_quote",
	/** `1`, written by Studio once the agreed fee is confirmed (e-mail wording only). */
	quoteConfirmed: "murideen_delivery_quote_confirmed",
	/** Formatted confirmed delivery fee, written by Studio with `quoteConfirmed`. */
	feeLabel: "murideen_delivery_fee_label",
	/**
	 * `national`: the order uses the national free delivery (« Livraison offerte partout au
	 * Sénégal »). Wording only: customer-writable, never proof of eligibility.
	 */
	offered: "murideen_delivery_offered",
} as const;

export const DELIVERY_LIMITS = {
	areas: 30,
	areaName: 60,
	destinations: 100,
	destination: 60,
	maxDays: 60,
	maxFee: 10_000_000,
	pickupName: 80,
	pickupHours: 300,
	pickupInstructions: 500,
	countries: 60,
} as const;

/** `fixed`: the area's fee (« Tarif fixe »). `quote`: fee confirmed per order (« Tarif sur devis »). */
export type DeliveryPricing = "fixed" | "quote";

export type DeliveryArea = {
	/** Stable id (survives renames). */
	id: string;
	/** Saleor shipping method (paid) id. */
	methodId: string;
	/** Saleor free-delivery twin method id, when the area has a threshold. */
	freeMethodId: string | null;
	destinations: string[];
	/** `fixed` when absent. */
	pricing?: DeliveryPricing;
	/** Quote areas: the hidden pricing twin (role `quote-price`, never listed except while pricing). */
	quoteMethodId?: string | null;
	/**
	 * International areas: the foreign countries served (ISO codes, whole countries). Empty or
	 * absent: a domestic area matched by `destinations`.
	 */
	countries?: string[];
	/**
	 * Domestic quote areas only: also accept a request for a locality no other offered area serves
	 * (« Accepter les autres destinations »). Off unless the merchant turns it on.
	 */
	acceptOthers?: boolean;
	/**
	 * Mirror of « listed in the channel », written by Studio, used only to leave inactive areas out
	 * of the checkout's destination list. What can be chosen is decided by Saleor's listing.
	 */
	offered?: boolean;
};

export type PickupSettings = {
	enabled: boolean;
	/** Saleor warehouse used as the pickup point (its address is the pickup address). */
	warehouseId: string | null;
	name: string;
	hours: string;
	instructions: string;
};

export type DeliverySettings = {
	rev: string | null;
	/** The channel's own country (domestic areas), written by Studio. */
	home?: string | null;
	/** The channel's currency, written by Studio (the storefront cannot read it without a token). */
	currency?: string | null;
	areas: DeliveryArea[];
	pickup: PickupSettings;
	/**
	 * The national free-delivery policy. `undefined`: never configured (the per-area thresholds of
	 * Phase 7B, enforced by Saleor's price bounds, still apply as they were).
	 */
	freeDelivery?: FreeDeliveryPolicy;
};

export const EMPTY_PICKUP: PickupSettings = {
	enabled: false,
	warehouseId: null,
	name: "",
	hours: "",
	instructions: "",
};

export const EMPTY_DELIVERY_SETTINGS: DeliverySettings = { rev: null, areas: [], pickup: EMPTY_PICKUP };

/* ------------------------------------------------------------------ destinations */

/**
 * Comparison form of a destination or an address city: case, accents, punctuation and spacing
 * ignored (Saleor stores Senegalese cities in capitals: « DAKAR – PLATEAU »).
 */
export function normalizeDestination(value: string): string {
	return value
		.normalize("NFD")
		.replace(/\p{M}/gu, "")
		.toLowerCase()
		.replace(/[’'`´\-–—_.,;:/\\()]+/g, " ")
		.replace(/\s+/g, " ")
		.trim();
}

/** Display form typed by the merchant: trimmed, inner spaces collapsed. */
export const cleanDestination = (value: string) => value.replace(/\s+/g, " ").trim();

/* ------------------------------------------------------------------------ parsing */

const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === "object" && value !== null && !Array.isArray(value);

const text = (value: unknown, max: number) => (typeof value === "string" ? value.slice(0, max) : "");

/**
 * Parse the stored map. `null` when the key holds something unreadable: callers that enforce
 * (webhook, checkout) must then refuse rather than allow.
 */
export function parseDeliverySettings(raw: string | null | undefined): DeliverySettings | null {
	if (raw === null || raw === undefined || raw === "") return EMPTY_DELIVERY_SETTINGS;
	let value: unknown;
	try {
		value = JSON.parse(raw);
	} catch {
		return null;
	}
	if (!isRecord(value) || value.v !== DELIVERY_SETTINGS_VERSION || !Array.isArray(value.areas)) return null;
	const areas: DeliveryArea[] = [];
	for (const entry of value.areas.slice(0, DELIVERY_LIMITS.areas)) {
		if (!isRecord(entry) || typeof entry.id !== "string" || typeof entry.methodId !== "string") return null;
		if (!Array.isArray(entry.destinations)) return null;
		const pricing: DeliveryPricing = entry.pricing === "quote" ? "quote" : "fixed";
		const countries = Array.isArray(entry.countries)
			? entry.countries
					.filter((c): c is string => typeof c === "string" && /^[A-Za-z]{2}$/.test(c))
					.map((c) => c.toUpperCase())
					.slice(0, DELIVERY_LIMITS.countries)
			: [];
		areas.push({
			id: entry.id,
			methodId: entry.methodId,
			freeMethodId: typeof entry.freeMethodId === "string" ? entry.freeMethodId : null,
			pricing,
			quoteMethodId:
				pricing === "quote" && typeof entry.quoteMethodId === "string" ? entry.quoteMethodId : null,
			countries,
			acceptOthers: pricing === "quote" && countries.length === 0 && entry.acceptOthers === true,
			offered: entry.offered !== false,
			destinations: entry.destinations
				.filter((d): d is string => typeof d === "string")
				.map(cleanDestination)
				.filter(Boolean)
				.slice(0, DELIVERY_LIMITS.destinations),
		});
	}
	const pickup = isRecord(value.pickup) ? value.pickup : {};
	return {
		rev: typeof value.rev === "string" ? value.rev : null,
		home: typeof value.home === "string" && /^[A-Z]{2}$/.test(value.home) ? value.home : null,
		currency: typeof value.currency === "string" && /^[A-Z]{3}$/.test(value.currency) ? value.currency : null,
		areas,
		freeDelivery: parseFreeDeliveryPolicy(value.freeDelivery),
		pickup: {
			enabled: pickup.enabled === true && typeof pickup.warehouseId === "string",
			warehouseId: typeof pickup.warehouseId === "string" ? pickup.warehouseId : null,
			name: text(pickup.name, DELIVERY_LIMITS.pickupName),
			hours: text(pickup.hours, DELIVERY_LIMITS.pickupHours),
			instructions: text(pickup.instructions, DELIVERY_LIMITS.pickupInstructions),
		},
	};
}

export function serializeDeliverySettings(settings: DeliverySettings): string {
	return JSON.stringify({
		v: DELIVERY_SETTINGS_VERSION,
		rev: settings.rev,
		home: settings.home ?? null,
		...(settings.currency ? { currency: settings.currency } : {}),
		areas: settings.areas,
		pickup: settings.pickup,
		...(settings.freeDelivery ? { freeDelivery: settings.freeDelivery } : {}),
	});
}

/* ---------------------------------------------------------------------- matching */

/**
 * Numeric primary key of a Saleor shipping method id. The same method is
 * `ShippingMethodType:22` in the shipping API and `ShippingMethod:22` in checkout and webhook
 * payloads; both encode the same key.
 */
export function shippingMethodKey(id: string | null | undefined): string | null {
	if (!id) return null;
	let decoded = id;
	try {
		decoded = atob(id);
	} catch {
		return null;
	}
	const match = /^ShippingMethod(?:Type)?:(\d+)$/.exec(decoded);
	return match?.[1] ?? null;
}

/** The area and role of a Saleor shipping method (any id form), or null for a foreign method. */
export function methodInfo(
	settings: DeliverySettings,
	methodId: string | null | undefined,
): { area: DeliveryArea; role: DeliveryMethodRole } | null {
	const key = shippingMethodKey(methodId);
	if (key === null) return null;
	for (const area of settings.areas) {
		if (shippingMethodKey(area.methodId) === key)
			return { area, role: area.pricing === "quote" ? "quote" : "paid" };
		if (shippingMethodKey(area.freeMethodId) === key) return { area, role: "free" };
		if (shippingMethodKey(area.quoteMethodId) === key) return { area, role: "quote-price" };
	}
	return null;
}

/** The area a method offered at checkout belongs to (paid, free twin or request method). */
export function areaOfMethod(settings: DeliverySettings, methodId: string): DeliveryArea | null {
	const info = methodInfo(settings, methodId);
	return info && info.role !== "quote-price" ? info.area : null;
}

export const isQuoteArea = (area: DeliveryArea) => area.pricing === "quote";
export const isInternationalArea = (area: DeliveryArea) => (area.countries?.length ?? 0) > 0;

export function areaCoversCity(area: DeliveryArea, city: string | null | undefined): boolean {
	const wanted = normalizeDestination(city ?? "");
	return (
		wanted !== "" && area.destinations.some((destination) => normalizeDestination(destination) === wanted)
	);
}

/** A delivery address as the rules need it. A bare string is a city (older callers). */
export type DeliveryAddress = { city?: string | null; country?: string | null };

const toAddress = (address: DeliveryAddress | string | null | undefined): DeliveryAddress =>
	typeof address === "string" ? { city: address } : (address ?? {});

/** Some other offered domestic area lists this locality (« autres destinations » never overrides it). */
function servedElsewhere(settings: DeliverySettings, self: DeliveryArea, city: string | null | undefined) {
	return settings.areas.some(
		(area) =>
			area.id !== self.id &&
			area.offered !== false &&
			!isInternationalArea(area) &&
			areaCoversCity(area, city),
	);
}

/** Does this area serve the address? */
export function areaServes(
	settings: DeliverySettings,
	area: DeliveryArea,
	address: DeliveryAddress | string | null | undefined,
): boolean {
	const { city, country } = toAddress(address);
	const code = country ? country.toUpperCase() : null;
	if (isInternationalArea(area)) return code !== null && (area.countries ?? []).includes(code);
	// Domestic: the channel's country only (Saleor's zone already says so; repeated here).
	if (code && settings.home && code !== settings.home) return false;
	if (areaCoversCity(area, city)) return true;
	return (
		isQuoteArea(area) &&
		area.acceptOthers === true &&
		normalizeDestination(city ?? "") !== "" &&
		!servedElsewhere(settings, area, city)
	);
}

/** Destinations of the offered areas, in area order (the checkout's « Quartier / localité » list). */
export function allDestinations(settings: DeliverySettings): string[] {
	const seen = new Set<string>();
	const list: string[] = [];
	for (const area of settings.areas.filter((entry) => entry.offered !== false && !isInternationalArea(entry)))
		for (const destination of area.destinations) {
			const key = normalizeDestination(destination);
			if (!seen.has(key)) {
				seen.add(key);
				list.push(destination);
			}
		}
	return list;
}

/** The merchant's spelling of an address city, when it is one of the destinations. */
export function canonicalDestination(
	destinations: readonly string[],
	city: string | null | undefined,
): string | null {
	const wanted = normalizeDestination(city ?? "");
	if (!wanted) return null;
	return destinations.find((destination) => normalizeDestination(destination) === wanted) ?? null;
}

/** The merchant manages delivery areas for this channel: only those methods may be used. */
export const managesAreas = (settings: DeliverySettings) => settings.areas.length > 0;

export type ShippingDecision =
	| { allowed: true }
	| { allowed: false; reason: "destination" | "unmanaged" | "config" | "free-applies" | "not-eligible" };

/** The national policy is configured: free twins and fees are decided by eligibility, not by Saleor bounds. */
export const nationalPolicyConfigured = (settings: DeliverySettings) => settings.freeDelivery !== undefined;

/** Is the address in the shop's own country (or unknown)? */
const isDomesticAddress = (settings: DeliverySettings, address: DeliveryAddress) => {
	const code = address.country ? address.country.toUpperCase() : null;
	return code === null || !settings.home || code === settings.home;
};

/**
 * May this Saleor shipping method be chosen at checkout for this address?
 * - Area methods (fee, free twin, delivery request): only when the area serves the address.
 * - The hidden pricing twin of a quote area: never (only Studio assigns it, on an order).
 * - Other methods of a channel that has delivery areas (Dashboard or leftover): never.
 * - Channels without delivery areas: unchanged (everything Saleor offers).
 * - Unreadable map: never (fail closed).
 *
 * National free delivery (`cart` given and the policy configured), for a domestic area serving the
 * address:
 * - the free twin only when the cart qualifies, and for a quote area only for a listed locality
 *   (an unlisted one stays a request: the merchant confirms the delivery is possible);
 * - the fee (or the listed locality's request) only when the cart does not qualify;
 * - unknown cart lines: never free.
 * Without `cart` (Studio's coverage check) only the area coverage is decided here.
 *
 * `offered` (the methods Saleor offers this checkout, any id form): the fee gives way only when the
 * free twin is among them — a twin missing or withdrawn outside Studio never leaves the customer
 * without a delivery.
 */
export function decideShippingMethod(
	settings: DeliverySettings | null,
	methodId: string,
	address: DeliveryAddress | string | null | undefined,
	cart?: EligibilityCart,
	offered?: readonly string[],
): ShippingDecision {
	if (settings === null) return { allowed: false, reason: "config" };
	if (!managesAreas(settings)) return { allowed: true };
	const info = methodInfo(settings, methodId);
	if (!info || info.role === "quote-price") return { allowed: false, reason: "unmanaged" };
	const where = toAddress(address);
	if (!areaServes(settings, info.area, where)) return { allowed: false, reason: "destination" };
	if (cart === undefined || !nationalPolicyConfigured(settings)) return { allowed: true };
	const { area, role } = info;
	const national = !isInternationalArea(area) && isDomesticAddress(settings, where);
	const freeFits = national && (!isQuoteArea(area) || areaCoversCity(area, where.city));
	const reached = freeFits && qualifies(freeDeliveryStatus(settings.freeDelivery, cart));
	if (role === "free") return reached ? { allowed: true } : { allowed: false, reason: "not-eligible" };
	// The fee or the request gives way to the free twin only when that twin exists (and is offered).
	const twin = shippingMethodKey(area.freeMethodId);
	const twinOffered = twin !== null && (!offered || offered.some((id) => shippingMethodKey(id) === twin));
	if (reached && twinOffered) return { allowed: false, reason: "free-applies" };
	return { allowed: true };
}

const EXCLUSION_REASON: Record<Exclude<ShippingDecision, { allowed: true }>["reason"], string> = {
	destination: "Cette zone de livraison ne dessert pas l'adresse indiquée.",
	unmanaged: "Mode de livraison non proposé par la boutique.",
	config: "Livraison momentanément indisponible.",
	"free-applies": "La livraison est offerte pour cette commande.",
	"not-eligible": "Livraison offerte non applicable à cette commande.",
};

/** Saleor CHECKOUT_FILTER_SHIPPING_METHODS response body. */
export function excludedShippingMethods(
	settings: DeliverySettings | null,
	methodIds: readonly string[],
	address: DeliveryAddress | string | null | undefined,
	cart?: EligibilityCart,
): { excluded_methods: { id: string; reason: string }[] } {
	const excluded: { id: string; reason: string }[] = [];
	for (const id of methodIds) {
		const decision = decideShippingMethod(settings, id, address, cart, methodIds);
		if (!decision.allowed) excluded.push({ id, reason: EXCLUSION_REASON[decision.reason] });
	}
	return { excluded_methods: excluded };
}

/** A Saleor method listing as the consistency check needs it (any id form). */
export type ListedMethod = {
	id: string;
	price: number;
	minimum: number | null;
	maximum: number | null;
};

/**
 * Is the national free delivery really offered everywhere in the country? Every offered domestic
 * area whose fee (or request) Saleor lists must also have its free twin listed at 0, and neither may
 * carry a Saleor price bound (they would compare the subtotal after discounts). When not, the
 * storefront promises nothing (no progress, no « dès X F CFA ») until Studio repairs the setup.
 */
export function nationalOfferConsistent(
	settings: DeliverySettings,
	listed: readonly ListedMethod[],
): boolean {
	const byKey = new Map(listed.map((method) => [shippingMethodKey(method.id), method]));
	const unbounded = (method: ListedMethod) => (method.minimum ?? 0) === 0 && method.maximum === null;
	for (const area of settings.areas) {
		if (isInternationalArea(area) || area.offered === false) continue;
		const paid = byKey.get(shippingMethodKey(area.methodId));
		if (!paid) continue;
		const free = byKey.get(shippingMethodKey(area.freeMethodId));
		if (!free || free.price !== 0 || !unbounded(free) || !unbounded(paid)) return false;
	}
	return true;
}

/** Numeric keys of the methods that stand for « fee to be confirmed » (display only). */
export function quoteMethodKeys(settings: DeliverySettings): string[] {
	return settings.areas
		.filter(isQuoteArea)
		.map((area) => shippingMethodKey(area.methodId))
		.filter((key): key is string => key !== null);
}

/** Is this checkout / order method a delivery request (fee to be confirmed)? */
export function isQuoteMethod(settings: DeliverySettings | null, methodId: string | null | undefined) {
	return settings ? methodInfo(settings, methodId)?.role === "quote" : false;
}

/** What the checkout UI shows: the destination list and the pickup texts (never prices). */
export type CheckoutDeliveryView = {
	/** The shop's own country (domestic areas), or null. */
	home: string | null;
	destinations: string[];
	/** An offered domestic quote area accepts unlisted localities (delivery request). */
	acceptsOthers: boolean;
	/** Numeric keys of the request methods (« Frais de livraison à confirmer »). */
	quoteMethods: string[];
	/** National free-delivery threshold when the policy is on (display: unlisted-locality requests). */
	freeDeliveryThreshold: number | null;
	pickup: { enabled: boolean; name: string; hours: string; instructions: string };
};

export const NO_DELIVERY_VIEW: CheckoutDeliveryView = {
	home: null,
	destinations: [],
	acceptsOthers: false,
	quoteMethods: [],
	freeDeliveryThreshold: null,
	pickup: { enabled: false, name: "", hours: "", instructions: "" },
};

/* ------------------------------------------------------------------------- delays */

export type DeliveryDelay = { min: number | null; max: number | null };

/** French wording of a Saleor delivery time (days). Empty when not set. */
export function formatDeliveryDelayFr({ min, max }: DeliveryDelay): string {
	if (min === null && max === null) return "";
	const low = min ?? max ?? 0;
	const high = max ?? min ?? 0;
	if (high === 0) return "Le jour même";
	if (low === 0 && high === 1) return "Le jour même ou le lendemain";
	if (low === 1 && high === 1) return "Le lendemain";
	if (low === high) return `En ${low} jours`;
	return `${low} à ${high} jours`;
}

/* ------------------------------------------------------------------------- money */

/**
 * Free delivery from `freeFrom` (merchandise subtotal after discounts, excluding delivery):
 * the paid method is listed up to `freeFrom - 1`, the free twin from `freeFrom`. Saleor compares
 * both bounds inclusively; amounts in XOF are whole numbers, so exactly one applies.
 */
export function thresholdBounds(
	freeFrom: number,
	currency: string,
): { paidMaximum: number; freeMinimum: number } {
	// Smallest unit of the currency (1 for XOF, 0.01 for EUR): no amount is both or neither.
	const digits = new Intl.NumberFormat("fr-FR", { style: "currency", currency }).resolvedOptions()
		.maximumFractionDigits;
	const unit = 10 ** -(digits ?? 0);
	return { paidMaximum: Number((freeFrom - unit).toFixed(digits ?? 0)), freeMinimum: freeFrom };
}

/* -------------------------------------------------------------------- validation */

export type AreaInput = {
	name: string;
	destinations: string[];
	pricing: DeliveryPricing;
	/** Foreign countries (international area); empty for a domestic area. */
	countries: string[];
	/** The merchant chose « international »: at least one country is then required. */
	international?: boolean;
	acceptOthers: boolean;
	/** Ignored (0) for a quote area. */
	fee: number;
	freeFrom: number | null;
	minDays: number | null;
	maxDays: number | null;
};

export type AreaErrors = Partial<
	Record<"name" | "destinations" | "fee" | "freeFrom" | "days" | "countries" | "acceptOthers", string>
>;

/** Another area, as the uniqueness rules see it. */
export type OtherArea = {
	name: string;
	destinations: string[];
	countries?: string[];
	acceptOthers?: boolean;
};

export function countryNameFr(code: string): string {
	try {
		return new Intl.DisplayNames(["fr"], { type: "region" }).of(code) ?? code;
	} catch {
		return code;
	}
}

const isWhole = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value);

/**
 * Check one area. `others` are the other areas' destinations (by area name), so one destination
 * never belongs to two areas — the customer could otherwise pick the cheaper one.
 */
export function checkArea(
	input: AreaInput,
	others: OtherArea[],
	options: { home?: string | null } = {},
): { ok: true; value: AreaInput } | { ok: false; errors: AreaErrors } {
	const errors: AreaErrors = {};
	const pricing: DeliveryPricing = input.pricing === "quote" ? "quote" : "fixed";
	const quote = pricing === "quote";
	const home = options.home ? options.home.toUpperCase() : null;

	const countries: string[] = [];
	for (const raw of input.countries ?? []) {
		const code = String(raw).trim().toUpperCase();
		if (!code) continue;
		if (!/^[A-Z]{2}$/.test(code)) {
			errors.countries = `« ${code.slice(0, 10)} » n'est pas un code pays.`;
			break;
		}
		if (code === home) {
			errors.countries = `${countryNameFr(code)} est le pays de la boutique : utilisez une zone nationale (quartiers, villes).`;
			break;
		}
		if (countries.includes(code)) continue;
		const owner = others.find((other) => (other.countries ?? []).includes(code));
		if (owner) {
			errors.countries = `${countryNameFr(code)} est déjà desservi par la zone « ${owner.name} ».`;
			break;
		}
		countries.push(code);
	}
	if (!errors.countries && countries.length > DELIVERY_LIMITS.countries)
		errors.countries = `${DELIVERY_LIMITS.countries} pays au maximum par zone.`;
	if (!errors.countries && input.international === true && countries.length === 0)
		errors.countries = "Choisissez au moins un pays.";
	const international = countries.length > 0 || input.international === true;
	const acceptOthers = quote && !international && input.acceptOthers === true;
	if (input.acceptOthers === true && !acceptOthers)
		errors.acceptOthers = "Réservé aux zones nationales sur devis.";
	else if (acceptOthers && others.some((other) => other.acceptOthers))
		errors.acceptOthers = "Une autre zone accepte déjà les autres destinations.";
	const name = cleanDestination(input.name ?? "");
	if (!name) errors.name = "Donnez un nom à la zone.";
	else if (name.length > DELIVERY_LIMITS.areaName)
		errors.name = `${DELIVERY_LIMITS.areaName} caractères au maximum.`;
	else if (others.some((other) => normalizeDestination(other.name) === normalizeDestination(name)))
		errors.name = "Une autre zone porte déjà ce nom.";

	const destinations: string[] = [];
	const seen = new Set<string>();
	for (const raw of input.destinations ?? []) {
		const destination = cleanDestination(String(raw));
		if (!destination) continue;
		if (destination.length > DELIVERY_LIMITS.destination) {
			errors.destinations = `« ${destination.slice(0, 20)}… » : ${DELIVERY_LIMITS.destination} caractères au maximum.`;
			break;
		}
		const key = normalizeDestination(destination);
		if (!key) continue;
		if (seen.has(key)) continue;
		const owner = others.find((other) => other.destinations.some((d) => normalizeDestination(d) === key));
		if (owner) {
			errors.destinations = `« ${destination} » est déjà desservie par la zone « ${owner.name} ».`;
			break;
		}
		seen.add(key);
		destinations.push(destination);
	}
	if (international) destinations.length = 0;
	if (!errors.destinations) {
		if (destinations.length === 0 && !international && !acceptOthers)
			errors.destinations = "Ajoutez au moins une destination (quartier, ville…).";
		else if (destinations.length > DELIVERY_LIMITS.destinations)
			errors.destinations = `${DELIVERY_LIMITS.destinations} destinations au maximum par zone.`;
	}

	const fee = quote ? 0 : input.fee;
	if (!quote && (!isWhole(input.fee) || input.fee < 0 || input.fee > DELIVERY_LIMITS.maxFee))
		errors.fee = "Indiquez un montant entier en francs CFA (0 pour une livraison gratuite).";

	let freeFrom: number | null = null;
	if (!quote && input.freeFrom !== null && input.freeFrom !== undefined) {
		if (!isWhole(input.freeFrom) || input.freeFrom < 1 || input.freeFrom > DELIVERY_LIMITS.maxFee)
			errors.freeFrom = "Indiquez un montant entier en francs CFA.";
		else if (isWhole(input.fee) && input.fee === 0)
			errors.freeFrom = "La livraison est déjà gratuite dans cette zone : laissez ce champ vide.";
		else freeFrom = input.freeFrom;
	}

	const days = (value: number | null) =>
		value === null || value === undefined
			? null
			: isWhole(value) && value >= 0 && value <= DELIVERY_LIMITS.maxDays
				? value
				: NaN;
	const minDays = days(input.minDays);
	const maxDays = days(input.maxDays);
	if (Number.isNaN(minDays) || Number.isNaN(maxDays))
		errors.days = `Indiquez un nombre de jours entre 0 et ${DELIVERY_LIMITS.maxDays}.`;
	else if ((minDays === null) !== (maxDays === null) || (!quote && minDays === null))
		errors.days = quote
			? "Indiquez les deux délais, ou laissez-les vides (délai communiqué avec les frais)."
			: "Indiquez le délai de livraison estimé.";
	else if (minDays !== null && maxDays !== null && minDays > maxDays)
		errors.days = "Le délai minimum dépasse le délai maximum.";

	if (Object.keys(errors).length > 0) return { ok: false, errors };
	return {
		ok: true,
		value: { name, destinations, pricing, countries, acceptOthers, fee, freeFrom, minDays, maxDays },
	};
}

export type PickupInput = {
	enabled: boolean;
	name: string;
	hours: string;
	instructions: string;
	streetAddress1: string;
	streetAddress2: string;
	city: string;
	phone: string;
};

export type PickupErrors = Partial<Record<keyof PickupInput, string>>;

export function checkPickup(
	input: PickupInput,
): { ok: true; value: PickupInput } | { ok: false; errors: PickupErrors } {
	const errors: PickupErrors = {};
	const value: PickupInput = {
		enabled: input.enabled === true,
		name: cleanDestination(input.name ?? ""),
		hours: (input.hours ?? "").trim(),
		instructions: (input.instructions ?? "").trim(),
		streetAddress1: cleanDestination(input.streetAddress1 ?? ""),
		streetAddress2: cleanDestination(input.streetAddress2 ?? ""),
		city: cleanDestination(input.city ?? ""),
		phone: (input.phone ?? "").trim(),
	};
	if (value.name.length > DELIVERY_LIMITS.pickupName)
		errors.name = `${DELIVERY_LIMITS.pickupName} caractères au maximum.`;
	if (value.hours.length > DELIVERY_LIMITS.pickupHours)
		errors.hours = `${DELIVERY_LIMITS.pickupHours} caractères au maximum.`;
	if (value.instructions.length > DELIVERY_LIMITS.pickupInstructions)
		errors.instructions = `${DELIVERY_LIMITS.pickupInstructions} caractères au maximum.`;
	if (value.enabled) {
		if (!value.name) errors.name = "Donnez un nom au point de retrait.";
		if (!value.streetAddress1) errors.streetAddress1 = "Indiquez l'adresse du point de retrait.";
		if (!value.city) errors.city = "Indiquez la ville.";
		if (!value.hours) errors.hours = "Indiquez les horaires d'ouverture.";
	}
	if (value.streetAddress1.length > 200) errors.streetAddress1 = "200 caractères au maximum.";
	if (value.streetAddress2.length > 200) errors.streetAddress2 = "200 caractères au maximum.";
	if (value.city.length > 100) errors.city = "100 caractères au maximum.";
	return Object.keys(errors).length > 0 ? { ok: false, errors } : { ok: true, value };
}
