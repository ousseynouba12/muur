import { isAvailabilityFieldError } from "@/checkout/lib/checkout-availability";
import type { CheckoutFieldError } from "@/checkout/lib/checkout-action-types";

/**
 * Customers never read the backend's own wording: it is English, it names internals, and it
 * can change with any Saleor release. Server actions log the raw error and return the shop's
 * message instead. Field errors keep their `field` and `code` (the forms rely on them); only
 * their text is replaced.
 *
 * Exception: stock and availability errors keep Saleor's text. The checkout reads the
 * variant's name in it to flag the right cart line, and never shows that text (the banner
 * uses its own copy).
 */
export type CustomerFieldCopy = {
	fieldRequired: string;
	fieldInvalid: string;
	emailInvalid: string;
	phoneInvalid: string;
	postalCodeInvalid: string;
	promoCodeInvalid: string;
	deliveryUnavailable: string;
};

const DELIVERY_CODES: ReadonlySet<string> = new Set([
	"INVALID_SHIPPING_METHOD",
	"SHIPPING_METHOD_NOT_APPLICABLE",
	"SHIPPING_METHOD_NOT_SET",
	"DELIVERY_METHOD_NOT_APPLICABLE",
	"SHIPPING_ADDRESS_NOT_SET",
	"SHIPPING_NOT_REQUIRED",
]);

export function customerFieldMessage(error: CheckoutFieldError, copy: CustomerFieldCopy): string {
	if (error.field === "promoCode") return copy.promoCodeInvalid;
	if (error.code && DELIVERY_CODES.has(error.code)) return copy.deliveryUnavailable;
	if (error.code === "REQUIRED") return copy.fieldRequired;
	if (error.field === "phone") return copy.phoneInvalid;
	if (error.field === "email") return copy.emailInvalid;
	if (error.field === "postalCode") return copy.postalCodeInvalid;
	return copy.fieldInvalid;
}

export function customerFieldErrors(
	errors: ReadonlyArray<CheckoutFieldError>,
	copy: CustomerFieldCopy,
): CheckoutFieldError[] {
	return errors.map((error) =>
		isAvailabilityFieldError(error) ? error : { ...error, message: customerFieldMessage(error, copy) },
	);
}

/** Logs what the backend refused (field, code, text) for the server logs; never for display. */
export function logRefusal(
	scope: string,
	errors: ReadonlyArray<{ field?: string | null; code?: string | null; message?: string | null }>,
): void {
	console.warn(
		`[checkout] ${scope} refused`,
		errors.map((error) => [error.field ?? null, error.code ?? null, error.message ?? null]),
	);
}

/** Logs a failed backend request (network, HTTP or query error); never for display. */
export function logRequestFailure(scope: string, error: { type: string; message: string }): void {
	console.warn(`[checkout] ${scope} request failed`, error.type, error.message);
}
