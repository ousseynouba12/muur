import "server-only";

import {
	DeliveryListingUpdateDocument,
	DeliveryMetadataDocument,
	DeliveryMethodCreateDocument,
	DeliveryMethodDeleteDocument,
	DeliveryMethodUpdateDocument,
	DeliveryOpenRequestsDocument,
	DeliverySettingsWriteDocument,
	DeliveryWarehouseUpdateDocument,
	DeliveryZoneCreateDocument,
	DeliveryZoneDeleteDocument,
	DeliveryZoneUpdateDocument,
} from "@studio/gql/graphql";
import { audit } from "@studio/lib/audit";
import type { StaffSession } from "@studio/lib/auth/session";
import { withLock } from "@studio/lib/orders/lock";
import {
	DELIVERY_LIMITS,
	DELIVERY_METHOD_KEYS,
	DELIVERY_PRIVATE_KEYS,
	DELIVERY_SETTINGS_KEY,
	checkArea,
	checkPickup,
	serializeDeliverySettings,
	shippingMethodKey,
	thresholdBounds,
	type DeliveryMethodRole,
	type AreaErrors,
	type AreaInput,
	type DeliveryArea,
	type DeliverySettings,
	type PickupErrors,
	type PickupInput,
} from "@/lib/merchant-settings/delivery";
import { newRevision } from "@/lib/merchant-settings/storefront";
import {
	FREE_DELIVERY_HISTORY_KEY,
	appendFreeDeliveryHistory,
	formatFcfa,
	type FreeDeliveryPolicy,
} from "@/lib/merchant-settings/free-delivery";
import { isDomesticArea, nationalIssues } from "./national";
import { areaById, deliveryRevision, readDeliveryState, type AreaView, type DeliveryState } from "./service";
import { DELIVERY_PRICING_LEASE_KEY, parseLease, parseQuoteRecord } from "./quote";
import { planListingRecovery } from "./recovery";

export type DeliveryResult =
	| { ok: true; message: string; areaId?: string; rev: string }
	| { ok: false; message: string; fieldErrors?: AreaErrors | PickupErrors; stale?: boolean };

const DENIED: DeliveryResult = {
	ok: false,
	message: "Votre compte n'a pas l'autorisation de modifier la livraison.",
};
const SALEOR_DOWN: DeliveryResult = {
	ok: false,
	message: "Le service est momentanément indisponible. Rien n'a été enregistré : réessayez dans un instant.",
};
const STALE: DeliveryResult = {
	ok: false,
	stale: true,
	message:
		"La livraison a été modifiée entre-temps (autre onglet ou autre personne). Rechargez la page pour repartir de la version enregistrée.",
};
const UNREADABLE: DeliveryResult = {
	ok: false,
	message:
		"Les réglages de livraison enregistrés sont illisibles. Rien n'a été modifié : contactez la personne qui gère la boutique.",
};
const PARTIAL =
	"Une partie seulement a été enregistrée. Rechargez la page : Studio indique ce qui reste à corriger.";

function rejected(session: StaffSession, action: string, reason: string) {
	audit("livraison.action.rejected", { userId: session.identity.id, action, reason });
}

const firstError = (errors: readonly { message?: string | null }[] | null | undefined) => errors?.[0] ?? null;

/* ------------------------------------------------------------------ input */

const toWhole = (value: unknown): number | null => {
	if (value === null || value === undefined || value === "") return null;
	const text = String(value).replace(/[\s  ]/g, "");
	if (!/^\d+$/.test(text)) return Number.NaN;
	return Number(text);
};

export function parseAreaInput(raw: unknown): (AreaInput & { active: boolean }) | null {
	if (typeof raw !== "object" || raw === null) return null;
	const value = raw as Record<string, unknown>;
	const destinations = Array.isArray(value.destinations)
		? value.destinations.map((d) => String(d))
		: typeof value.destinations === "string"
			? value.destinations.split(/[\n,;]+/)
			: [];
	const countries = Array.isArray(value.countries)
		? value.countries.map((c) => String(c))
		: typeof value.countries === "string"
			? value.countries.split(/[\s,;]+/)
			: [];
	const pricing = value.pricing === "quote" ? "quote" : "fixed";
	return {
		name: typeof value.name === "string" ? value.name : "",
		destinations,
		pricing,
		countries: countries.filter(Boolean),
		international: value.international === true,
		acceptOthers: value.acceptOthers === true,
		fee: pricing === "quote" ? 0 : (toWhole(value.fee) ?? Number.NaN),
		freeFrom: toWhole(value.freeFrom),
		minDays: toWhole(value.minDays),
		maxDays: toWhole(value.maxDays),
		active: value.active === true,
	};
}

/* ------------------------------------------------------------------ Saleor writes */

async function writeSettings(
	session: StaffSession,
	state: DeliveryState,
	next: DeliverySettings,
	extra: { key: string; value: string }[] = [],
) {
	const rev = newRevision();
	// One metadata write: the delivery map and (national policy) its history change together.
	const written = await session.saleor(DeliverySettingsWriteDocument, {
		variables: {
			id: state.channel.id,
			input: [
				{
					key: DELIVERY_SETTINGS_KEY,
					value: serializeDeliverySettings({
						...next,
						rev,
						home: state.channel.country,
						currency: state.channel.currency,
					}),
				},
				...extra,
			],
		},
	});
	if (!written.ok || (written.data.updateMetadata?.errors.length ?? 0) > 0) return null;
	return rev;
}

