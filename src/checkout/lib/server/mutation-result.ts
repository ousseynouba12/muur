import type { CheckoutActionResult, CheckoutFieldError } from "@/checkout/lib/checkout-action-types";
import type { ServerCheckout } from "@/checkout/lib/checkout-types";
import { maskAutoOfferCode } from "@/lib/promotions/auto-offers";
import {
	type CustomerFieldCopy,
	customerFieldErrors,
	logRefusal,
} from "@/checkout/lib/server/customer-errors";

type MutationPayload = {
	errors: ReadonlyArray<CheckoutFieldError>;
	checkout?: ServerCheckout | null;
};

/** The shop's wording for a checkout mutation that did not return a checkout. */
export type CheckoutResultCopy = { noResponse: string; fields: CustomerFieldCopy };

export function toCheckoutActionResult(
	payload: MutationPayload | null | undefined,
	copy: CheckoutResultCopy,
): CheckoutActionResult {
	if (!payload) {
		return { ok: false, error: copy.noResponse };
	}

	if (payload.errors.length > 0) {
		logRefusal("mutation", payload.errors);
		return { ok: false, fieldErrors: customerFieldErrors(payload.errors, copy.fields) };
	}

	if (!payload.checkout) {
		return { ok: false, error: copy.noResponse };
	}

	// « Offre sur le panier »: the hidden code never reaches the browser.
	return { ok: true, checkout: maskAutoOfferCode(payload.checkout) };
}
