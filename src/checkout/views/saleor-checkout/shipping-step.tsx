"use client";

import { useState, useCallback, useMemo, type FC } from "react";
import { Truck, Clock, ChevronLeft, AlertTriangle } from "lucide-react";
import { Button } from "@/ui/components/ui/button";
import { cn } from "@/lib/utils";
import { updateCheckoutDeliveryMethod } from "@/app/(checkout)/actions";
import { availabilityIssueFromFieldErrors } from "@/checkout/lib/checkout-availability";
import { validateCheckoutFulfillment } from "@/checkout/lib/validate-checkout-fulfillment";
import { useCheckoutAvailability } from "@/checkout/providers/checkout-availability";
import { type CheckoutFragment } from "@/checkout/graphql";
import type { DeliveryOption, ServerCheckout } from "@/checkout/lib/checkout-types";
import { hasDeliveryProblem } from "@/checkout/lib/delivery-problems";
import { resolveSelectedDeliveryId } from "@/checkout/lib/shipping-deliveries";
import {
	CheckoutSummaryContext,
	buildShippingSummaryRows,
	useCheckoutSummaryLabels,
} from "./checkout-summary-context";
import { formatShippingPrice } from "@/checkout/lib/utils/money";
import { MobileStickyAction } from "./mobile-sticky-action";
import { useCheckoutStepNumber } from "@/checkout/hooks/use-checkout-steps";
import { useTranslations } from "next-intl";
import { useManualSettlement } from "@/lib/manual-settlement";
import { useCheckoutDelivery, useNationalFreeRequest } from "@/checkout/providers/checkout-delivery";
import { deliveryDelayText } from "@/checkout/lib/delivery-delay";
import { canonicalDestination, shippingMethodKey } from "@/lib/merchant-settings/delivery";
import { PickupPoint } from "@/checkout/components/delivery/pickup-point";

interface ShippingStepProps {
	checkout: CheckoutFragment;
	deliveries: DeliveryOption[];
	isLoadingDeliveries: boolean;
	onBack: () => void;
	onComplete: (checkout: ServerCheckout) => void;
}

