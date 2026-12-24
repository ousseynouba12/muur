import { describe, expect, it } from "vitest";
import { customerFieldErrors, customerFieldMessage, type CustomerFieldCopy } from "./customer-errors";
import { toCheckoutActionResult } from "./mutation-result";

const copy: CustomerFieldCopy = {
	fieldRequired: "required",
	fieldInvalid: "invalid",
	emailInvalid: "email",
	phoneInvalid: "phone",
	postalCodeInvalid: "postal",
	promoCodeInvalid: "promo",
	deliveryUnavailable: "delivery",
};

describe("customer-facing checkout errors", () => {
	it("replaces the backend's text by field and code, keeping field and code", () => {
		expect(
			customerFieldMessage({ field: "postalCode", code: "INVALID", message: "Invalid postal code" }, copy),
		).toBe("postal");
		expect(
			customerFieldMessage({ field: "city", code: "REQUIRED", message: "This field is required." }, copy),
		).toBe("required");
		expect(
			customerFieldMessage({ field: "promoCode", code: "INVALID", message: "Promo code is invalid" }, copy),
		).toBe("promo");
		expect(
			customerFieldMessage(
				{ field: "shippingMethod", code: "SHIPPING_METHOD_NOT_APPLICABLE", message: "x" },
				copy,
			),
		).toBe("delivery");
		expect(
			customerFieldMessage({ field: "anything", code: "GRAPHQL_ERROR", message: "Saleor internal" }, copy),
		).toBe("invalid");
	});

	it("keeps stock errors' text: the checkout matches the variant name in it, and never shows it", () => {
		const stock = {
			field: "quantity",
			code: "INSUFFICIENT_STOCK" as const,
			message: "Could not add items M.",
		};
		expect(customerFieldErrors([stock], copy)).toEqual([stock]);
	});

	it("a mutation result never carries Saleor's wording", () => {
		const result = toCheckoutActionResult(
			{ errors: [{ field: "email", code: "INVALID", message: "Enter a valid email address." }] },
			{ noResponse: "no response", fields: copy },
		);
		expect(result).toEqual({
			ok: false,
			fieldErrors: [{ field: "email", code: "INVALID", message: "email" }],
		});
		expect(toCheckoutActionResult(null, { noResponse: "no response", fields: copy })).toEqual({
			ok: false,
			error: "no response",
		});
	});
});
