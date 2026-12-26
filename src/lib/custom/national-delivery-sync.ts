import "server-only";

import { NationalDeliveryCheckoutDocument, NationalDeliverySelectDocument } from "@/gql/graphql";
import { liveQuery, mutate } from "@/lib/saleor";
import { getLiveDeliverySettings } from "@/lib/custom/delivery-settings";
import {
	decideShippingMethod,
	methodInfo,
	nationalPolicyConfigured,
	shippingMethodKey,
} from "@/lib/merchant-settings/delivery";
import { checkoutEligibilityLines } from "@/lib/merchant-settings/free-delivery";

export type NationalDeliveryOutcome =
	/** Nothing to do (no delivery chosen, pickup, no national policy, or the choice still fits). */
	| { status: "unchanged" }
	/** Moved between the area's fee and its free twin. */
	| { status: "switched"; to: "free" | "paid" }
	/** The chosen delivery no longer fits and no sibling does: the customer chooses again. */
	| { status: "mismatch" }
	| { status: "unavailable" };

// One reconciliation at a time per checkout in this server process.
const running = new Map<string, Promise<NationalDeliveryOutcome>>();

/** The checkout id form of a shipping method key (`ShippingMethod:N`). */
const checkoutMethodId = (key: string) => btoa(`ShippingMethod:${key}`);

/**
 * « Livraison offerte partout au Sénégal »: after any change that can move the cart across the
 * threshold (lines, address, delivery), keep the chosen area but switch between its fee and its
 * free twin so the checkout always carries the delivery the rule gives. The rule is the shared
 * calculation (src/lib/merchant-settings/free-delivery.ts) on Saleor's original line totals; the
 * shipping-filter webhook applies the same rule, so Saleor accepts exactly the method chosen here.
 * The check before ordering runs again regardless (guardDeliveryBeforeCompletion).
 */
export function reconcileNationalDelivery(checkoutId: string): Promise<NationalDeliveryOutcome> {
	const pending = running.get(checkoutId);
	if (pending) return pending.then(() => reconcileNationalDelivery(checkoutId));
	const task = reconcile(checkoutId).finally(() => running.delete(checkoutId));
	running.set(checkoutId, task);
	return task;
}

async function reconcile(checkoutId: string): Promise<NationalDeliveryOutcome> {
	const read = await liveQuery(NationalDeliveryCheckoutDocument, { variables: { id: checkoutId } });
	if (!read.ok) return { status: "unavailable" };
	const checkout = read.data.checkout;
	const current = checkout?.delivery?.shippingMethod?.id;
	if (!checkout || !current) return { status: "unchanged" };
	const settings = await getLiveDeliverySettings(checkout.channel.slug);
	if (!settings) return { status: "unavailable" };
	if (!nationalPolicyConfigured(settings)) return { status: "unchanged" };
	const info = methodInfo(settings, current);
	if (!info || info.role === "quote-price") return { status: "unchanged" };
	const address = {
		city: checkout.shippingAddress?.city ?? null,
		country: checkout.shippingAddress?.country.code ?? null,
	};
	const cart = { lines: checkoutEligibilityLines(checkout.lines) };
	if (decideShippingMethod(settings, current, address, cart).allowed) return { status: "unchanged" };
	const siblings = [info.area.methodId, info.area.freeMethodId].filter(
		(id): id is string => Boolean(id) && shippingMethodKey(id) !== shippingMethodKey(current),
	);
	const target = siblings.find((id) => decideShippingMethod(settings, id, address, cart).allowed);
	const key = shippingMethodKey(target);
	if (!target || !key) return { status: "mismatch" };
	const switched = await mutate(NationalDeliverySelectDocument, {
		variables: { id: checkoutId, methodId: checkoutMethodId(key) },
		maxRetries: 0,
	});
	if (!switched.ok || (switched.data.checkoutDeliveryMethodUpdate?.errors.length ?? 0) > 0)
		return { status: "mismatch" };
	return { status: "switched", to: shippingMethodKey(info.area.freeMethodId) === key ? "free" : "paid" };
}
