import "server-only";

import { DeliveryOrderCheckDocument } from "@studio/gql/graphql";
import type { StaffSession } from "@studio/lib/auth/session";
import type { LoadedOrder } from "@studio/lib/services/order";
import { parseDeliverySettings, type DeliverySettings } from "@/lib/merchant-settings/delivery";
import { checkOrderDelivery, type DeliveryCheck } from "./hold";

/**
 * The channel's delivery map (public metadata). `undefined` = Saleor did not answer: the hold is
 * then not applied by the read-only page, and the actions below refuse instead.
 */
export async function readChannelDeliverySettings(
	session: StaffSession,
	slug: string,
): Promise<DeliverySettings | null | undefined> {
	const result = await session.saleor(DeliveryOrderCheckDocument, { variables: { slug } });
	if (!result.ok) return undefined;
	return parseDeliverySettings(result.data.channel?.settings ?? null);
}

export function orderDeliveryCheck(
	settings: DeliverySettings | null | undefined,
	{ order }: LoadedOrder,
): DeliveryCheck {
	return checkOrderDelivery(settings, {
		status: order.status,
		deliveryMethod: order.deliveryMethod,
		shippingCity: order.shippingAddress?.city,
		shippingCountry: order.shippingAddress?.country?.code,
		review: order.deliveryReview,
	});
}

export const HELD_MESSAGE =
	"Commande en attente : sa zone de livraison ne correspond pas à son adresse. Acceptez la zone ou annulez la commande avant de confirmer le paiement ou d'expédier.";
