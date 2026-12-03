"use client";

import { useCallback, useRef, useState } from "react";
import { type AddressFragment, type CheckoutFragment } from "@/checkout/graphql";
import { type BillingAddressData } from "@/checkout/components/payment";
import {
	canSubmitPayment,
	executePayment,
	resolvePaymentProvider,
	updateCheckoutBilling,
	type ResolvedPaymentProvider,
} from "@/checkout/lib/payment";
import {
	buildCheckoutPriceChangeNotice,
	getCheckoutPayAmount,
	getCheckoutPayCurrency,
	hasMaterialCheckoutTotalChange,
	type CheckoutPriceChangeNotice,
} from "@/checkout/lib/payment/checkout-pay-amount";
import { useCheckoutData } from "@/checkout/providers/checkout-data";
import {
	clearPaymentCompleting,
	markPaymentCompleting,
	stashPaymentCompletionError,
} from "@/checkout/lib/payment/checkout-payment-completion";
import { navigateToOrderConfirmation } from "@/checkout/lib/payment/navigate-to-order";
import { useCheckoutGatewayMessages } from "@/checkout/hooks/use-checkout-gateway-messages";
import { useCheckoutPaymentMessages } from "@/checkout/hooks/use-checkout-payment-messages";
import { useCheckoutAvailability } from "@/checkout/providers/checkout-availability";
import { validateCheckoutFulfillment } from "@/checkout/lib/validate-checkout-fulfillment";

type UseCheckoutPaymentParams = {
	checkout: CheckoutFragment;
	billingData: BillingAddressData;
	sameAsBilling: boolean;
	hasShippingAddress: boolean;
	shippingAddress: AddressFragment | null | undefined;
	userAddresses: ReadonlyArray<AddressFragment> | undefined;
	authenticated: boolean;
	/** Manual settlement: place an unpaid order, ignore payment gateways entirely. */
	manualSettlement?: boolean;
};