async function setMetadata(
	session: StaffSession,
	id: string,
	publicItems: { key: string; value: string }[],
	privateItems: { key: string; value: string }[],
): Promise<boolean> {
	const result = await session.saleor(DeliveryMetadataDocument, {
		variables: { id, public: publicItems, private: privateItems },
	});
	return (
		result.ok &&
		(result.data.updateMetadata?.errors.length ?? 0) === 0 &&
		(result.data.updatePrivateMetadata?.errors.length ?? 0) === 0
	);
}

async function createMethod(
	session: StaffSession,
	zoneId: string,
	input: { name: string; minDays: number | null; maxDays: number | null },
): Promise<string | null> {
	const created = await session.saleor(DeliveryMethodCreateDocument, {
		variables: {
			input: {
				shippingZone: zoneId,
				name: input.name,
				type: "PRICE",
				minimumDeliveryDays: input.minDays,
				maximumDeliveryDays: input.maxDays,
			},
		},
	});
	if (!created.ok || firstError(created.data.shippingPriceCreate?.errors)) return null;
	return created.data.shippingPriceCreate?.shippingMethod?.id ?? null;
}

async function deleteMethod(session: StaffSession, id: string): Promise<boolean> {
	const deleted = await session.saleor(DeliveryMethodDeleteDocument, { variables: { id } });
	return deleted.ok && !firstError(deleted.data.shippingPriceDelete?.errors);
}

async function updateMethod(
	session: StaffSession,
	id: string,
	input: { name: string; minDays: number | null; maxDays: number | null },
): Promise<boolean> {
	const updated = await session.saleor(DeliveryMethodUpdateDocument, {
		variables: {
			id,
			input: { name: input.name, minimumDeliveryDays: input.minDays, maximumDeliveryDays: input.maxDays },
		},
	});
	return updated.ok && !firstError(updated.data.shippingPriceUpdate?.errors);
}

async function listMethod(
	session: StaffSession,
	id: string,
	channelId: string,
	listing: { price: number; minimumOrderPrice?: number | null; maximumOrderPrice?: number | null } | null,
): Promise<boolean> {
	const result = await session.saleor(DeliveryListingUpdateDocument, {
		variables: {
			id,
			input: listing
				? {
						addChannels: [
							{
								channelId,
								price: listing.price,
								minimumOrderPrice: listing.minimumOrderPrice ?? null,
								maximumOrderPrice: listing.maximumOrderPrice ?? null,
							},
						],
					}
				: { removeChannels: [channelId] },
		},
	});
	return result.ok && !firstError(result.data.shippingMethodChannelListingUpdate?.errors);
}

/**
 * Offer (or withdraw) an area at checkout: the paid method, and its free twin — from the area's own
 * threshold (Phase 7B), or, with the national policy, listed at 0 without price bounds next to an
 * unbounded fee (the shipping filter chooses between them on the original subtotal).
 */
async function applyListings(
	session: StaffSession,
	state: DeliveryState,
	area: { methodId: string; freeMethodId: string | null },
	offer: { fee: number; freeFrom: number | null; national?: boolean } | null,
): Promise<boolean> {
	const channelId = state.channel.id;
	if (!offer) {
		const paid = await listMethod(session, area.methodId, channelId, null);
		const free = area.freeMethodId ? await listMethod(session, area.freeMethodId, channelId, null) : true;
		return paid && free;
	}
	if (offer.national) {
		const paid = await listMethod(session, area.methodId, channelId, {
			price: offer.fee,
			minimumOrderPrice: null,
			maximumOrderPrice: null,
		});
		if (!paid) return false;
		return area.freeMethodId
			? listMethod(session, area.freeMethodId, channelId, {
					price: 0,
					minimumOrderPrice: null,
					maximumOrderPrice: null,
				})
			: true;
	}
	const bounds = offer.freeFrom !== null ? thresholdBounds(offer.freeFrom, state.channel.currency) : null;
	// Withdraw the free twin first and add it last: never two offers at once for one order amount.
	const paid = await listMethod(session, area.methodId, channelId, {
		price: offer.fee,
		maximumOrderPrice: bounds?.paidMaximum ?? null,
	});
	if (!paid) return false;
	if (area.freeMethodId && bounds)
		return listMethod(session, area.freeMethodId, channelId, {
			price: 0,
			minimumOrderPrice: bounds.freeMinimum,
		});
	return true;
}

/** The Studio-managed shipping zone of the channel (country, channel and warehouses), created once. */
async function ensureZone(session: StaffSession, state: DeliveryState): Promise<string | null> {
	if (state.zoneId) return state.zoneId;
	const created = await session.saleor(DeliveryZoneCreateDocument, {
		variables: {
			input: {
				name: `Livraison — ${state.channel.name} (Studio)`,
				countries: [state.channel.country],
				addChannels: [state.channel.id],
				addWarehouses: state.warehouses.map((warehouse) => warehouse.id),
			},
		},
	});
	const zoneId = created.ok ? created.data.shippingZoneCreate?.shippingZone?.id : null;
	if (!created.ok || firstError(created.data.shippingZoneCreate?.errors) || !zoneId) return null;
	if (
		!(await setMetadata(
			session,
			zoneId,
			[{ key: DELIVERY_METHOD_KEYS.zoneChannel, value: state.channel.slug }],
			[],
		))
	)
		return null;
	return zoneId;
}

