"use client";

import { Suspense } from "react";
import { ErrorBoundary } from "react-error-boundary";

import type { CheckoutUser, ServerOrder } from "@/checkout/lib/checkout-types";
import type { OrderViewAccess } from "@/lib/order-view/sanitize";
import { CheckoutBrowseProvider } from "@/checkout/providers/checkout-browse";
import { OrderDataProvider } from "@/checkout/providers/order-data";
import { CheckoutUserProvider } from "@/checkout/providers/checkout-user";
import { OrderConfirmation, OrderConfirmationSkeleton } from "@/checkout/views/order-confirmation";
import { CheckoutCrashFallback } from "@/checkout/views/page-not-found";
import "./index.css";

import type { LocaleSlug } from "@/config/locale";
import type { CheckoutMessages } from "@/i18n/load-messages";
import { CheckoutIntlProvider } from "@/checkout/providers/checkout-intl";
import { ManualSettlementProvider, type ManualSettlementView } from "@/lib/manual-settlement";

type OrderConfirmationAppProps = {
	orderId: string | null;
	initialOrder: ServerOrder | null;
	access: OrderViewAccess;
	initialUser: CheckoutUser | null;
	storefrontLocale: LocaleSlug;
	messages: CheckoutMessages;
	settlement: ManualSettlementView;
};

/**
 * Client shell for order confirmation — separate from active checkout (`CheckoutApp`).
 */
export function OrderConfirmationApp({
	orderId,
	initialOrder,
	access,
	initialUser,
	storefrontLocale,
	messages,
	settlement,
}: OrderConfirmationAppProps) {
	return (
		<CheckoutIntlProvider locale={storefrontLocale} messages={messages}>
			<ManualSettlementProvider value={settlement}>
				<CheckoutBrowseProvider locale={storefrontLocale}>
					<CheckoutUserProvider initialUser={initialUser}>
						<OrderDataProvider orderId={orderId} initialOrder={initialOrder} access={access}>
							<ErrorBoundary FallbackComponent={CheckoutCrashFallback}>
								<Suspense fallback={<OrderConfirmationSkeleton />}>
									<OrderConfirmation />
								</Suspense>
							</ErrorBoundary>
						</OrderDataProvider>
					</CheckoutUserProvider>
				</CheckoutBrowseProvider>
			</ManualSettlementProvider>
		</CheckoutIntlProvider>
	);
}
