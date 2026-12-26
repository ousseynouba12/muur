/**
 * « Tarif sur devis » — the state of a delivery request, from Saleor's own order fields and
 * Studio's private pricing record. Pure module.
 *
 * Lifecycle (all in Saleor, which stays the authority for the fee and the total):
 * 1. The customer sends a request: the order is created unpaid and « unconfirmed » (still
 *    editable) on the area's request method, listed at 0 — « fee to be confirmed », never free.
 * 2. Studio sets the agreed fee: the order moves to the area's hidden pricing twin, listed at that
 *    fee only for the duration of the call; Saleor recomputes the total. Repeatable while
 *    unconfirmed. Every fee is verified by re-reading the order from Saleor.
 * 3. After the customer agrees, Studio writes the payment instructions (Saleor's final total)
 *    and confirms the order: Saleor sends « Commande confirmée » once, and the fee is frozen
 *    (Saleor refuses to edit a confirmed order).
 *
 * The record (`murideen.delivery.quote`, order private metadata) is only writable by staff.
 *
 * Saleor detaches a shipping method from unconfirmed orders when its channel listing is removed
 * (shipping/tasks.py `drop_invalid_shipping_methods_relations_for_given_channels`): once the twin's
 * temporary listing is withdrawn — or an area is turned off — the order keeps its fee and method
 * name but no longer points at the method. A request is therefore recognised by its method, OR by
 * Studio's record (which stores the area), OR by the storefront's request flag. The flag is
 * customer-writable: it only ever blocks (a customer can only hold their own order), never unblocks.
 */
import { methodInfo, shippingMethodKey, type DeliverySettings } from "@/lib/merchant-settings/delivery";

export const DELIVERY_QUOTE_KEY = "murideen.delivery.quote";
/** Private metadata on a pricing twin while it is listed: `{ op, order, until }`. */
export const DELIVERY_PRICING_LEASE_KEY = "murideen.delivery.pricing";
/** A listing older than this is left over (interrupted operation): Studio removes it. */
export const PRICING_LEASE_MS = 60_000;
export const QUOTE_HISTORY_MAX = 20;

type Stamp = { by: string; at: string };

export type QuoteRecord = {
	v: 1;
	/** The quote area this request belongs to (written by Studio when it sets a fee). */
	areaId?: string | null;
	/** A pricing operation started and not yet verified (journal): `amount` is the intended fee. */
	op: (Stamp & { id: string; amount: number }) | null;
	/** Last fee verified in Saleor. */
	priced: (Stamp & { amount: number }) | null;
	/** Every verified fee, oldest first (capped). */
	history: (Stamp & { amount: number })[];
	/** The merchant confirmed that the customer agreed to `priced.amount`. */
	agreed: (Stamp & { amount: number }) | null;
	/** Confirmation started (instructions written, Saleor confirmation requested). */
	confirming: (Stamp & { amount: number }) | null;
	/** Fee confirmed and order confirmed in Saleor: immutable from here. */
	confirmed: (Stamp & { amount: number; total: number }) | null;
	/** An order Saleor no longer lets Studio price (confirmed outside Studio): explicit decision. */
	waived: (Stamp & { reason: string }) | null;
};

