/**
 * « Zone de livraison à vérifier »: Studio's last line of defence.
 *
 * Saleor enforces delivery areas when a method is chosen and when an order is placed after a
 * refresh (the storefront always refreshes). An order can still be created through Saleor's
 * public API with an area that does not cover its address (choose a covered address, change it,
 * complete without refreshing), or while the shipping-filter webhook is unreachable. Such an order
 * is held: no payment confirmation, no shipment, until the payments role accepts it (private
 * order metadata, which customers cannot write) or cancels it.
 *
 * The check always uses the order's own Saleor fields (method, address) with the current area map:
 * the checkout snapshot is customer-writable and is never trusted for this.
 *
 * « Livraison offerte partout au Sénégal »: an order on an area's free twin is checked with the
 * shared calculation (src/lib/merchant-settings/free-delivery.ts) on the order's own lines (original
 * totals, shipping requirement) against the policy **in force when the order was placed** (the
 * channel's policy history): a later threshold change or turning the policy off never puts a
 * legitimate order on hold. Pickup, « Livraison offerte » codes (the fee method with a discount) and
 * fees confirmed at 0 by Studio (quote record) are other methods and never reach this check.
 *
 * Pure module.
 */
import {
	areaCoversCity,
	areaServes,
	decideShippingMethod,
	isInternationalArea,
	isQuoteArea,
	methodInfo,
	type DeliverySettings,
} from "@/lib/merchant-settings/delivery";
import {
	formatFcfa,
	freeDeliveryStatus,
	policyAt,
	type EligibilityLine,
	type FreeDeliveryHistoryEntry,
} from "@/lib/merchant-settings/free-delivery";

/** The delivery map plus the national policy history (`null` = unreadable history). */
export type OrderDeliverySettings = DeliverySettings & { freeHistory?: FreeDeliveryHistoryEntry[] | null };

export const DELIVERY_REVIEW_KEY = "murideen.delivery.review";

export type OrderDeliveryInput = {
	status: string;
	deliveryMethod:
		| { __typename?: "ShippingMethod"; id?: string | null; name?: string | null }
		| { __typename?: "Warehouse"; id?: string | null; name?: string | null }
		| null
		| undefined;
	shippingCity: string | null | undefined;
	shippingCountry?: string | null | undefined;
	review: string | null | undefined;
	/** When the order was placed (ISO): the national policy of that moment applies. */
	created?: string | null;
	/** Saleor's order lines as the eligibility rule needs them (`null` = unreadable). */
	lines?: EligibilityLine[] | null;
};

/** `zone`: the area does not cover the address. `free`: national free delivery not due. */
export type DeliveryHoldKind = "zone" | "free";

export type DeliveryCheck =
	| { status: "fine" }
	| { status: "accepted"; by: string | null; at: string | null; kind: DeliveryHoldKind }
	| { status: "held"; reason: string; kind: DeliveryHoldKind };

function parseReview(raw: string | null | undefined): { by: string | null; at: string | null } | null {
	if (!raw) return null;
	try {
		const value = JSON.parse(raw) as { by?: unknown; at?: unknown; decision?: unknown };
		if (value.decision !== "accepted") return null;
		return {
			by: typeof value.by === "string" ? value.by : null,
			at: typeof value.at === "string" ? value.at : null,
		};
	} catch {
		return null;
	}
}

/**
 * National free delivery on an area's free twin: was the order entitled to it when it was placed?
 * `null`: fine (or the twin predates the national policy: Saleor's own bounds applied then).
 */
export function nationalFreeDeliveryProblem(
	settings: OrderDeliverySettings,
	area: DeliverySettings["areas"][number],
	order: OrderDeliveryInput,
): string | null {
	const history = settings.freeHistory;
	if (history === undefined || (history !== null && history.length === 0)) return null;
	if (history === null)
		return "L'historique de la livraison offerte est illisible : impossible de vérifier cette commande.";
	const policy = policyAt(history, order.created ?? "");
	if (policy === undefined) return null;
	const country = order.shippingCountry?.toUpperCase() ?? null;
	if (isInternationalArea(area) || (country && settings.home && country !== settings.home))
		return "Livraison offerte partout au Sénégal sur une commande hors du Sénégal.";
	if (isQuoteArea(area) && !areaCoversCity(area, order.shippingCity))
		return "Livraison offerte sans demande de livraison pour une localité absente de la liste.";
	const status = freeDeliveryStatus(policy, { lines: order.lines ?? null });
	if (status.kind === "reached") return null;
	if (status.kind === "off")
		return "Livraison offerte alors que la livraison offerte partout au Sénégal n'était pas active au moment de la commande.";
	if (status.kind === "below")
		return `Livraison offerte sous le seuil en vigueur au moment de la commande : articles ${formatFcfa(status.subtotal)} (prix d'origine), seuil ${formatFcfa(status.threshold)}.`;
	return "Livraison offerte : les articles de la commande n'ont pas pu être vérifiés.";
}

