"use client";

import { createContext, useContext, type ReactNode } from "react";
import {
	NO_DELIVERY_VIEW,
	shippingMethodKey,
	type CheckoutDeliveryView,
} from "@/lib/merchant-settings/delivery";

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

/** The chosen delivery is a request whose fee is to be confirmed (« Livraison à confirmer »). */
export function useIsQuoteDelivery(methodId: string | null | undefined): boolean {
	const { quoteMethods } = useCheckoutDelivery();
	const key = shippingMethodKey(methodId);
	return key !== null && quoteMethods.includes(key);
}