/** An international area's own zone: its countries, the channel and the existing warehouses. */
async function createAreaZone(
	session: StaffSession,
	state: DeliveryState,
	areaId: string,
	name: string,
	countries: string[],
): Promise<string | null> {
	const created = await session.saleor(DeliveryZoneCreateDocument, {
		variables: {
			input: {
				name: `Livraison — ${state.channel.name} — ${name} (Studio)`,
				countries,
				addChannels: [state.channel.id],
				// The channel's existing warehouses: no new warehouse, no duplicated stock.
				addWarehouses: state.warehouses.map((warehouse) => warehouse.id),
			},
		},
	});
	const zoneId = created.ok ? created.data.shippingZoneCreate?.shippingZone?.id : null;
	if (!created.ok || firstError(created.data.shippingZoneCreate?.errors) || !zoneId) return null;
	if (
		!(await setMetadata(
			session,
			zoneId,
			[
				{ key: DELIVERY_METHOD_KEYS.zoneChannel, value: state.channel.slug },
				{ key: DELIVERY_METHOD_KEYS.zoneArea, value: areaId },
			],
			[],
		))
	) {
		await deleteZone(session, zoneId);
		return null;
	}
	return zoneId;
}

async function deleteZone(session: StaffSession, id: string): Promise<boolean> {
	const deleted = await session.saleor(DeliveryZoneDeleteDocument, { variables: { id } });
	return deleted.ok && !firstError(deleted.data.shippingZoneDelete?.errors);
}

const tags = (areaId: string, role: DeliveryMethodRole) => [
	{ key: DELIVERY_METHOD_KEYS.area, value: areaId },
	{ key: DELIVERY_METHOD_KEYS.role, value: role },
];

/**
 * What the checkout offers for an area: its fee and threshold, or 0 for a request (fee to be
 * confirmed). With the national policy configured, a domestic area's free twin follows the policy
 * (no per-area threshold).
 */
const offerOf = (
	area: { pricing: string; fee: number | null; freeFrom: number | null; countries: string[] },
	nationalPolicy = false,
) => {
	const national = nationalPolicy && area.countries.length === 0;
	if (area.pricing === "quote") return { fee: 0, freeFrom: null, national };
	return { fee: area.fee ?? 0, freeFrom: national ? null : area.freeFrom, national };
};

/** The national policy is configured for this channel (on or off). */
const nationalMode = (settings: DeliverySettings) => settings.freeDelivery !== undefined;

/* ------------------------------------------------------------------ shared flow */

type Fresh = { state: DeliveryState; settings: DeliverySettings };

async function onFreshState(
	session: StaffSession,
	capability: "livraison.manage" | "livraison.pickup",
	action: string,
	expectedRev: unknown,
	run: (fresh: Fresh) => Promise<DeliveryResult>,
): Promise<DeliveryResult> {
	if (!session.can(capability).allowed) {
		rejected(session, action, "forbidden");
		return DENIED;
	}
	return withLock("livraison", async () => {
		const read = await readDeliveryState(session);
		if (read.status === "forbidden") return DENIED;
		if (read.status !== "ok") return SALEOR_DOWN;
		const state = read.data;
		if (!state.settings) return UNREADABLE;
		if (deliveryRevision(state.raw) !== expectedRev) {
			rejected(session, action, "stale");
			return STALE;
		}
		return run({ state, settings: state.settings });
	});
}

const others = (state: DeliveryState, exceptId?: string) =>
	state.areas
		.filter((area) => area.id !== exceptId)
		.map((area) => ({
			name: area.name,
			destinations: area.destinations,
			countries: area.countries,
			acceptOthers: area.acceptOthers,
		}));

/* ------------------------------------------------------------------ actions */

export function createArea(
	session: StaffSession,
	raw: unknown,
	expectedRev: unknown,
): Promise<DeliveryResult> {
	return onFreshState(session, "livraison.manage", "create", expectedRev, async ({ state, settings }) => {
		const input = parseAreaInput(raw);
		if (!input) return { ok: false, message: "Formulaire incomplet." };
		if (state.areas.length >= DELIVERY_LIMITS.areas)
			return { ok: false, message: `${DELIVERY_LIMITS.areas} zones au maximum.` };
		const checked = checkArea(input, others(state), { home: state.channel.country });
		if (!checked.ok)
			return { ok: false, message: "Vérifiez les champs signalés.", fieldErrors: checked.errors };
		const value = checked.value;
		const quote = value.pricing === "quote";
		const international = value.countries.length > 0;

		const areaId = newRevision();
		const zoneId = international
			? await createAreaZone(session, state, areaId, value.name, value.countries)
			: await ensureZone(session, state);
		if (!zoneId) return { ok: false, message: "La zone de livraison n'a pas pu être créée. Réessayez." };
		const methodId = await createMethod(session, zoneId, value);
		if (!methodId) {
			if (international) await deleteZone(session, zoneId);
			return { ok: false, message: "La création de la zone a été refusée. Rien n'a été enregistré." };
		}
		const created = [methodId];
		const undo = async () => {
			for (const id of created) await deleteMethod(session, id);
			if (international) await deleteZone(session, zoneId);
		};
		// « Tarif sur devis »: the hidden pricing twin (same name, never listed except while Studio
		// sets an order's agreed fee).
		let quoteMethodId: string | null = null;
		if (quote) {
			quoteMethodId = await createMethod(session, zoneId, value);
			if (!quoteMethodId) {
				await undo();
				return { ok: false, message: "La création de la zone a été refusée. Rien n'a été enregistré." };
			}
			created.push(quoteMethodId);
		}
		// National policy: every domestic area gets its free twin (no per-area threshold).
		const national = nationalMode(settings) && !international;
		if (national) value.freeFrom = null;
		let freeMethodId: string | null = null;
		if (national || (!quote && value.freeFrom !== null)) {
			freeMethodId = await createMethod(session, zoneId, value);
			if (!freeMethodId) {
				await undo();
				return { ok: false, message: "La livraison offerte a été refusée. Rien n'a été enregistré." };
			}
			created.push(freeMethodId);
		}
		const tagged =
			(await setMetadata(session, methodId, tags(areaId, quote ? "quote" : "paid"), [
				{ key: DELIVERY_PRIVATE_KEYS.fee, value: String(value.fee) },
				{
					key: DELIVERY_PRIVATE_KEYS.freeFrom,
					value: value.freeFrom === null ? "" : String(value.freeFrom),
				},
			])) &&
			(freeMethodId === null || (await setMetadata(session, freeMethodId, tags(areaId, "free"), []))) &&
			(quoteMethodId === null ||
				(await setMetadata(session, quoteMethodId, tags(areaId, "quote-price"), [])));
		const area: DeliveryArea = {
			id: areaId,
			methodId,
			freeMethodId,
			pricing: value.pricing,
			quoteMethodId,
			countries: value.countries,
			acceptOthers: value.acceptOthers,
			destinations: value.destinations,
			offered: input.active,
		};
		// The destination map is written before the area is offered: a method is never listed in
		// the channel without its destinations (the shipping filter would treat it as foreign).
		const rev = tagged
			? await writeSettings(session, state, { ...settings, areas: [...settings.areas, area] })
			: null;
		if (!rev) {
			await undo();
			audit("livraison.action.failed", { userId: session.identity.id, action: "create" });
			return { ok: false, message: "L'enregistrement a échoué. Rien n'a été modifié : réessayez." };
		}
		if (input.active && !(await applyListings(session, state, area, offerOf(value, nationalMode(settings)))))
			return { ok: false, message: PARTIAL };
		audit("livraison.area.created", {
			userId: session.identity.id,
			areaId,
			active: input.active,
			pricing: value.pricing,
			countries: value.countries.length,
			acceptOthers: value.acceptOthers,
		});
		return {
			ok: true,
			rev,
			areaId,
			message: input.active
				? `Zone « ${value.name} » créée et proposée à la caisse.`
				: `Zone « ${value.name} » créée (inactive : elle n'est pas encore proposée).`,
		};
	});
}

