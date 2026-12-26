import "server-only";

import { DeliveryOrderCheckDocument } from "@studio/gql/graphql";
import type { StaffSession } from "@studio/lib/auth/session";
import type { LoadedOrder } from "@studio/lib/services/order";
import { parseDeliverySettings } from "@/lib/merchant-settings/delivery";
import { orderEligibilityLines, parseFreeDeliveryHistory } from "@/lib/merchant-settings/free-delivery";
import { checkOrderDelivery, type DeliveryCheck, type OrderDeliverySettings } from "./hold";

/**
 * The channel's delivery map (public metadata). `undefined` = Saleor did not answer: the hold is
 * then not applied by the read-only page, and the actions below refuse instead.
 */
export async function readChannelDeliverySettings(
	session: StaffSession,
	slug: string,
): Promise<OrderDeliverySettings | null | undefined> {
	const result = await session.saleor(DeliveryOrderCheckDocument, { variables: { slug } });
	if (!result.ok) return undefined;
	const settings = parseDeliverySettings(result.data.channel?.settings ?? null);
	return settings
		? { ...settings, freeHistory: parseFreeDeliveryHistory(result.data.channel?.freeHistory ?? null) }
		: null;
}

export function orderDeliveryCheck(
	settings: OrderDeliverySettings | null | undefined,
	{ order }: LoadedOrder,
): DeliveryCheck {
	return checkOrderDelivery(settings, {
		status: order.status,
		deliveryMethod: order.deliveryMethod,
		shippingCity: order.shippingAddress?.city,
		shippingCountry: order.shippingAddress?.country?.code,
		review: order.deliveryReview,
		created: order.created,
		lines: orderEligibilityLines(
			(order.lines ?? null)?.map((line) => ({
				isShippingRequired: line.isShippingRequired,
				undiscountedTotalPrice: { net: line.freeDeliveryBase?.net ?? null },
			})),
		),
	});
}

export const HELD_MESSAGE =
	"Commande en attente : sa livraison est à vérifier (zone ou livraison offerte). Acceptez-la ou annulez la commande avant de confirmer le paiement ou d'expédier.";
