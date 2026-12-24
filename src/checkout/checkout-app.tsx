"use client";

import { Suspense } from "react";
import { ErrorBoundary } from "react-error-boundary";

import { nextCheckoutTransport } from "@/app/(checkout)/checkout-transport";
import type {
	ChannelDefaultCountryCode,
	CheckoutUser,
	ServerCheckout,
	ShippingCountries,
} from "@/checkout/lib/checkout-types";
import { setCheckoutTransport } from "@/checkout/lib/checkout-transport";
import { CheckoutContentProvider, type CheckoutContent } from "@/lib/content";
import { ManualSettlementProvider, type ManualSettlementView } from "@/lib/manual-settlement";
import { CheckoutDataProvider, type CheckoutLoadState } from "@/checkout/providers/checkout-data";
import { CheckoutDeliveryProvider } from "@/checkout/providers/checkout-delivery";
import { NO_DELIVERY_VIEW, type CheckoutDeliveryView } from "@/lib/merchant-settings/delivery";
import { CheckoutUserProvider } from "@/checkout/providers/checkout-user";
import { CheckoutBrowseProvider } from "@/checkout/providers/checkout-browse";
import { CheckoutSessionProvider } from "@/checkout/providers/checkout-session";
import { CheckoutPaymentReturnErrorProvider } from "@/checkout/providers/checkout-payment-return-error";
import type { LocaleSlug } from "@/config/locale";
import type { CheckoutMessages } from "@/i18n/load-messages";
import { CheckoutIntlProvider } from "@/checkout/providers/checkout-intl";
import { RootViews } from "./views/root-views";
import { CheckoutPaymentHistoryGuard } from "@/checkout/components/checkout-payment-history-guard";
import { CheckoutSessionCleanup } from "@/checkout/components/checkout-session-cleanup";
import { CheckoutCommerceEvents } from "@/checkout/components/checkout-commerce-events";
import { CheckoutStepUrlGuard } from "@/checkout/components/checkout-step-url-guard";
import { StripeCheckoutCompletionHost } from "@/checkout/components/payment/stripe/stripe-checkout-completion-host";
import { CheckoutLoadingFallback } from "@/checkout/views/saleor-checkout";
import { CheckoutCrashFallback } from "@/checkout/views/page-not-found";
import "./index.css";

// Composition root: payment modules and CheckoutDataProvider reach Saleor only
// through the CheckoutTransport seam; the checkout shell wires in the Next.js
// server-action implementation before any of them can run.
setCheckoutTransport(nextCheckoutTransport);

type CheckoutAppProps = {
	checkoutId: string | null;
	loadState: CheckoutLoadState;
	initialCheckout: ServerCheckout | null;
	initialUser: CheckoutUser | null;
	shippingCountries: ShippingCountries;
	channelDefaultCountryCode: ChannelDefaultCountryCode;
	checkoutContent: CheckoutContent;
	/** Manual settlement settings (server-built, public). */
	settlement: ManualSettlementView;
	/** « Livraison »: destination list and pickup texts (server-built, public; never prices). */
	delivery?: CheckoutDeliveryView;
	storefrontLocale: LocaleSlug;
	messages: CheckoutMessages;
};

/**
 * Client shell for active checkout UI. Session and cart data flow through RSC + server actions.
 * Order confirmation uses `OrderConfirmationApp` on `/order/{key}`.
 */
export function CheckoutApp({
	checkoutId,
	loadState,
	initialCheckout,
	initialUser,
	shippingCountries,
	channelDefaultCountryCode,
	checkoutContent,
	settlement,
	delivery = NO_DELIVERY_VIEW,
	storefrontLocale,
	messages,
}: CheckoutAppProps) {
	return (
		<CheckoutIntlProvider locale={storefrontLocale} messages={messages}>
			<ManualSettlementProvider value={settlement}>
				<CheckoutDeliveryProvider value={delivery}>
					<CheckoutBrowseProvider locale={storefrontLocale}>
						<CheckoutSessionProvider checkoutId={checkoutId} orderId={null}>
							<CheckoutSessionCleanup />
							<CheckoutStepUrlGuard />
							<CheckoutPaymentHistoryGuard />
							<CheckoutUserProvider initialUser={initialUser}>
								<CheckoutDataProvider
									key={checkoutId ?? "none"}
									checkoutId={checkoutId}
									loadState={loadState}
									initialCheckout={initialCheckout}
									shippingCountries={shippingCountries}
									channelDefaultCountryCode={channelDefaultCountryCode}
								>
									<CheckoutContentProvider content={checkoutContent}>
										<CheckoutCommerceEvents />
										<CheckoutPaymentReturnErrorProvider>
											<Suspense fallback={null}>
												<StripeCheckoutCompletionHost />
											</Suspense>
											<ErrorBoundary FallbackComponent={CheckoutCrashFallback}>
												<Suspense fallback={<CheckoutLoadingFallback />}>
													<RootViews />
												</Suspense>
											</ErrorBoundary>
										</CheckoutPaymentReturnErrorProvider>
									</CheckoutContentProvider>
								</CheckoutDataProvider>
							</CheckoutUserProvider>
						</CheckoutSessionProvider>
					</CheckoutBrowseProvider>
				</CheckoutDeliveryProvider>
			</ManualSettlementProvider>
		</CheckoutIntlProvider>
	);
}