export function updateArea(
	session: StaffSession,
	areaId: string,
	raw: unknown,
	expectedRev: unknown,
): Promise<DeliveryResult> {
	return onFreshState(session, "livraison.manage", "update", expectedRev, async ({ state, settings }) => {
		const current = areaById(state, areaId);
		const stored = settings.areas.find((area) => area.id === areaId);
		if (!current || !stored) return { ok: false, message: "Cette zone n'existe plus. Rechargez la page." };
		if (current.problem?.includes("supprimé en dehors"))
			return {
				ok: false,
				message: "Le mode de livraison de cette zone a disparu : supprimez la zone et recréez-la.",
			};
		const input = parseAreaInput(raw);
		if (!input) return { ok: false, message: "Formulaire incomplet." };
		const checked = checkArea(input, others(state, areaId), { home: state.channel.country });
		if (!checked.ok)
			return { ok: false, message: "Vérifiez les champs signalés.", fieldErrors: checked.errors };
		const value = checked.value;
		// The pricing mode and the national / international choice are fixed once the area exists:
		// orders already placed on its methods keep their meaning.
		if (value.pricing !== current.pricing)
			return {
				ok: false,
				message:
					"Le mode de tarification d'une zone ne change pas après sa création : créez une nouvelle zone (et désactivez celle-ci).",
			};
		if (value.countries.length > 0 !== current.countries.length > 0)
			return {
				ok: false,
				message: "Une zone nationale ne devient pas internationale (ni l'inverse) : créez une nouvelle zone.",
			};
		const quote = value.pricing === "quote";
		const zoneId = value.countries.length > 0 ? current.zoneId : state.zoneId;
		if (value.countries.length > 0) {
			if (!zoneId) return { ok: false, message: current.problem ?? PARTIAL };
			const zoned = await session.saleor(DeliveryZoneUpdateDocument, {
				variables: {
					id: zoneId,
					input: {
						countries: value.countries,
						name: `Livraison — ${state.channel.name} — ${value.name} (Studio)`,
					},
				},
			});
			if (!zoned.ok || firstError(zoned.data.shippingZoneUpdate?.errors)) return SALEOR_DOWN;
		}

		if (!(await updateMethod(session, stored.methodId, value))) return SALEOR_DOWN;
		if (quote && stored.quoteMethodId && !(await updateMethod(session, stored.quoteMethodId, value)))
			return { ok: false, message: PARTIAL };
		let freeMethodId = stored.freeMethodId;
		const national = nationalMode(settings) && value.countries.length === 0;
		if (national) value.freeFrom = null;
		if (national) {
			// National policy: the twin stays (created if missing); never a per-area threshold.
			if (!freeMethodId) {
				if (!zoneId) return { ok: false, message: PARTIAL };
				freeMethodId = await createMethod(session, zoneId, value);
				if (!freeMethodId || !(await setMetadata(session, freeMethodId, tags(areaId, "free"), [])))
					return { ok: false, message: PARTIAL };
			} else if (!(await updateMethod(session, freeMethodId, value))) return { ok: false, message: PARTIAL };
		} else if (!quote && value.freeFrom !== null && !freeMethodId) {
			if (!zoneId) return { ok: false, message: PARTIAL };
			freeMethodId = await createMethod(session, zoneId, value);
			if (!freeMethodId || !(await setMetadata(session, freeMethodId, tags(areaId, "free"), [])))
				return { ok: false, message: PARTIAL };
		} else if (!quote && value.freeFrom !== null && freeMethodId) {
			if (!(await updateMethod(session, freeMethodId, value))) return { ok: false, message: PARTIAL };
		}
		const freeToRemove = !national && value.freeFrom === null ? freeMethodId : null;
		if (freeToRemove) freeMethodId = null;

		const privateOk = await setMetadata(
			session,
			stored.methodId,
			[],
			[
				{ key: DELIVERY_PRIVATE_KEYS.fee, value: String(value.fee) },
				{ key: DELIVERY_PRIVATE_KEYS.freeFrom, value: value.freeFrom === null ? "" : String(value.freeFrom) },
			],
		);
		if (!privateOk) return { ok: false, message: PARTIAL };

		const nextArea: DeliveryArea = {
			...stored,
			freeMethodId,
			countries: value.countries,
			acceptOthers: value.acceptOthers,
			destinations: value.destinations,
			offered: input.active,
		};
		// Destinations change before the offer: narrowing an area takes effect at once.
		const rev = await writeSettings(session, state, {
			...settings,
			areas: settings.areas.map((area) => (area.id === areaId ? nextArea : area)),
		});
		if (!rev) return { ok: false, message: PARTIAL };
		const offer = input.active ? offerOf(value, nationalMode(settings)) : null;
		if (freeToRemove) await listMethod(session, freeToRemove, state.channel.id, null);
		if (!(await applyListings(session, state, nextArea, offer))) return { ok: false, message: PARTIAL };
		if (freeToRemove) await deleteMethod(session, freeToRemove);
		audit("livraison.area.updated", { userId: session.identity.id, areaId, active: input.active });
		if (current.active !== input.active)
			audit(input.active ? "livraison.area.activated" : "livraison.area.deactivated", {
				userId: session.identity.id,
				areaId,
			});
		return { ok: true, rev, areaId, message: `Zone « ${value.name} » enregistrée.` };
	});
}

