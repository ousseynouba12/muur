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
 * Pure module.
 */
import {
	areaServes,
	decideShippingMethod,
	methodInfo,
	type DeliverySettings,
} from "@/lib/merchant-settings/delivery";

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
};

export type DeliveryCheck =
	| { status: "fine" }
	| { status: "accepted"; by: string | null; at: string | null }
	| { status: "held"; reason: string };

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

export function checkOrderDelivery(
	settings: DeliverySettings | null | undefined,
	order: OrderDeliveryInput,
): DeliveryCheck {
	if (order.status === "CANCELED" || order.status === "EXPIRED" || order.status === "DRAFT")
		return { status: "fine" };
	const method = order.deliveryMethod;
	if (!method?.id) return { status: "fine" };
	let held: string | null = null;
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
		const decision =
			settings && twin?.role === "quote-price"
				? areaServes(settings, twin.area, address)
					? ({ allowed: true } as const)
					: ({ allowed: false, reason: "destination" } as const)
				: decideShippingMethod(settings, method.id, address);
		if (!decision.allowed)
			held =
				decision.reason === "destination"
					? `La zone « ${method.name ?? "?"} » ne dessert pas la localité de l'adresse (« ${order.shippingCity ?? "—"} »).`
					: decision.reason === "unmanaged"
						? `Le mode « ${method.name ?? "?"} » ne fait pas partie des zones de livraison de la boutique.`
						: "Les zones de livraison enregistrées sont illisibles : impossible de vérifier cette commande.";
	}
	if (!held) return { status: "fine" };
	const review = parseReview(order.review);
	return review ? { status: "accepted", ...review } : { status: "held", reason: held };
}

export const reviewValue = (userId: string, at = new Date()) =>
	JSON.stringify({ decision: "accepted", by: userId, at: at.toISOString() });
