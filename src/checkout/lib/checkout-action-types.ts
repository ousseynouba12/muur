import type { CheckoutErrorFragment, ValidationRulesFragment } from "@/checkout/graphql";
import type { DeliveryOption, ServerCheckout } from "@/checkout/lib/checkout-types";
import type { TransactionInitializePayload } from "@/checkout/lib/payment/types";

export type CheckoutFieldError = Pick<CheckoutErrorFragment, "field" | "message" | "code">;

/** « Offre sur le panier »: what happened to the automatic offer (its merchant-facing name). */
export type AutoOfferNotice = { kind: "replaced" | "restored"; name: string };

export type CheckoutActionResult =
	| { ok: true; checkout: ServerCheckout; offerNotice?: AutoOfferNotice }
	| { ok: false; error?: string; fieldErrors?: CheckoutFieldError[] };

export type SimpleActionResult =
	| { ok: true }
	| { ok: false; error?: string; fieldErrors?: CheckoutFieldError[] };

export type DeliveryOptionsActionResult =
	| { ok: true; deliveries: DeliveryOption[] }
	| { ok: false; error: string };

export type AddressValidationRulesActionResult =
	| { ok: true; rules: ValidationRulesFragment }
	| { ok: false; error: string };

export type TransactionInitializeActionResult =
	| { ok: true; data: NonNullable<TransactionInitializePayload> }
	| { ok: false; error: string };

export type CheckoutCompleteActionResult =
	| { ok: true; orderId: string; orderNumber?: string | null; orderViewToken: string }
	| { ok: false; error: string; fieldErrors?: CheckoutFieldError[] };

export type PaymentGatewayInitializePayload = {
	errors?: ReadonlyArray<{ message?: string | null }> | null;
	gatewayConfigs?: ReadonlyArray<{
		id: string;
		data?: unknown;
		errors?: ReadonlyArray<{ message?: string | null }> | null;
	}> | null;
};

export type PaymentGatewaysInitializeActionResult =
	| { ok: true; data: NonNullable<PaymentGatewayInitializePayload> }
	| { ok: false; error: string };

export type TransactionProcessPayload = {
	errors?: ReadonlyArray<{ message?: string | null }> | null;
	transactionEvent?: { type?: string | null; message?: string | null } | null;
	transaction?: { id?: string | null } | null;
	data?: unknown;
};

export type TransactionProcessActionResult =
	| { ok: true; data: NonNullable<TransactionProcessPayload> }
	| { ok: false; error: string };