export function setAreaActive(
	session: StaffSession,
	areaId: string,
	active: boolean,
	expectedRev: unknown,
): Promise<DeliveryResult> {
	return onFreshState(session, "livraison.manage", "toggle", expectedRev, async ({ state, settings }) => {
		const area = areaById(state, areaId);
		if (!area) return { ok: false, message: "Cette zone n'existe plus. Rechargez la page." };
		if (active && (area.problem || (area.pricing === "fixed" && area.fee === null)))
			return { ok: false, message: area.problem ?? "Indiquez d'abord les frais de livraison de cette zone." };
		const mirror = (offered: boolean) =>
			writeSettings(session, state, {
				...settings,
				areas: settings.areas.map((entry) => (entry.id === areaId ? { ...entry, offered } : entry)),
			});
		// Withdrawn: Saleor first, then the checkout list. Offered: the reverse.
		const offeredRev = active ? await mirror(true) : null;
		if (active && !offeredRev) return SALEOR_DOWN;
		const ok = await applyListings(
			session,
			state,
			area,
			active ? offerOf(area, nationalMode(settings)) : null,
		);
		if (!ok) return SALEOR_DOWN;
		const rev = active ? offeredRev : await mirror(false);
		audit(active ? "livraison.area.activated" : "livraison.area.deactivated", {
			userId: session.identity.id,
			areaId,
		});
		return {
			ok: true,
			rev: rev ?? deliveryRevision(state.raw),
			message: active
				? `Zone « ${area.name} » proposée à la caisse.`
				: `Zone « ${area.name} » désactivée : elle n'est plus proposée. Les commandes passées gardent leurs frais.`,
		};
	});
}

/**
 * Delete an area — only once it is inactive, so a method still offered (or still being chosen in
 * a checkout) is never removed by a mis-click. Saleor keeps the method's name and fee on past
 * orders: their history and totals do not change.
 */
export function deleteArea(
	session: StaffSession,
	areaId: string,
	expectedRev: unknown,
): Promise<DeliveryResult> {
	return onFreshState(session, "livraison.manage", "delete", expectedRev, async ({ state, settings }) => {
		const area: AreaView | null = areaById(state, areaId);
		if (!area) return { ok: false, message: "Cette zone n'existe plus. Rechargez la page." };
		if (area.active) {
			rejected(session, "delete", "active");
			return {
				ok: false,
				message: "Désactivez d'abord la zone : une zone proposée à la caisse ne peut pas être supprimée.",
			};
		}
		if (area.pricing === "quote") {
			// An open request on this area would lose its « fee to be confirmed » meaning.
			const open = await session.saleor(DeliveryOpenRequestsDocument, {
				variables: { channelId: state.channel.id },
			});
			if (!open.ok)
				return {
					ok: false,
					message:
						open.error.kind === "forbidden"
							? "Les demandes de livraison en cours n'ont pas pu être vérifiées (accès aux commandes nécessaire) : la zone n'a pas été supprimée."
							: SALEOR_DOWN.message,
				};
			const keys = new Set([shippingMethodKey(area.methodId), shippingMethodKey(area.quoteMethodId)]);
			const using = (open.data.orders?.edges ?? [])
				.map((edge) => edge.node)
				.filter(
					(order) =>
						// Saleor detaches the method from an unconfirmed order when its listing is removed
						// (area turned off, fee set): the storefront's area snapshot still names the area.
						order.snapshotAreaId === area.id ||
						(order.deliveryMethod?.__typename === "ShippingMethod" &&
							keys.has(shippingMethodKey(order.deliveryMethod.id))),
				);
			if (using.length > 0) {
				rejected(session, "delete", "open-requests");
				return {
					ok: false,
					message: `${using.length === 1 ? "Une demande de livraison est" : `${using.length} demandes de livraison sont`} encore en cours sur cette zone (n° ${using
						.map((order) => order.number)
						.join(", ")}) : confirmez ou annulez-les avant de supprimer la zone.`,
				};
			}
		}
		const rev = await writeSettings(session, state, {
			...settings,
			areas: settings.areas.filter((entry) => entry.id !== areaId),
		});
		if (!rev) return SALEOR_DOWN;
		for (const id of [area.methodId, area.freeMethodId, area.quoteMethodId])
			if (id) await deleteMethod(session, id);
		if (area.zoneId) await deleteZone(session, area.zoneId);
		audit("livraison.area.deleted", { userId: session.identity.id, areaId });
		return {
			ok: true,
			rev,
			message: `Zone « ${area.name} » supprimée. Les commandes passées ne changent pas.`,
		};
	});
}

