"use client";

import { type FC } from "react";
import { useTranslations } from "next-intl";
import { type CheckoutFragment } from "@/checkout/graphql";
import { formatShippingPrice } from "@/checkout/lib/utils/money";
import { useCheckoutDelivery } from "@/checkout/providers/checkout-delivery";
import { shippingMethodKey } from "@/lib/merchant-settings/delivery";

interface SummaryRow {
	label: string;
	value: string;
	onChangeStep?: number;
}

export type CheckoutSummaryLabels = {
	contact: string;
	shipTo: string;
	method: string;
	delivery: string;
	digital: string;
	free: string;
	/** A delivery at 0 (national free delivery or a « Livraison offerte » code): « Offerte ». */
	offered?: string;
	/** « Retrait » row label and the shop's pickup point name. */
	pickup?: string;
	pickupName?: string;
	/** Delivery requests (fee to be confirmed): their method keys and the price wording. */
	quoteMethods?: readonly string[];
	quotePrice?: string;
};

const isPickup = (checkout: CheckoutFragment) => checkout.deliveryMethod?.__typename === "Warehouse";

function pickupRow(checkout: CheckoutFragment, labels: CheckoutSummaryLabels): SummaryRow {
	const place = [labels.pickupName, checkout.shippingAddress?.streetAddress1, checkout.shippingAddress?.city]
		.filter(Boolean)
		.join(", ");
	return { label: labels.pickup ?? labels.delivery, value: `${place} · ${labels.free}`, onChangeStep: 1 };
}

interface CheckoutSummaryContextProps {
	checkout: CheckoutFragment;
	/** Rows to display (Contact, Ship to, Method) */
	rows: SummaryRow[];
	/** Callback when user clicks Change */
	onGoToStep?: (step: number) => void;
}

/**
 * Summary context showing current checkout state (Contact, Ship to, Method).
 * Used in ShippingStep and PaymentStep to show context from previous steps.
 */
export const CheckoutSummaryContext: FC<CheckoutSummaryContextProps> = ({ rows, onGoToStep }) => {
	const tCommon = useTranslations("account.common");

	return (
		<section className="divide-y divide-border rounded-lg border border-border text-sm">
			{rows.map((row) => (
				<div key={row.label} className="flex items-start gap-4 p-4">
					<span className="w-16 shrink-0 pt-0.5 text-muted-foreground">{row.label}</span>
					<span className="min-w-0 flex-1 break-words">{row.value}</span>
					{row.onChangeStep !== undefined && onGoToStep && (
						<button
							type="button"
							onClick={() => onGoToStep(row.onChangeStep!)}
							className="shrink-0 text-sm underline underline-offset-2 hover:no-underline"
						>
							{tCommon("change")}
						</button>
					)}
				</div>
			))}
		</section>
	);
};

// =============================================================================
// Helper functions to build summary rows
// =============================================================================

/** Format address as single line string */
export function formatAddressLine(address: CheckoutFragment["shippingAddress"]): string {
	if (!address) return "";
	return `${address.streetAddress1}, ${address.city} ${address.postalCode}, ${address.country?.country}`;
}

/** Get shipping method display string */
export function formatShippingMethod(
	checkout: CheckoutFragment,
	freeLabel: string,
	quote?: { methods: readonly string[]; label: string },
): string {
	const delivery = checkout.delivery;
	if (!delivery?.shippingMethod) return "—";

	const isQuote = quote?.methods.includes(shippingMethodKey(delivery.shippingMethod.id) ?? "") ?? false;
	const priceStr = isQuote ? quote!.label : formatShippingPrice(checkout.shippingPrice?.gross, freeLabel);

	return `${delivery.shippingMethod.name}${priceStr ? ` · ${priceStr}` : ""}`;
}

/** Build standard summary rows for shipping step */
export function buildShippingSummaryRows(
	checkout: CheckoutFragment,
	labels: CheckoutSummaryLabels,
): SummaryRow[] {
	return [
		{ label: labels.contact, value: checkout.email || "", onChangeStep: 1 },
		isPickup(checkout)
			? pickupRow(checkout, labels)
			: { label: labels.shipTo, value: formatAddressLine(checkout.shippingAddress), onChangeStep: 1 },
	];
}

/** Build standard summary rows for payment step */
export function buildPaymentSummaryRows(
	checkout: CheckoutFragment,
	labels: CheckoutSummaryLabels,
): SummaryRow[] {
	const rows: SummaryRow[] = [{ label: labels.contact, value: checkout.email || "", onChangeStep: 1 }];

	if (checkout.isShippingRequired && isPickup(checkout)) {
		rows.push(pickupRow(checkout, labels));
	} else if (checkout.isShippingRequired) {
		rows.push(
			{ label: labels.shipTo, value: formatAddressLine(checkout.shippingAddress), onChangeStep: 1 },
			{
				label: labels.method,
				value: formatShippingMethod(checkout, labels.offered ?? labels.free, {
					methods: labels.quoteMethods ?? [],
					label: labels.quotePrice ?? "",
				}),
				onChangeStep: 2,
			},
		);
	} else {
		rows.push({ label: labels.delivery, value: labels.digital });
	}

	return rows;
}

/** Labels for summary row builders — call from client components inside IntlProvider. */
export function useCheckoutSummaryLabels(): CheckoutSummaryLabels {
	const t = useTranslations("checkout.summary");
	const tCommon = useTranslations("account.common");
	const delivery = useCheckoutDelivery();
	const tDelivery = useTranslations("checkout.delivery");
	return {
		quoteMethods: delivery.quoteMethods,
		quotePrice: tDelivery("quotePrice"),
		pickup: t("pickup"),
		pickupName: delivery.pickup.name,
		contact: t("contact"),
		shipTo: t("shipTo"),
		method: t("method"),
		delivery: t("delivery"),
		digital: t("digital"),
		free: tCommon("free"),
		offered: tDelivery("offered"),
	};
}
