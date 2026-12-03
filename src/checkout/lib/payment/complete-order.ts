import { getCheckoutTransport } from "@/checkout/lib/checkout-transport";
import { type PaymentResult } from "./types";

/**
 * Manual settlement: convert the checkout into an **unpaid** Saleor order.
 *
 * Duplicate safety: Saleor's `checkoutComplete` is idempotent per checkout — once a
 * checkout became an order, calling it again returns that same order
 * (`Order.objects.get_by_checkout_token`). So when the first call fails in transport
 * (we cannot know whether Saleor committed), one automatic retry is safe: it either
 * returns the existing order or creates the only one.
 */
export async function completeManualSettlementOrder(checkoutId: string): Promise<PaymentResult> {
	const transport = getCheckoutTransport();
	let result;
	try {
		result = await transport.completeCheckout(checkoutId);
	} catch {
		// Thrown = transport failure (network / server action crash): outcome unknown.
		// A Saleor validation error is returned, never thrown, so it is not retried.
		result = await transport.completeCheckout(checkoutId);
	}
	if (!result.ok) {
		return { ok: false, error: result.error, errorKey: "payment" };
	}
	return { ok: true, orderId: result.orderId, orderViewToken: result.orderViewToken };
}

/** Shared final step: convert checkout to order after payment is authorized. */
export async function completeCheckoutOrder(checkoutId: string): Promise<PaymentResult> {
	const result = await getCheckoutTransport().completeCheckout(checkoutId);

	if (!result.ok) {
		return {
			ok: false,
			error: result.error,
			errorKey: "payment",
		};
	}

	return { ok: true, orderId: result.orderId, orderViewToken: result.orderViewToken };
}