export function useCheckoutPayment({
	checkout,
	billingData,
	sameAsBilling,
	hasShippingAddress,
	shippingAddress,
	userAddresses,
	authenticated,
	manualSettlement = false,
}: UseCheckoutPaymentParams) {
	const { refreshCheckout, setCheckout } = useCheckoutData();
	const { setAvailabilityIssue } = useCheckoutAvailability();
	const paymentMessages = useCheckoutPaymentMessages();
	const gatewayMessages = useCheckoutGatewayMessages();

	const [isProcessing, setIsProcessing] = useState(false);
	const [errors, setErrors] = useState<Record<string, string>>({});
	const [priceChangeNotice, setPriceChangeNotice] = useState<CheckoutPriceChangeNotice | null>(null);

	const setPaymentError = useCallback((message: string) => {
		setErrors((current) => {
			if (!message) {
				const { payment: _payment, ...rest } = current;
				return rest;
			}
			return { ...current, payment: message };
		});
	}, []);

	const setBillingErrors = useCallback((fieldErrors: Record<string, string>, focusField?: string) => {
		setErrors(fieldErrors);
		if (focusField) {
			const element = document.querySelector(`[name="${focusField}"]`) as HTMLElement;
			element?.focus();
		}
	}, []);

	const setPriceChangeNoticeState = useCallback((notice: CheckoutPriceChangeNotice) => {
		setPriceChangeNotice(notice);
	}, []);

	const provider: ResolvedPaymentProvider = resolvePaymentProvider(checkout.availablePaymentGateways, {
		manualSettlement,
	});
	// Synchronous single-flight lock: a double click (or Enter + click) fires twice before
	// React re-renders the disabled button. Saleor is idempotent per checkout as a backstop.
	const inFlightRef = useRef(false);
	// Set when completion failed in transport (Saleor may already have created the order).
	// The next attempt asks Saleor first instead of re-running billing/total checks against
	// a checkout that may no longer exist.
	const uncertainCompletionRef = useRef(false);

	const submit = useCallback(
		async (event?: React.FormEvent) => {
			if (event) {
				event.preventDefault();
			}
			if (inFlightRef.current) {
				return;
			}
			inFlightRef.current = true;

			setErrors({});
			setAvailabilityIssue(null);
			setIsProcessing(true);
			let orderPlaced = false;

			const displayedAmount = getCheckoutPayAmount(checkout);

			try {
				if (uncertainCompletionRef.current && provider.type === "manual") {
					uncertainCompletionRef.current = false;
					const recovered = await executePayment(
						provider,
						{ checkoutId: checkout.id, amount: displayedAmount ?? 0 },
						gatewayMessages,
					);
					if (recovered.ok) {
						orderPlaced = true;
						navigateToOrderConfirmation(recovered.orderViewToken);
						return;
					}
					// Saleor answered with a validation error → the checkout still exists and no
					// order was created: continue with the regular, fully validated flow below.
				}

				const billingResult = await updateCheckoutBilling({
					checkoutId: checkout.id,
					sameAsBilling,
					hasShippingAddress,
					billingData,
					shippingAddress,
					userAddresses,
					authenticated,
				});

				if (!billingResult.ok) {
					setErrors(billingResult.errors);
					if (billingResult.focusField) {
						const element = document.querySelector(`[name="${billingResult.focusField}"]`) as HTMLElement;
						element?.focus();
					}
					return;
				}

				const liveCheckout = await refreshCheckout();
				if (!liveCheckout) {
					setErrors({
						payment: paymentMessages.totalsRefreshFailed,
					});
					return;
				}

				const payAmount = getCheckoutPayAmount(liveCheckout);
				if (payAmount === null) {
					setErrors({
						payment: paymentMessages.totalUnavailable,
					});
					return;
				}

				const currency = getCheckoutPayCurrency(liveCheckout);
				if (!currency) {
					setErrors({
						payment: paymentMessages.currencyUnavailable,
					});
					return;
				}

				if (displayedAmount !== null && hasMaterialCheckoutTotalChange(displayedAmount, payAmount)) {
					setPriceChangeNotice(buildCheckoutPriceChangeNotice(displayedAmount, payAmount, currency));
					return;
				}

				setPriceChangeNotice(null);

				const fulfillment = await validateCheckoutFulfillment(
					liveCheckout,
					paymentMessages.fulfillmentCheckFailed,
				);
				if (!fulfillment.ok) {
					if (fulfillment.reason === "availability") {
						// `refreshCheckout()` above already replaced the checkout in context, so a stock
						// issue reported from this render lapses on the next one. Adopt the checkout Saleor
						// returned: its `problems` keep the lines flagged and Pay blocked.
						if (fulfillment.checkout) {
							setCheckout(fulfillment.checkout);
						}
						setAvailabilityIssue(fulfillment.issue);
					} else {
						setErrors({ payment: fulfillment.error });
					}
					return;
				}

				markPaymentCompleting(liveCheckout.id);

				const payResult = await executePayment(
					provider,
					{
						checkoutId: liveCheckout.id,
						amount: payAmount,
					},
					gatewayMessages,
				);

				if (!payResult.ok) {
					const nextErrors: Record<string, string> = {};
					if (payResult.errorKey) {
						nextErrors[payResult.errorKey] = payResult.error;
					}
					if (payResult.fieldErrors) {
						Object.assign(nextErrors, payResult.fieldErrors);
					}
					if (!payResult.errorKey && !payResult.fieldErrors) {
						nextErrors.payment = payResult.error;
					}
					const paymentMessage = nextErrors.payment;
					if (paymentMessage) {
						stashPaymentCompletionError(paymentMessage);
					}
					setErrors(nextErrors);
					return;
				}

				orderPlaced = true;
				navigateToOrderConfirmation(payResult.orderViewToken);
			} catch {
				// Transport failure even after the safe retry: the outcome is unknown. Retrying is
				// safe (Saleor returns the existing order for an already-completed checkout).
				uncertainCompletionRef.current = true;
				setErrors({ payment: paymentMessages.completionUncertain });
			} finally {
				setIsProcessing(false);
				if (!orderPlaced) {
					clearPaymentCompleting();
					inFlightRef.current = false;
				}
			}
		},
		[
			checkout.id,
			checkout.channel.slug,
			sameAsBilling,
			hasShippingAddress,
			billingData,
			shippingAddress,
			userAddresses,
			authenticated,
			provider,
			refreshCheckout,
			setCheckout,
			setAvailabilityIssue,
			paymentMessages,
			gatewayMessages,
		],
	);

	return {
		submit,
		errors,
		setPaymentError,
		setBillingErrors,
		setPriceChangeNotice: setPriceChangeNoticeState,
		priceChangeNotice,
		provider,
		canSubmit: canSubmitPayment(provider),
		isProcessing,
		isPaymentProcessing: isProcessing,
		isCompletingOrder: isProcessing,
		isLoading: isProcessing,
	};
}
