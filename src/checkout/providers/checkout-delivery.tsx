"use client";

import { createContext, useContext, type ReactNode } from "react";
import {
	NO_DELIVERY_VIEW,
	shippingMethodKey,
	type CheckoutDeliveryView,
} from "@/lib/merchant-settings/delivery";
import {
	checkoutEligibilityLines,
	freeDeliveryStatus,
	qualifies,
} from "@/lib/merchant-settings/free-delivery";

/** MURIDEEN « Livraison »: the channel's destination list and pickup texts (server-built, public). */
const CheckoutDeliveryContext = createContext<CheckoutDeliveryView>(NO_DELIVERY_VIEW);

export function CheckoutDeliveryProvider({
	value,
	children,
}: {
	value: CheckoutDeliveryView;
	children: ReactNode;
}) {
	return <CheckoutDeliveryContext.Provider value={value}>{children}</CheckoutDeliveryContext.Provider>;
}

export function useCheckoutDelivery(): CheckoutDeliveryView {
	return useContext(CheckoutDeliveryContext);
}

/**
 * A delivery request (unlisted locality) whose cart qualifies for « Livraison offerte partout au
 * Sénégal »: shown as offered, still confirmed by the merchant (wording only — the shared
 * calculation on the checkout's own lines; Studio decides from the order's lines).
 */
export function useNationalFreeRequest(
	lines: Parameters<typeof checkoutEligibilityLines>[0],
	isQuote: boolean,
): boolean {
	const { freeDeliveryThreshold } = useCheckoutDelivery();
	if (!isQuote || freeDeliveryThreshold === null) return false;
	return qualifies(
		freeDeliveryStatus(
			{ enabled: true, threshold: freeDeliveryThreshold, since: null },
			{ lines: checkoutEligibilityLines(lines) },
		),
	);
}

/** The chosen delivery is a request whose fee is to be confirmed (« Livraison à confirmer »). */
export function useIsQuoteDelivery(methodId: string | null | undefined): boolean {
	const { quoteMethods } = useCheckoutDelivery();
	const key = shippingMethodKey(methodId);
	return key !== null && quoteMethods.includes(key);
}
