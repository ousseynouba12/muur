/**
 * Why an order's delivery costs nothing — shown on the order page so the four cases are never
 * confused (pure). Saleor's own facts decide: the method (an area's free twin = national free
 * delivery), pickup (a warehouse), Studio's quote record (a fee confirmed at 0). A « Livraison
 * offerte » code is a discount on the fee method: its line appears with the discounts.
 */
import { methodInfo, type DeliverySettings } from "@/lib/merchant-settings/delivery";

export type FreeKind = "national" | "national-request" | "pickup" | "quote-zero";

export const FREE_KIND_LABELS: Record<FreeKind, string> = {
	national: "Livraison offerte partout au Sénégal",
	"national-request": "Livraison offerte partout au Sénégal (demande confirmée)",
	pickup: "Retrait gratuit",
	"quote-zero": "Frais de livraison confirmés à 0",
};

export function deliveryFreeKind(input: {
	settings: DeliverySettings | null;
	methodId: string | null;
	pickup: boolean;
	quoteConfirmedAtZero: boolean;
	offeredRequest: boolean;
}): FreeKind | null {
	if (input.pickup) return "pickup";
	if (input.quoteConfirmedAtZero) return input.offeredRequest ? "national-request" : "quote-zero";
	if (
		input.settings &&
		input.settings.freeDelivery !== undefined &&
		methodInfo(input.settings, input.methodId)?.role === "free"
	)
		return "national";
	return null;
}