/**
 * A delivery request (quote area) whose order qualified for the national free delivery when it was
 * placed: MURIDEEN absorbs the delivery, Studio confirms it at 0 (the merchant still checks that the
 * delivery is possible, or cancels). Computed from the order's own lines and the policy history.
 */
export function nationalRequestOffer(
	settings: OrderDeliverySettings | null | undefined,
	areaId: string | null,
	order: { created?: string | null; shippingCountry?: string | null; lines?: EligibilityLine[] | null },
): { threshold: number; subtotal: number } | null {
	if (!settings || !areaId || !settings.freeHistory || settings.freeHistory.length === 0) return null;
	const area = settings.areas.find((entry) => entry.id === areaId);
	if (!area || !isQuoteArea(area) || isInternationalArea(area)) return null;
	const country = order.shippingCountry?.toUpperCase() ?? null;
	if (country && settings.home && country !== settings.home) return null;
	const policy = policyAt(settings.freeHistory, order.created ?? "");
	if (!policy) return null;
	const status = freeDeliveryStatus(policy, { lines: order.lines ?? null });
	return status.kind === "reached" ? { threshold: status.threshold, subtotal: status.subtotal } : null;
}

export function checkOrderDelivery(
	settings: OrderDeliverySettings | null | undefined,
	order: OrderDeliveryInput,
): DeliveryCheck {
	if (order.status === "CANCELED" || order.status === "EXPIRED" || order.status === "DRAFT")
		return { status: "fine" };
	const method = order.deliveryMethod;
	if (!method?.id) return { status: "fine" };
	let held: string | null = null;
	let kind: DeliveryHoldKind = "zone";
	if (method.__typename === "Warehouse") {
		if (settings && settings.pickup.warehouseId && settings.pickup.warehouseId !== method.id)
			held = "Retrait demandé dans un point de retrait que la boutique ne propose pas.";
	} else {
		if (settings === undefined) return { status: "fine" };
		const address = { city: order.shippingCity, country: order.shippingCountry ?? null };
		// The pricing twin of a quote area is never offered at checkout (Studio assigns it when it
		// sets the agreed fee): here only its area's coverage matters; the fee itself is checked by
		// the quote state (src/lib/delivery/quote.ts).
		const twin = settings ? methodInfo(settings, method.id) : null;
		const national =
			settings && twin?.role === "free" && areaServes(settings, twin.area, address)
				? nationalFreeDeliveryProblem(settings, twin.area, order)
				: null;
		const decision =
			settings && twin?.role === "quote-price"
				? areaServes(settings, twin.area, address)
					? ({ allowed: true } as const)
					: ({ allowed: false, reason: "destination" } as const)
				: decideShippingMethod(settings, method.id, address);
		if (decision.allowed && national) {
			held = national;
			kind = "free";
		} else if (!decision.allowed)
			held =
				decision.reason === "destination"
					? `La zone « ${method.name ?? "?"} » ne dessert pas la localité de l'adresse (« ${order.shippingCity ?? "—"} »).`
					: decision.reason === "unmanaged"
						? `Le mode « ${method.name ?? "?"} » ne fait pas partie des zones de livraison de la boutique.`
						: "Les zones de livraison enregistrées sont illisibles : impossible de vérifier cette commande.";
	}
	if (!held) return { status: "fine" };
	const review = parseReview(order.review);
	return review ? { status: "accepted", ...review, kind } : { status: "held", reason: held, kind };
}

export const reviewValue = (userId: string, at = new Date()) =>
	JSON.stringify({ decision: "accepted", by: userId, at: at.toISOString() });