export function moveArea(
	session: StaffSession,
	areaId: string,
	direction: "up" | "down",
	expectedRev: unknown,
): Promise<DeliveryResult> {
	return onFreshState(session, "livraison.manage", "move", expectedRev, async ({ state, settings }) => {
		const index = settings.areas.findIndex((area) => area.id === areaId);
		const target = direction === "up" ? index - 1 : index + 1;
		if (index < 0 || target < 0 || target >= settings.areas.length)
			return { ok: true, rev: deliveryRevision(state.raw), message: "Ordre inchangé." };
		const areas = [...settings.areas];
		[areas[index], areas[target]] = [areas[target]!, areas[index]!];
		const rev = await writeSettings(session, state, { ...settings, areas });
		if (!rev) return SALEOR_DOWN;
		audit("livraison.areas.reordered", { userId: session.identity.id });
		return { ok: true, rev, message: "Ordre enregistré." };
	});
}

/* ------------------------------------------------------- national free delivery */

export function parseFreeDeliveryInput(raw: unknown): { enabled: boolean; threshold: number | null } {
	const value = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
	return { enabled: value.enabled === true, threshold: toWhole(value.threshold) };
}

/**
 * « Livraison offerte partout au Sénégal »: turn on, change the amount, or turn off.
 *
 * Never advertised inconsistently:
 * - The policy (`freeDelivery` in `murideen.delivery`) and its history entry are written in **one**
 *   metadata write; the storefront and the shipping filter only ever read that value.
 * - Turning on: the policy is first recorded as off (when it never existed), every domestic area
 *   then gets its free twin and its unbounded listings, Saleor is read back, and only when every
 *   area is ready is the policy written on. An interruption leaves the policy off (free twins are
 *   then excluded by the rule) and the page says what remains; « Enregistrer » again resumes.
 * - Turning off or changing the amount: one write. Free twins stay listed and are excluded by the
 *   rule, so unconfirmed orders never lose their method.
 * Previous orders keep the policy of their time (history), so nothing here changes them.
 */