export const ShippingStep: FC<ShippingStepProps> = ({
	checkout,
	deliveries,
	isLoadingDeliveries,
	onBack,
	onComplete,
}) => {
	const t = useTranslations("checkout");
	const tActions = useTranslations("checkout.actions");
	const manualSettlement = useManualSettlement().enabled;
	const tDelivery = useTranslations("checkout.delivery");
	const delivery = useCheckoutDelivery();
	const nationalFree = useNationalFreeRequest(checkout.lines, true);
	const isPickup = checkout.deliveryMethod?.__typename === "Warehouse";
	const shippingStep = useCheckoutStepNumber("SHIPPING", true);
	const summaryLabels = useCheckoutSummaryLabels();
	const summaryRows = useMemo(
		() => buildShippingSummaryRows(checkout, summaryLabels),
		[checkout, summaryLabels],
	);
	const hasShippingAddress = !!checkout.shippingAddress;
	const savedDeliveryId = checkout.delivery?.id;

	const [userSelectedMethod, setUserSelectedMethod] = useState<string | undefined>();
	const selectedMethod = resolveSelectedDeliveryId(userSelectedMethod, deliveries, savedDeliveryId);
	const [isSubmitting, setIsSubmitting] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const { availabilityIssue, setAvailabilityIssue } = useCheckoutAvailability();

	const showInvalidWarning =
		hasDeliveryProblem(checkout, "CheckoutProblemDeliveryMethodInvalid") &&
		selectedMethod === savedDeliveryId;

	const handleSubmit = useCallback(
		async (event?: React.FormEvent) => {
			event?.preventDefault();
			if (isSubmitting) return;

			if (!selectedMethod && !isPickup) {
				setError(t("errors.selectShippingMethod"));
				(document.querySelector('input[name="shipping"]') as HTMLElement | null)?.focus();
				return;
			}

			setIsSubmitting(true);
			setError(null);
			setAvailabilityIssue(null);

			try {
				let nextCheckout = checkout;
				if (!isPickup && selectedMethod && selectedMethod !== savedDeliveryId) {
					const result = await updateCheckoutDeliveryMethod(checkout.id, selectedMethod);
					if (!result.ok) {
						const issue = result.fieldErrors?.length
							? availabilityIssueFromFieldErrors(checkout.lines, result.fieldErrors)
							: null;
						if (issue) {
							setAvailabilityIssue(issue);
						} else {
							setError(
								result.error ?? result.fieldErrors?.[0]?.message ?? t("errors.updateShippingMethodFailed"),
							);
						}
						setIsSubmitting(false);
						return;
					}
					nextCheckout = result.checkout;
				}

				const fulfillment = await validateCheckoutFulfillment(
					nextCheckout,
					t("errors.fulfillmentCheckFailed"),
				);
				if (!fulfillment.ok) {
					if (fulfillment.reason === "availability") {
						setAvailabilityIssue(fulfillment.issue);
					} else {
						setError(fulfillment.error);
					}
					setIsSubmitting(false);
					return;
				}

				onComplete(nextCheckout);
			} catch {
				setError(t("errors.fulfillmentCheckFailed"));
				setIsSubmitting(false);
			}
		},
		[selectedMethod, savedDeliveryId, onComplete, checkout, isSubmitting, setAvailabilityIssue, t, isPickup],
	);

	const showSpinner = !isPickup && isLoadingDeliveries && !isSubmitting && deliveries.length === 0;
	const canContinue = isPickup
		? !isSubmitting && !availabilityIssue
		: !isSubmitting && deliveries.length > 0 && !!selectedMethod && !showSpinner && !availabilityIssue;
	const city = checkout.shippingAddress?.city ?? "";
	const cityNotListed =
		delivery.destinations.length > 0 &&
		!delivery.acceptsOthers &&
		!!city &&
		canonicalDestination(delivery.destinations, city) === null;
	const buttonText = isSubmitting
		? tActions("saving")
		: showSpinner
			? tActions("loading")
			: manualSettlement
				? tActions("continueToConfirmation")
				: tActions("continueToPayment");

	return (
		<form className="space-y-8" onSubmit={handleSubmit}>
			<CheckoutSummaryContext checkout={checkout} rows={summaryRows} onGoToStep={onBack} />

			{showInvalidWarning ? (
				<div className="flex items-start gap-3 rounded-lg border border-amber-200 bg-amber-50 p-4">
					<AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
					<p className="text-sm text-amber-800">{tDelivery("previousUnavailable")}</p>
				</div>
			) : null}

			<section className="space-y-4">
				<h2 className="text-lg font-semibold">
					{isPickup ? tDelivery("pickupTitle") : t("shipping.methodTitle")}
				</h2>

				{error ? <p className="text-sm text-destructive">{error}</p> : null}

				{isPickup ? (
					<PickupPoint
						name={delivery.pickup.name}
						hours={delivery.pickup.hours}
						instructions={delivery.pickup.instructions}
						address={checkout.shippingAddress}
					/>
				) : showSpinner ? (
					<div className="flex items-center gap-3 rounded-lg border border-border p-4">
						<div className="h-5 w-5 animate-spin rounded-full border-2 border-foreground border-t-transparent" />
						<p className="text-sm text-muted-foreground">{t("shipping.loadingMethods")}</p>
					</div>
				) : deliveries.length === 0 ? (
					<div className="rounded-lg border border-amber-200 bg-amber-50 p-4">
						<p className="text-sm text-amber-800">
							{!hasShippingAddress
								? t("shipping.noAddressYet")
								: cityNotListed
									? tDelivery("noOptionsForCity", { city })
									: tDelivery("noOptions")}
						</p>
					</div>
				) : (
					<div className={cn("space-y-3", isSubmitting && "pointer-events-none opacity-60")}>
						{deliveries.map((option) => {
							const method = option.shippingMethod;
							if (!method) return null;

							const isSelected = selectedMethod === option.id;
							const name = method.name.toLowerCase();
							const Icon = name.includes("express") || name.includes("fast") ? Clock : Truck;
							// A delivery request is listed at 0 in Saleor: it means « fee to be confirmed »,
							// never free delivery.
							const isQuote = delivery.quoteMethods.includes(shippingMethodKey(method.id) ?? "");
							// An unlisted locality whose cart qualifies: offered, still confirmed by the shop.
							const offeredRequest = isQuote && nationalFree;
							const isFree = (!isQuote && method.price?.amount === 0) || offeredRequest;

							return (
								<label
									key={option.id}
									data-quote={isQuote ? "true" : undefined}
									className={cn(
										"flex cursor-pointer items-center gap-4 rounded-lg border p-4 transition-colors",
										"focus-within:ring-2 focus-within:ring-foreground focus-within:ring-offset-2",
										isSelected
											? "border-foreground bg-secondary/50"
											: "border-border hover:border-muted-foreground/50",
									)}
								>
									<input
										type="radio"
										name="shipping"
										value={option.id}
										checked={isSelected}
										onChange={() => {
											setUserSelectedMethod(option.id);
											setError(null);
										}}
										className="sr-only"
									/>
									<div
										className={cn(
											"flex h-5 w-5 items-center justify-center rounded-full border-2 transition-colors",
											isSelected ? "border-foreground" : "border-muted-foreground/50",
										)}
									>
										{isSelected ? <div className="h-2.5 w-2.5 rounded-full bg-foreground" /> : null}
									</div>
									<Icon className="h-5 w-5 text-muted-foreground" aria-hidden="true" />
									<div className="flex-1">
										<div className="flex items-center gap-2">
											<span className="font-medium">{method.name}</span>
										</div>
										{deliveryDelayText(tDelivery, method.minimumDeliveryDays, method.maximumDeliveryDays) ? (
											<p className="text-sm text-muted-foreground">
												{deliveryDelayText(tDelivery, method.minimumDeliveryDays, method.maximumDeliveryDays)}
											</p>
										) : null}
										{isQuote ? (
											<p className="text-sm text-muted-foreground">
												{offeredRequest ? tDelivery("quoteOfferedExplain") : tDelivery("quoteExplain")}
											</p>
										) : null}
									</div>
									<span className={cn("text-right font-medium", isFree && "text-hibiscus")}>
										{offeredRequest
											? tDelivery("offered")
											: isQuote
												? tDelivery("quotePrice")
												: formatShippingPrice(method.price, tDelivery("offered"))}
									</span>
								</label>
							);
						})}
					</div>
				)}
			</section>

			<div className="flex items-center justify-between">
				<button
					type="button"
					onClick={onBack}
					className="flex items-center gap-1 text-sm text-muted-foreground transition-colors hover:text-foreground"
				>
					<ChevronLeft className="h-4 w-4" />
					{tActions("returnToInformation")}
				</button>
				<Button type="submit" disabled={!canContinue} className="hidden h-12 px-8 md:flex">
					{buttonText}
				</Button>
			</div>

			<MobileStickyAction
				step={shippingStep}
				isShippingRequired={true}
				type="submit"
				isLoading={showSpinner || isSubmitting}
				disabled={!canContinue}
				loadingText={isSubmitting ? tActions("saving") : tActions("loading")}
			/>
		</form>
	);
};