export const EMPTY_QUOTE_RECORD: QuoteRecord = {
	v: 1,
	op: null,
	priced: null,
	history: [],
	agreed: null,
	confirming: null,
	confirmed: null,
	waived: null,
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === "object" && value !== null && !Array.isArray(value);
const stamp = (value: unknown): Stamp | null =>
	isRecord(value) && typeof value.by === "string" && typeof value.at === "string"
		? { by: value.by, at: value.at }
		: null;
const amountOf = (value: unknown): number | null =>
	isRecord(value) && typeof value.amount === "number" && Number.isFinite(value.amount) ? value.amount : null;

function withAmount(value: unknown): (Stamp & { amount: number }) | null {
	const s = stamp(value);
	const amount = amountOf(value);
	return s && amount !== null ? { ...s, amount } : null;
}

/** `null` = unreadable (never treated as « nothing recorded »). */
export function parseQuoteRecord(raw: string | null | undefined): QuoteRecord | null {
	if (!raw) return EMPTY_QUOTE_RECORD;
	let value: unknown;
	try {
		value = JSON.parse(raw);
	} catch {
		return null;
	}
	if (!isRecord(value) || value.v !== 1) return null;
	const op = withAmount(value.op);
	const confirmed = withAmount(value.confirmed);
	const waived = stamp(value.waived);
	return {
		v: 1,
		areaId: typeof value.areaId === "string" ? value.areaId : null,
		op: op && isRecord(value.op) && typeof value.op.id === "string" ? { ...op, id: value.op.id } : null,
		priced: withAmount(value.priced),
		history: Array.isArray(value.history)
			? value.history.map(withAmount).filter((e): e is Stamp & { amount: number } => e !== null)
			: [],
		agreed: withAmount(value.agreed),
		confirming: withAmount(value.confirming),
		confirmed:
			confirmed && isRecord(value.confirmed) && typeof value.confirmed.total === "number"
				? { ...confirmed, total: value.confirmed.total }
				: null,
		waived:
			waived && isRecord(value.waived) && typeof value.waived.reason === "string"
				? { ...waived, reason: value.waived.reason }
				: null,
	};
}

export const serializeQuoteRecord = (record: QuoteRecord) => JSON.stringify(record);

export type QuoteOrderInput = {
	status: string;
	methodId: string | null | undefined;
	/** Saleor's undiscounted delivery fee of the order (what the twin's listing set). */
	fee: number | null | undefined;
	record: QuoteRecord | null;
	/** Storefront request flag (`murideen_delivery_quote`, customer-writable: blocking only). */
	flag?: string | null;
	/** Storefront snapshot of the area id (`murideen_delivery_area_id`, customer-writable). */
	snapshotAreaId?: string | null;
};

/**
 * - `none`: not a delivery request.
 * - `pending`: « Livraison à chiffrer » — no fee yet.
 * - `interrupted`: a pricing operation did not finish verifiably — Studio checks again.
 * - `priced`: fee set and verified, waiting for the customer's agreement and confirmation.
 * - `confirming`: confirmation started (instructions written); finishing it is safe to repeat.
 * - `confirmed`: fee final, order confirmed — normal settlement and shipment.
 * - `locked`: unpriced but Saleor no longer allows editing (confirmed outside Studio) — waits for
 *   an explicit decision (deliver without a delivery fee) or a cancellation.
 * - `waived`: that decision was taken.
 * - `mismatch`: the pricing twin is on the order without a matching Studio record (assigned
 *   outside Studio): treated like « Zone à vérifier ».
 * - `unreadable`: the record cannot be read — refuse.
 */
export type QuoteStatus =
	| "none"
	| "pending"
	| "interrupted"
	| "priced"
	| "confirming"
	| "confirmed"
	| "locked"
	| "waived"
	| "mismatch"
	| "unreadable";

export type QuoteState = {
	status: QuoteStatus;
	areaId: string | null;
	areaName: string | null;
	/** The verified fee, when there is one. */
	amount: number | null;
};

const CLOSED = new Set(["CANCELED", "EXPIRED", "DRAFT"]);

const hasHistory = (record: QuoteRecord) =>
	Boolean(record.op || record.priced || record.confirmed || record.waived || record.history.length);

export function quoteState(
	settings: DeliverySettings | null | undefined,
	order: QuoteOrderInput,
): QuoteState {
	const none: QuoteState = { status: "none", areaId: null, areaName: null, amount: null };
	if (!settings || CLOSED.has(order.status)) return none;
	const info = order.methodId ? methodInfo(settings, order.methodId) : null;
	// On a regular (fixed-fee, free twin or Dashboard) method: not a request.
	if (order.methodId && (!info || (info.role !== "quote" && info.role !== "quote-price"))) return none;
	const record = order.record;
	const flagged = order.flag === "1";
	if (!info && !flagged && (record === null || !hasHistory(record))) return none;
	if (record === null) return { ...none, status: "unreadable" };

	const quoteArea = (id: string | null | undefined) =>
		id ? (settings.areas.find((area) => area.id === id && area.pricing === "quote") ?? null) : null;
	const area = info?.area ?? quoteArea(record.areaId) ?? quoteArea(order.snapshotAreaId);
	const base = { areaId: area?.id ?? null, areaName: null, amount: null };
	const editable = order.status === "UNCONFIRMED";
	const onTwinOrDetached = info?.role === "quote-price" || !order.methodId;

	if (record.op) return { ...base, status: "interrupted", amount: record.priced?.amount ?? null };
	if (record.priced) {
		const amount = record.priced.amount;
		const verified =
			onTwinOrDetached && order.fee !== null && order.fee !== undefined && order.fee === amount;
		if (!verified) return { ...base, status: "mismatch" };
		if (record.confirmed && record.confirmed.amount === amount && !editable)
			return { ...base, status: "confirmed", amount };
		if (record.confirming && record.confirming.amount === amount)
			return { ...base, status: "confirming", amount };
		return { ...base, status: editable ? "priced" : "mismatch", amount };
	}
	// No verified fee yet. The pricing twin on the order, or a fee on it (a request is listed at 0),
	// means it was set outside Studio.
	if (info?.role === "quote-price" || (order.fee ?? 0) > 0) return { ...base, status: "mismatch" };
	if (editable) return { ...base, status: "pending" };
	return { ...base, status: record.waived ? "waived" : "locked" };
}

/** After a pricing call: is the order at the intended fee, on the twin or detached from it? */
export function feeApplied(
	order: { methodId: string | null | undefined; fee: number | null | undefined },
	twinId: string,
	amount: number,
): boolean {
	const onTwin = shippingMethodKey(order.methodId) === shippingMethodKey(twinId);
	return (onTwin || !order.methodId) && order.fee === amount;
}

/** Payment confirmation and shipment are allowed only once the fee is final (or explicitly waived). */
export const quoteAllowsSettlement = (status: QuoteStatus) =>
	status === "none" || status === "confirmed" || status === "waived";

export const QUOTE_BLOCK_MESSAGES: Record<Exclude<QuoteStatus, "none" | "confirmed" | "waived">, string> = {
	pending:
		"Livraison à chiffrer : les frais de livraison de cette demande ne sont pas encore fixés. Fixez-les et confirmez-les avant d'enregistrer un règlement ou d'expédier.",
	interrupted:
		"Une tarification de la livraison n'a pas pu être vérifiée. Utilisez « Vérifier à nouveau » avant toute autre action.",
	priced:
		"Frais de livraison fixés mais pas encore confirmés : confirmez-les (accord de la cliente) avant d'enregistrer un règlement ou d'expédier.",
	confirming:
		"La confirmation des frais de livraison n'est pas terminée : terminez-la avant d'enregistrer un règlement ou d'expédier.",
	locked:
		"Cette demande de livraison n'a pas de frais de livraison et ils ne peuvent plus être fixés (commande confirmée en dehors de Studio). Décidez de livrer sans frais de livraison, ou annulez la commande.",
	mismatch:
		"Les frais de livraison de cette commande n'ont pas été fixés par Studio. Fixez-les à nouveau ou annulez la commande.",
	unreadable:
		"L'historique des frais de livraison de cette commande est illisible : contactez la personne qui gère la boutique.",
};

/** A qualifying request (« Livraison offerte partout au Sénégal »): no fee, a logistical check. */
export const QUOTE_OFFERED_BLOCK_MESSAGE =
	"Livraison offerte à confirmer : il n'y a pas de frais à calculer, mais confirmez d'abord avec la cliente que la livraison est possible à cette adresse, puis envoyez les instructions de règlement.";

/** Is this Saleor shipping method (any id form) the pricing twin of an area? */
export function twinKeyOf(settings: DeliverySettings, areaId: string): string | null {
	const area = settings.areas.find((entry) => entry.id === areaId);
	return shippingMethodKey(area?.quoteMethodId ?? null);
}

export function appendHistory(
	record: QuoteRecord,
	entry: Stamp & { amount: number },
): QuoteRecord["history"] {
	return [...record.history, entry].slice(-QUOTE_HISTORY_MAX);
}

/** Days and hours since the request was placed (« en attente depuis 2 j »). */
export function waitingSince(created: string, now = new Date()): string {
	const ms = Math.max(0, now.getTime() - new Date(created).getTime());
	const hours = Math.floor(ms / 3_600_000);
	if (hours < 1) return "moins d'une heure";
	if (hours < 24) return `${hours} h`;
	const days = Math.floor(hours / 24);
	return days === 1 ? "1 jour" : `${days} jours`;
}

export type PricingLease = { op: string; order: string; until: number };

export function parseLease(raw: string | null | undefined): PricingLease | null {
	if (!raw) return null;
	try {
		const value = JSON.parse(raw) as Partial<PricingLease>;
		return typeof value.op === "string" && typeof value.order === "string" && typeof value.until === "number"
			? { op: value.op, order: value.order, until: value.until }
			: null;
	} catch {
		return null;
	}
}