export function saveFreeDelivery(
	session: StaffSession,
	raw: unknown,
	expectedRev: unknown,
): Promise<DeliveryResult> {
	return onFreshState(
		session,
		"livraison.manage",
		"free-delivery",
		expectedRev,
		async ({ state, settings }) => {
			const input = parseFreeDeliveryInput(raw);
			if (
				input.enabled &&
				(input.threshold === null || input.threshold < 1 || input.threshold > DELIVERY_LIMITS.maxFee)
			)
				return {
					ok: false,
					message: "Vérifiez les champs signalés.",
					fieldErrors: { freeFrom: "Indiquez un montant entier en francs CFA." },
				};
			if (state.freeHistory === null) return UNREADABLE;
			const now = new Date().toISOString();
			const current = settings.freeDelivery;
			const history = (entry: { enabled: boolean; threshold: number | null }) => [
				{
					key: FREE_DELIVERY_HISTORY_KEY,
					value: JSON.stringify(appendFreeDeliveryHistory(state.freeHistory ?? [], { at: now, ...entry })),
				},
			];

			if (!input.enabled) {
				if (!current?.enabled)
					return {
						ok: true,
						rev: deliveryRevision(state.raw),
						message: "La livraison offerte est déjà désactivée.",
					};
				const policy: FreeDeliveryPolicy = { enabled: false, threshold: current.threshold, since: now };
				const rev = await writeSettings(
					session,
					state,
					{ ...settings, freeDelivery: policy },
					history({ enabled: false, threshold: current.threshold }),
				);
				if (!rev) return SALEOR_DOWN;
				audit("livraison.free_delivery.disabled", { userId: session.identity.id });
				return {
					ok: true,
					rev,
					message:
						"Livraison offerte partout au Sénégal désactivée. Les commandes déjà passées gardent leur livraison offerte.",
				};
			}

			const threshold = input.threshold as number;
			let working: DeliveryState = state;
			let workingSettings: DeliverySettings = settings;
			const ready = current !== undefined && nationalIssues(state.areas).length === 0;
			if (!ready) {
				// 1. Recorded as off before anything is listed (only when never configured): free twins
				//    created below are excluded by the rule until the policy is on.
				if (current === undefined) {
					const off: FreeDeliveryPolicy = { enabled: false, threshold: null, since: now };
					const rev = await writeSettings(session, working, { ...workingSettings, freeDelivery: off });
					if (!rev) return SALEOR_DOWN;
					workingSettings = { ...workingSettings, freeDelivery: off };
				}
				// 2. Every domestic area: its free twin, recorded at once (never orphaned), then listed.
				const areas = [...workingSettings.areas];
				let changed = false;
				// A free twin withdrawn or deleted outside Studio is repaired here; any other problem of
				// the area (its fee method gone) is left to the merchant.
				const repairable = (view: AreaView) => !view.problem || view.problem.includes("livraison offerte");
				for (const [index, stored] of areas.entries()) {
					const view = areaById(working, stored.id);
					if (!view || !repairable(view) || !isDomesticArea(view)) continue;
					if (!stored.freeMethodId || !view.freeExists) {
						const zoneId = working.zoneId;
						if (!zoneId) return { ok: false, message: PARTIAL };
						const twin = await createMethod(session, zoneId, {
							name: view.name,
							minDays: view.minDays,
							maxDays: view.maxDays,
						});
						if (!twin) return { ok: false, message: PARTIAL };
						if (!(await setMetadata(session, twin, tags(stored.id, "free"), []))) {
							await deleteMethod(session, twin);
							return { ok: false, message: PARTIAL };
						}
						areas[index] = { ...stored, freeMethodId: twin };
						changed = true;
					}
				}
				if (changed) {
					const rev = await writeSettings(session, working, { ...workingSettings, areas });
					if (!rev) return { ok: false, message: PARTIAL };
					workingSettings = { ...workingSettings, areas };
				}
				for (const stored of workingSettings.areas) {
					const view = areaById(working, stored.id);
					if (!view || !repairable(view) || !isDomesticArea(view)) continue;
					const area = { methodId: stored.methodId, freeMethodId: stored.freeMethodId };
					const listed = view.active
						? await applyListings(session, working, area, offerOf(view, true))
						: stored.freeMethodId
							? await listMethod(session, stored.freeMethodId, working.channel.id, null)
							: true;
					if (!listed) return { ok: false, message: PARTIAL };
					// The Phase 7B per-area threshold is gone: one national threshold.
					if (view.freeFrom !== null)
						await setMetadata(
							session,
							stored.methodId,
							[],
							[{ key: DELIVERY_PRIVATE_KEYS.freeFrom, value: "" }],
						);
				}
				// 3. Read Saleor back: only a consistent setup is ever advertised.
				const reread = await readDeliveryState(session);
				if (reread.status !== "ok" || !reread.data.settings) return SALEOR_DOWN;
				working = reread.data;
				workingSettings = reread.data.settings;
				const issues = nationalIssues(working.areas);
				if (issues.length > 0) {
					audit("livraison.action.failed", { userId: session.identity.id, action: "free-delivery" });
					return {
						ok: false,
						message: `La livraison offerte reste désactivée : ${issues
							.map((issue) => `« ${issue.name} » — ${issue.message}`)
							.join(" ")} Corrigez ces zones puis enregistrez à nouveau.`,
					};
				}
			}
			// 4. One write: the policy on (or its new amount) and its history entry.
			const policy: FreeDeliveryPolicy = { enabled: true, threshold, since: now };
			const rev = await writeSettings(
				session,
				working,
				{ ...workingSettings, freeDelivery: policy },
				history({ enabled: true, threshold }),
			);
			if (!rev) return { ok: false, message: ready ? SALEOR_DOWN.message : PARTIAL };
			audit(current?.enabled ? "livraison.free_delivery.updated" : "livraison.free_delivery.enabled", {
				userId: session.identity.id,
				threshold,
			});
			return {
				ok: true,
				rev,
				message: `Livraison offerte partout au Sénégal dès ${formatFcfa(threshold)}. Les commandes déjà passées ne changent pas.`,
			};
		},
	);
}

/* ------------------------------------------------------------------ pickup */

export function parsePickupInput(raw: unknown): PickupInput & { warehouseId: string } {
	const value = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
	const text = (key: string) => (typeof value[key] === "string" ? (value[key] as string) : "");
	return {
		enabled: value.enabled === true,
		name: text("name"),
		hours: text("hours"),
		instructions: text("instructions"),
		streetAddress1: text("streetAddress1"),
		streetAddress2: text("streetAddress2"),
		city: text("city"),
		phone: text("phone"),
		warehouseId: text("warehouseId"),
	};
}

/**
 * Pickup = Saleor click & collect on one of the channel's warehouses (the one holding the stock):
 * its address is the pickup address Saleor puts on the order. Turning pickup off sets the warehouse
 * back to « no click & collect », so Saleor itself stops offering it.
 */
export function savePickup(
	session: StaffSession,
	raw: unknown,
	expectedRev: unknown,
): Promise<DeliveryResult> {
	return onFreshState(session, "livraison.pickup", "pickup", expectedRev, async ({ state, settings }) => {
		const input = parsePickupInput(raw);
		const checked = checkPickup(input);
		if (!checked.ok)
			return { ok: false, message: "Vérifiez les champs signalés.", fieldErrors: checked.errors };
		const value = checked.value;
		const warehouse =
			state.warehouses.length === 1
				? state.warehouses[0]
				: state.warehouses.find((entry) => entry.id === input.warehouseId);
		if (!warehouse)
			return {
				ok: false,
				message:
					state.warehouses.length === 0
						? "Aucun entrepôt n'est rattaché à la boutique : le retrait ne peut pas être proposé."
						: "Choisissez l'entrepôt qui sert de point de retrait.",
			};
		// Saleor's « LOCAL » (collect only what this warehouse holds) is refused on a private
		// warehouse. « ALL » is accepted and, when the channel has a single warehouse, means the same
		// thing: the stock can only come from that warehouse. With several warehouses it would let a
		// customer collect items stocked elsewhere, so Studio does not choose it silently.
		const option = !warehouse.isPrivate ? "LOCAL" : state.warehouses.length === 1 ? "ALL" : null;
		if (value.enabled && !option)
			return {
				ok: false,
				message:
					"Cet entrepôt est privé et la boutique en a plusieurs : le retrait ne peut pas être activé sans décider d'abord comment le stock des autres entrepôts est remis. Rien n'a été modifié.",
			};
		if (value.enabled || warehouse.clickAndCollect !== "DISABLED") {
			const updated = await session.saleor(DeliveryWarehouseUpdateDocument, {
				variables: {
					id: warehouse.id,
					input: value.enabled
						? {
								clickAndCollectOption: option ?? "LOCAL",
								address: {
									companyName: warehouse.address?.companyName || value.name,
									streetAddress1: value.streetAddress1,
									streetAddress2: value.streetAddress2,
									city: value.city,
									country: state.channel.country as never,
									phone: value.phone || undefined,
								},
							}
						: { clickAndCollectOption: "DISABLED" },
				},
			});
			if (!updated.ok) return updated.error.kind === "forbidden" ? DENIED : SALEOR_DOWN;
			const error = firstError(updated.data.updateWarehouse?.errors);
			if (error)
				return {
					ok: false,
					message: "L'adresse du point de retrait a été refusée : vérifiez les champs.",
				};
		}
		const rev = await writeSettings(session, state, {
			...settings,
			pickup: {
				enabled: value.enabled,
				warehouseId: warehouse.id,
				name: value.name,
				hours: value.hours,
				instructions: value.instructions,
			},
		});
		if (!rev) return { ok: false, message: PARTIAL };
		audit("livraison.pickup.updated", { userId: session.identity.id, enabled: value.enabled });
		return {
			ok: true,
			rev,
			message: value.enabled
				? "Retrait enregistré et proposé à la caisse."
				: "Retrait enregistré (non proposé).",
		};
	});
}

/* ------------------------------------------------------------------ pricing twins */

/**
 * Remove any pricing-twin listing left behind (an operation interrupted by a crash or a lost
 * response): a twin is listed only while Studio sets an order's fee, under a lease that expires
 * after PRICING_LEASE_MS. Runs before every pricing operation and when « Livraison » is opened.
 * The shipping-filter webhook and the storefront never offer a twin anyway.
 */
export async function sweepPricingListings(
	session: StaffSession,
	state: DeliveryState,
	now = Date.now(),
	trigger = "pricing",
): Promise<{ removed: string[]; failed: string[]; inProgress: string[] }> {
	const plan = planListingRecovery(
		state.areas.map((area) => ({
			areaId: area.id,
			areaName: area.name,
			twinId: area.quoteMethodId,
			listed: area.quoteListed,
			lease: area.quoteLease,
		})),
		now,
	);
	const removed: string[] = [];
	const failed: string[] = [];
	for (const twin of plan.withdraw) {
		const ok = await listMethod(session, twin.twinId!, state.channel.id, null);
		if (ok) {
			removed.push(twin.areaName);
			await setMetadata(session, twin.twinId!, [], [{ key: DELIVERY_PRICING_LEASE_KEY, value: "" }]);
			audit("livraison.pricing.listing_removed", {
				userId: session.identity.id,
				areaId: twin.areaId,
				trigger,
			});
		} else {
			failed.push(twin.areaName);
			audit("livraison.action.failed", {
				userId: session.identity.id,
				action: "pricing-recovery",
				areaId: twin.areaId,
			});
		}
	}
	return { removed, failed, inProgress: plan.inProgress.map((twin) => twin.areaName) };
}

export type PricingRecovery =
	| { status: "skipped" }
	| { status: "unavailable" }
	| { status: "ok"; removed: string[]; failed: string[]; inProgress: string[]; interrupted: string[] };

/** Staff allowed to touch pricing twins: delivery managers and the payments role setting fees. */
export const canRecoverPricing = (session: StaffSession) =>
	session.can("livraison.manage").allowed || session.can("orders.deliveryQuote").allowed;

/**
 * Withdraw leftover pricing listings and report what needs attention: run on Studio's home, order
 * pages and « Livraison » for authorized staff, and by the « Retirer » button. Takes the same
 * « livraison » lock as every pricing operation and re-reads Saleor inside it, so it never races an
 * operation in progress (whose live lease it also respects). Never changes an order.
 */
export function recoverPricingListings(session: StaffSession, trigger: string): Promise<PricingRecovery> {
	if (!canRecoverPricing(session)) return Promise.resolve({ status: "skipped" });
	return withLock("livraison", async () => {
		const read = await readDeliveryState(session);
		if (read.status !== "ok") return { status: "unavailable" };
		const swept = read.data.areas.some((area) => area.quoteListed)
			? await sweepPricingListings(session, read.data, Date.now(), trigger)
			: { removed: [], failed: [], inProgress: [] };
		const interrupted = await interruptedRequests(session, read.data.channel.id);
		return { status: "ok", ...swept, interrupted };
	});
}

/** Open requests whose last pricing did not finish verifiably (« Vérifier à nouveau » needed). */
async function interruptedRequests(session: StaffSession, channelId: string): Promise<string[]> {
	if (!session.can("orders.view").allowed) return [];
	const open = await session.saleor(DeliveryOpenRequestsDocument, { variables: { channelId } });
	if (!open.ok) return [];
	return (open.data.orders?.edges ?? [])
		.map((edge) => edge.node)
		.filter((order) => parseQuoteRecord(order.quote)?.op)
		.map((order) => order.number);
}

/** Internal: list or withdraw a pricing twin (used by the quote operations under the « livraison » lock). */
export const pricingTwin = {
	list: (session: StaffSession, state: DeliveryState, twinId: string, fee: number) =>
		listMethod(session, twinId, state.channel.id, { price: fee }),
	unlist: (session: StaffSession, state: DeliveryState, twinId: string) =>
		listMethod(session, twinId, state.channel.id, null),
	lease: (session: StaffSession, twinId: string, value: string) =>
		setMetadata(session, twinId, [], [{ key: DELIVERY_PRICING_LEASE_KEY, value }]),
	parseLease,
};
