"use server";

import { after } from "next/server";
import {
	AddressValidationRulesDocument,
	CheckoutAddPromoCodeDocument,
	CheckoutBillingAddressUpdateDocument,
	CheckoutCompleteDocument,
	CheckoutCreateDocument,
	CheckoutCustomerAttachDocument,
	CheckoutCollectionPointsDocument,
	CheckoutDeliveryMethodClearDocument,
	CheckoutDeliveryMethodUpdateDocument,
	CheckoutEmailUpdateDocument,
	CheckoutMetadataUpdateDocument,
	CheckoutLinesAddDocument,
	CheckoutLinesDeleteDocument,
	CheckoutRemovePromoCodeDocument,
	CheckoutShippingAddressUpdateDocument,
	DeliveryOptionsCalculateDocument,
	RequestPasswordResetDocument,
	PaymentGatewaysInitializeDocument,
	TransactionInitializeDocument,
	TransactionProcessDocument,
	UserSetDefaultAddressDocument,
	type AddressValidationRulesQuery,
	type AddressValidationRulesQueryVariables,
	type CheckoutAddPromoCodeMutation,
	type CheckoutAddPromoCodeMutationVariables,
	type CheckoutBillingAddressUpdateMutation,
	type CheckoutBillingAddressUpdateMutationVariables,
	type CheckoutCompleteMutation,
	type CheckoutCompleteMutationVariables,
	type CheckoutCreateMutation,
	type CheckoutCreateMutationVariables,
	type CheckoutCustomerAttachMutation,
	type CheckoutCustomerAttachMutationVariables,
	type CheckoutCollectionPointsQuery,
	type CheckoutCollectionPointsQueryVariables,
	type CheckoutDeliveryMethodClearMutation,
	type CheckoutDeliveryMethodClearMutationVariables,
	type CheckoutDeliveryMethodUpdateMutation,
	type CheckoutDeliveryMethodUpdateMutationVariables,
	type CheckoutEmailUpdateMutation,
	type CheckoutEmailUpdateMutationVariables,
	type CheckoutMetadataUpdateMutation,
	type CheckoutMetadataUpdateMutationVariables,
	type CheckoutLinesAddMutation,
	type CheckoutLinesAddMutationVariables,
	type CheckoutLinesDeleteMutation,
	type CheckoutLinesDeleteMutationVariables,
	type CheckoutRemovePromoCodeMutation,
	type CheckoutRemovePromoCodeMutationVariables,
	type CheckoutShippingAddressUpdateMutation,
	type CheckoutShippingAddressUpdateMutationVariables,
	type DeliveryOptionsCalculateMutation,
	type DeliveryOptionsCalculateMutationVariables,
	type RequestPasswordResetMutation,
	type RequestPasswordResetMutationVariables,
	type PaymentGatewaysInitializeMutation,
	type PaymentGatewaysInitializeMutationVariables,
	type TransactionInitializeMutation,
	type TransactionInitializeMutationVariables,
	type TransactionProcessMutation,
	type TransactionProcessMutationVariables,
	type UserSetDefaultAddressMutation,
	type UserSetDefaultAddressMutationVariables,
	type AddressInput,
	type AddressTypeEnum,
	type CountryCode,
} from "@/checkout/graphql/generated/operations";
import type {
	AddressValidationRulesActionResult,
	CheckoutActionResult,
	CheckoutCompleteActionResult,
	CheckoutFieldError,
	DeliveryOptionsActionResult,
	PaymentGatewaysInitializeActionResult,
	SimpleActionResult,
	TransactionInitializeActionResult,
	TransactionProcessActionResult,
} from "@/checkout/lib/checkout-action-types";
import type { CheckoutFetchResult } from "@/checkout/lib/checkout-types";
import { getDummyPaymentGuardError, isDummyPaymentAllowed } from "@/checkout/lib/payment-gateways";
import {
	getCheckoutPayAmount,
	hasMaterialCheckoutTotalChange,
} from "@/checkout/lib/payment/checkout-pay-amount";
import { getStripePaymentGuardError, isStripePaymentEnabled } from "@/checkout/lib/payment/providers/stripe";
import { buildMarketingConsentMetadata } from "@/checkout/lib/marketing-consent";
import { enrichCheckoutCommerceContext } from "@/checkout/lib/server/enrich-commerce-context";
import { fetchCheckoutOnServer } from "@/checkout/lib/server/fetch-checkout";
import { getCheckoutServerTranslations } from "@/checkout/lib/server/get-checkout-server-translations";
import { toCheckoutActionResult } from "@/checkout/lib/server/mutation-result";
import { customerFieldErrors, logRefusal, logRequestFailure } from "@/checkout/lib/server/customer-errors";
import { toTypedDocument } from "@/checkout/lib/server/to-typed-document";
import { checkoutGraphqlLanguageCode, resolveCheckoutLocaleSlug } from "@/lib/checkout-locale";
import { emitCommerceEvent } from "@/lib/analytics/emit.server";
import { checkoutCreateContextMetadata } from "@/lib/commerce-context/checkout-create-context";
import { graphqlLanguageCodeVariables } from "@/lib/graphql-locale";
import { isAllowedRedirectUrl } from "@/lib/auth/validate-redirect-url";
import { liveQuery, mutate, rawMutation } from "@/lib/saleor";
import * as Checkout from "@/lib/checkout";
import { saveCheckoutId } from "@/app/actions";
import { setOrderViewCookie, signOrderViewToken } from "@/lib/order-view";
import { getManualSettlement } from "@/lib/manual-settlement/server";
import { formatEmailMoney } from "@/lib/manual-settlement/email-snapshot";
import {
	GIFT_CARD_METADATA_KEYS,
	cartComposition,
	giftCardCheckoutProblem,
	giftCardCoverage,
	type GiftCardCheckoutProblem,
} from "@/lib/gift-cards/rules";
import {
	SETTLEMENT_METADATA_KEY,
	SETTLEMENT_METADATA_MANUAL,
	type ManualSettlementView,
} from "@/lib/manual-settlement";
import {
	SETTLEMENT_EMAIL_METADATA_KEYS,
	buildSettlementEmailSnapshot,
	type SettlementEmailTotals,
} from "@/lib/manual-settlement/email-snapshot";
import { getLiveDeliverySettings } from "@/lib/custom/delivery-settings";
import {
	getLivePromotionSettings,
	isFreeDeliveryCode,
	syncAutoOffer,
	type AutoOfferOutcome,
} from "@/lib/custom/auto-offer-sync";
import { DISCOUNT_NAME_METADATA_KEY, isAutoOfferCode } from "@/lib/promotions/auto-offers";
import { reconcileNationalDelivery } from "@/lib/custom/national-delivery-sync";
import {
	checkoutEligibilityLines,
	freeDeliveryStatus,
	qualifies,
} from "@/lib/merchant-settings/free-delivery";
import {
	DELIVERY_SNAPSHOT_KEYS,
	areaOfMethod,
	decideShippingMethod,
	formatDeliveryDelayFr,
	isInternationalArea,
	isQuoteMethod,
	managesAreas,
	methodInfo,
	nationalPolicyConfigured,
	type DeliveryAddress,
} from "@/lib/merchant-settings/delivery";
import { checkCustomerPhone } from "@/checkout/lib/customer-phone";
import {
	LINE_VARIANT_LABEL_KEY,
	variantLabelForEmail,
	type LabelVariant,
} from "@/lib/order-notifications/line-labels";

/**
 * Whether this checkout's channel runs manual settlement (no online payment). Decided on
 * the server from the content config — never from a client-supplied flag.
 */
type ManualSettlementCompletion = { settlement: ManualSettlementView; totals: SettlementEmailTotals };

/** One fetch for completion: the live checkout plus, for manual settlement, the e-mail snapshot inputs. */
async function loadCheckoutForCompletion(checkoutId: string) {
	const live = await fetchCheckoutOnServer(checkoutId);
	if (!live.ok || !live.checkout) return null;
	const checkout = live.checkout;
	const settlement = await getManualSettlement(checkout.channel.slug, await resolveCheckoutLocaleSlug());
	const manual: ManualSettlementCompletion | null = settlement.enabled
		? {
				settlement,
				totals: {
					total: checkout.totalPrice?.gross,
					// « Sous-total » before an order-level discount (Saleor's subtotal is already net of
					// it), so the e-mail rows Sous-total − Réduction add up to the total.
					subtotal: checkout.subtotalPrice?.gross
						? {
								...checkout.subtotalPrice.gross,
								amount: checkout.subtotalPrice.gross.amount + (checkout.discount?.amount ?? 0),
							}
						: checkout.subtotalPrice?.gross,
					shipping: checkout.shippingPrice?.gross,
					discount: checkout.discount,
				},
			}
		: null;
	return { checkout, manual };
}

async function loadManualSettlementCheckout(checkoutId: string): Promise<ManualSettlementCompletion | null> {
	return (await loadCheckoutForCompletion(checkoutId))?.manual ?? null;
}

/**
 * Writes a readable variant label (size, colour…) on each checkout line; Saleor copies line
 * metadata onto the order lines, and the e-mail templates show only this label — never
 * Saleor's `variant_name`, which can be a SKU or an internal id. Best effort.
 */
async function labelCheckoutLinesForEmails(
	lines: ReadonlyArray<{ id: string; variant: LabelVariant | null | undefined }>,
): Promise<void> {
	await Promise.all(
		lines.map(async (line) => {
			const label = variantLabelForEmail(line.variant);
			if (!label) return;
			const result = await mutate(checkoutMetadataUpdateDocument, {
				variables: { id: line.id, input: [{ key: LINE_VARIANT_LABEL_KEY, value: label }] },
				maxRetries: 0,
			});
			if (!result.ok || (result.data.updateMetadata?.errors?.length ?? 0) > 0) {
				console.warn("[order-emails] could not label checkout line", line.id);
			}
		}),
	);
}

async function isManualSettlementCheckout(checkoutId: string): Promise<boolean> {
	return (await loadManualSettlementCheckout(checkoutId)) !== null;
}

/**
 * Tags the checkout (public metadata, copied onto the order by Saleor) so the order
 * e-mails and future MURIDEEN Studio can tell manual-settlement orders apart, and
 * snapshots what the Saleor e-mail templates need (formatted totals, enabled methods,
 * WhatsApp) — see `@/lib/manual-settlement/email-snapshot`.
 * Best effort: a failed write must not block the order.
 */
async function tagManualSettlementCheckout(
	checkoutId: string,
	{ settlement, totals }: { settlement: ManualSettlementView; totals: SettlementEmailTotals },
): Promise<void> {
	const result = await mutate(checkoutMetadataUpdateDocument, {
		variables: {
			id: checkoutId,
			input: [
				{ key: SETTLEMENT_METADATA_KEY, value: SETTLEMENT_METADATA_MANUAL },
				...buildSettlementEmailSnapshot(settlement, totals),
			],
		},
		maxRetries: 0,
	});
	if (!result.ok || (result.data.updateMetadata?.errors?.length ?? 0) > 0) {
		console.warn("[manual-settlement] could not tag checkout", checkoutId);
	}
}

const checkoutEmailUpdateDocument = toTypedDocument<
	CheckoutEmailUpdateMutation,
	CheckoutEmailUpdateMutationVariables
>(CheckoutEmailUpdateDocument);

const checkoutMetadataUpdateDocument = toTypedDocument<
	CheckoutMetadataUpdateMutation,
	CheckoutMetadataUpdateMutationVariables
>(CheckoutMetadataUpdateDocument);

const checkoutShippingAddressUpdateDocument = toTypedDocument<
	CheckoutShippingAddressUpdateMutation,
	CheckoutShippingAddressUpdateMutationVariables
>(CheckoutShippingAddressUpdateDocument);

const checkoutCustomerAttachDocument = toTypedDocument<
	CheckoutCustomerAttachMutation,
	CheckoutCustomerAttachMutationVariables
>(CheckoutCustomerAttachDocument);

const checkoutCreateDocument = toTypedDocument<CheckoutCreateMutation, CheckoutCreateMutationVariables>(
	CheckoutCreateDocument,
);

const checkoutLinesAddDocument = toTypedDocument<CheckoutLinesAddMutation, CheckoutLinesAddMutationVariables>(
	CheckoutLinesAddDocument,
);

const checkoutLinesDeleteDocument = toTypedDocument<
	CheckoutLinesDeleteMutation,
	CheckoutLinesDeleteMutationVariables
>(CheckoutLinesDeleteDocument);

const checkoutDeliveryMethodUpdateDocument = toTypedDocument<
	CheckoutDeliveryMethodUpdateMutation,
	CheckoutDeliveryMethodUpdateMutationVariables
>(CheckoutDeliveryMethodUpdateDocument);

const deliveryOptionsCalculateDocument = toTypedDocument<
	DeliveryOptionsCalculateMutation,
	DeliveryOptionsCalculateMutationVariables
>(DeliveryOptionsCalculateDocument);

const checkoutCollectionPointsDocument = toTypedDocument<
	CheckoutCollectionPointsQuery,
	CheckoutCollectionPointsQueryVariables
>(CheckoutCollectionPointsDocument);

const checkoutDeliveryMethodClearDocument = toTypedDocument<
	CheckoutDeliveryMethodClearMutation,
	CheckoutDeliveryMethodClearMutationVariables
>(CheckoutDeliveryMethodClearDocument);

/* ------------------------------------------------------------------ MURIDEEN « Livraison » */
// Saleor enforces delivery areas through the CHECKOUT_FILTER_SHIPPING_METHODS webhook
// (src/lib/custom/delivery-filter.ts). These server checks repeat the rule with the live
// settings, refresh Saleor's stored options before an order is placed (Saleor does not apply
// a refresh made inside checkoutComplete), and never trust a price from the browser.

type LiveCheckout = NonNullable<Extract<CheckoutFetchResult, { ok: true }>["checkout"]>;

const isPickup = (checkout: LiveCheckout) => checkout.deliveryMethod?.__typename === "Warehouse";

/** The pickup warehouse id when the checkout uses Saleor click & collect. */
const pickupWarehouseId = (checkout: LiveCheckout) =>
	checkout.deliveryMethod?.__typename === "Warehouse" ? checkout.deliveryMethod.id : null;

async function refreshDeliveryOptions(checkoutId: string) {
	const result = await mutate(deliveryOptionsCalculateDocument, {
		variables: { id: checkoutId },
		maxRetries: 0,
	});
	if (
		!result.ok ||
		!result.data.deliveryOptionsCalculate ||
		result.data.deliveryOptionsCalculate.errors?.length
	)
		return null;
	return result.data.deliveryOptionsCalculate.deliveries ?? [];
}

type DeliveryGuard =
	| { ok: true; snapshot: { key: string; value: string }[]; quote: boolean }
	| { ok: false; error: string };

/** The shop's wording for checkout mutation results (see `customer-errors.ts`). */
async function checkoutResult(payload: Parameters<typeof toCheckoutActionResult>[0]) {
	return toCheckoutActionResult(payload, await checkoutResultCopy());
}

/**
 * « Offre sur le panier »: after a successful cart or delivery change, the automatic offer is
 * re-evaluated, and the national free delivery reconciled (fee ↔ free twin of the chosen area);
 * when either changed, the checkout is read again so the summary shows Saleor's totals.
 */
async function withAutoOffer(
	checkoutId: string,
	result: CheckoutActionResult,
): Promise<CheckoutActionResult> {
	if (!result.ok) return result;
	let outcome: AutoOfferOutcome | null = null;
	try {
		outcome = await syncAutoOffer(checkoutId);
	} catch {
		outcome = null;
	}
	// « Livraison offerte partout au Sénégal »: the cart may have crossed the threshold.
	const national = await reconcileNationalDelivery(checkoutId).catch(() => null);
	const offerChanged = outcome?.status === "applied" || outcome?.status === "removed";
	if (!offerChanged && national?.status !== "switched") return result;
	const fresh = await fetchCheckoutOnServer(checkoutId);
	return fresh.ok && fresh.checkout ? { ...result, checkout: fresh.checkout } : result;
}

async function checkoutResultCopy() {
	const { server: t } = await getCheckoutServerTranslations();
	return {
		noResponse: t("noSaleorResponse"),
		fields: {
			fieldRequired: t("fieldRequired"),
			fieldInvalid: t("fieldInvalid"),
			emailInvalid: t("emailInvalid"),
			phoneInvalid: t("phoneInvalid"),
			postalCodeInvalid: t("postalCodeInvalid"),
			promoCodeInvalid: t("promoCodeInvalid"),
			deliveryUnavailable: t("deliveryUnavailable"),
		},
	};
}

/** A backend request that failed (network, HTTP, query): logged, the customer reads the shop's words. */
async function requestFailed(error: { type: string; message: string }): Promise<string> {
	logRequestFailure("action", error);
	const { server: t } = await getCheckoutServerTranslations();
	return t("serviceUnavailable");
}

/** A refusal from the backend: logged, the customer reads the step's own message. */
function refused(
	errors: ReadonlyArray<{ field?: string | null; code?: string | null; message?: string | null }>,
	message: string,
): string {
	logRefusal("action", errors);
	return message;
}

const deliveryAddressOf = (
	address: { city?: string | null; country?: { code?: string | null } | null } | null | undefined,
): DeliveryAddress => ({ city: address?.city ?? null, country: address?.country?.code ?? null });

/**
 * The customer's phone is required for delivery and pickup orders. Checked (and the Senegalese
 * national form normalized) before an address reaches Saleor; Saleor validates and stores E.164.
 */
async function checkAddressPhone(address: AddressInput) {
	const checked = checkCustomerPhone(address.phone, address.country ?? null);
	if (checked.ok) return { ok: true as const, address: { ...address, phone: checked.value } };
	const { server: t } = await getCheckoutServerTranslations();
	const message = checked.reason === "required" ? t("phoneRequired") : t("phoneInvalid");
	return {
		ok: false as const,
		result: {
			ok: false as const,
			error: message,
			fieldErrors: [
				{ field: "phone", message, code: checked.reason === "required" ? "REQUIRED" : "INVALID" },
			],
		} satisfies CheckoutActionResult,
	};
}

/** Saleor's own phone refusal, in the shop's words. */
async function withPhoneMessage(result: CheckoutActionResult): Promise<CheckoutActionResult> {
	if (result.ok || !result.fieldErrors?.some((error) => error.field === "phone")) return result;
	const { server: t } = await getCheckoutServerTranslations();
	return {
		...result,
		fieldErrors: result.fieldErrors.map((error) =>
			error.field === "phone" ? { ...error, message: t("phoneInvalid") } : error,
		),
	};
}

/**
 * Before an order is created: refresh Saleor's delivery options, then check the result with the
 * live settings. Refused when the area no longer covers the address, was turned off, its fee
 * changed since the shopper last saw the total, or pickup is no longer offered.
 */
async function guardDeliveryBeforeCompletion(checkoutId: string): Promise<DeliveryGuard> {
	const { server: t } = await getCheckoutServerTranslations();
	const before = await fetchCheckoutOnServer(checkoutId);
	if (!before.ok || !before.checkout) return { ok: false, error: t("deliveryCheckFailed") };
	const checkout = before.checkout;
	// The merchant needs a phone number to coordinate the delivery or announce the pickup.
	const phone = isPickup(checkout)
		? checkout.billingAddress?.phone
		: (checkout.shippingAddress?.phone ?? checkout.billingAddress?.phone);
	if (!phone?.trim()) return { ok: false, error: t("phoneRequired") };
	if (!checkout.isShippingRequired) return { ok: true, snapshot: [], quote: false };
	const settings = await getLiveDeliverySettings(checkout.channel.slug);

	const warehouseId = pickupWarehouseId(checkout);
	if (warehouseId) {
		if (!settings) return { ok: false, error: t("deliveryCheckFailed") };
		if (!settings.pickup.enabled || settings.pickup.warehouseId !== warehouseId)
			return { ok: false, error: t("pickupUnavailable") };
		return {
			ok: true,
			quote: false,
			snapshot: [
				{ key: DELIVERY_SNAPSHOT_KEYS.mode, value: "pickup" },
				{ key: DELIVERY_SNAPSHOT_KEYS.pickupName, value: settings.pickup.name },
				{ key: DELIVERY_SNAPSHOT_KEYS.pickupHours, value: settings.pickup.hours },
				{ key: DELIVERY_SNAPSHOT_KEYS.pickupInstructions, value: settings.pickup.instructions },
			],
		};
	}

	// Channels without delivery areas keep Saleor's own behaviour (default-channel unchanged).
	if (settings && !managesAreas(settings)) return { ok: true, snapshot: [], quote: false };
	const deliveries = await refreshDeliveryOptions(checkoutId);
	const after = deliveries ? await fetchCheckoutOnServer(checkoutId) : null;
	if (!settings || !deliveries || !after?.ok || !after.checkout)
		return { ok: false, error: t("deliveryCheckFailed") };
	const live = after.checkout;
	const method = live.delivery?.shippingMethod;
	if (
		!method ||
		method.active === false ||
		live.problems?.some((p) => p.__typename === "CheckoutProblemDeliveryMethodInvalid")
	)
		return { ok: false, error: t("deliveryUnavailable") };
	const decision = decideShippingMethod(
		settings,
		method.id,
		deliveryAddressOf(live.shippingAddress),
		{ lines: checkoutEligibilityLines(live.lines) },
		deliveries
			.filter((delivery) => delivery.shippingMethod?.active !== false)
			.map((delivery) => delivery.shippingMethod?.id)
			.filter((id): id is string => Boolean(id)),
	);
	if (!decision.allowed) {
		// The cart crossed the national threshold at the last moment: switch (fee ↔ free twin) and
		// show the new total first; nothing is ordered.
		if (decision.reason === "free-applies" || decision.reason === "not-eligible") {
			await reconcileNationalDelivery(checkoutId).catch(() => null);
			return { ok: false, error: t("deliveryPriceChanged") };
		}
		return { ok: false, error: t("deliveryAreaMismatch") };
	}
	if ((live.shippingPrice?.gross.amount ?? null) !== (checkout.shippingPrice?.gross.amount ?? null))
		return { ok: false, error: t("deliveryPriceChanged") };
	// Delivery request (fee to be confirmed): the order is created unpaid and stays editable so
	// Studio can set the agreed fee. A gift card would make Saleor create it already confirmed
	// (no longer editable), so gift cards are refused here for now.
	const quote = isQuoteMethod(settings, method.id);
	if (quote && (live.giftCards?.length ?? 0) > 0) return { ok: false, error: t("giftCardNotForQuote") };
	const offered = deliveries.find((delivery) => delivery.shippingMethod?.id === method.id)?.shippingMethod;
	const area = areaOfMethod(settings, method.id);
	// Wording only (e-mails, confirmation): the national free delivery as the customer saw it.
	// Studio never trusts it: it recomputes eligibility from the order's own lines.
	const nationalFree = nationalPolicyConfigured(settings) && methodInfo(settings, method.id)?.role === "free";
	// An unlisted locality's request whose cart qualifies: offered, still confirmed by the shop.
	const offeredRequest =
		quote &&
		area !== null &&
		!isInternationalArea(area) &&
		qualifies(freeDeliveryStatus(settings.freeDelivery, { lines: checkoutEligibilityLines(live.lines) }));
	return {
		ok: true,
		quote,
		snapshot: [
			...(quote ? [{ key: DELIVERY_SNAPSHOT_KEYS.quote, value: "1" }] : []),
			{
				key: DELIVERY_SNAPSHOT_KEYS.offered,
				value: nationalFree ? "national" : offeredRequest ? "national-request" : "",
			},
			{ key: DELIVERY_SNAPSHOT_KEYS.mode, value: "delivery" },
			{ key: DELIVERY_SNAPSHOT_KEYS.area, value: method.name },
			{ key: DELIVERY_SNAPSHOT_KEYS.areaId, value: area?.id ?? "" },
			{
				key: DELIVERY_SNAPSHOT_KEYS.delay,
				value: formatDeliveryDelayFr({
					min: offered?.minimumDeliveryDays ?? null,
					max: offered?.maximumDeliveryDays ?? null,
				}),
			},
		],
	};
}

const checkoutBillingAddressUpdateDocument = toTypedDocument<
	CheckoutBillingAddressUpdateMutation,
	CheckoutBillingAddressUpdateMutationVariables
>(CheckoutBillingAddressUpdateDocument);

const paymentGatewaysInitializeDocument = toTypedDocument<
	PaymentGatewaysInitializeMutation,
	PaymentGatewaysInitializeMutationVariables
>(PaymentGatewaysInitializeDocument);

const transactionInitializeDocument = toTypedDocument<
	TransactionInitializeMutation,
	TransactionInitializeMutationVariables
>(TransactionInitializeDocument);

const transactionProcessDocument = toTypedDocument<
	TransactionProcessMutation,
	TransactionProcessMutationVariables
>(TransactionProcessDocument);

const checkoutCompleteDocument = toTypedDocument<CheckoutCompleteMutation, CheckoutCompleteMutationVariables>(
	CheckoutCompleteDocument,
);

const addressValidationRulesDocument = toTypedDocument<
	AddressValidationRulesQuery,
	AddressValidationRulesQueryVariables
>(AddressValidationRulesDocument);

const checkoutAddPromoCodeDocument = toTypedDocument<
	CheckoutAddPromoCodeMutation,
	CheckoutAddPromoCodeMutationVariables
>(CheckoutAddPromoCodeDocument);

const checkoutRemovePromoCodeDocument = toTypedDocument<
	CheckoutRemovePromoCodeMutation,
	CheckoutRemovePromoCodeMutationVariables
>(CheckoutRemovePromoCodeDocument);

const requestPasswordResetDocument = toTypedDocument<
	RequestPasswordResetMutation,
	RequestPasswordResetMutationVariables
>(RequestPasswordResetDocument);

const userSetDefaultAddressDocument = toTypedDocument<
	UserSetDefaultAddressMutation,
	UserSetDefaultAddressMutationVariables
>(UserSetDefaultAddressDocument);

/** Live checkout read for client sync — bypasses Next.js router/RSC cache. */
export async function syncCheckoutFromServer(checkoutId: string): Promise<CheckoutFetchResult> {
	// « Offre sur le panier »: an offer that started, ended or no longer fits is settled before the
	// final step reads the total (a change then shows as the price-change notice, never silently).
	await syncAutoOffer(checkoutId).catch(() => null);
	// « Livraison offerte partout au Sénégal »: fee ↔ free twin follows the cart (a change then shows
	// as the price-change notice).
	await reconcileNationalDelivery(checkoutId).catch(() => null);
	const fetched = await fetchCheckoutOnServer(checkoutId);
	// « Livraison »: Saleor keeps a checkout's delivery options up to 24 h. Before the final step
	// reads the total, recompute them so a fee changed or an area turned off shows now (the
	// price-change notice), not after the order exists.
	const checkout = fetched.ok ? fetched.checkout : null;
	if (!checkout?.delivery?.shippingMethod || isPickup(checkout)) return fetched;
	const settings = await getLiveDeliverySettings(checkout.channel.slug);
	if (settings && !managesAreas(settings)) return fetched;
	if (!(await refreshDeliveryOptions(checkoutId))) return fetched;
	return fetchCheckoutOnServer(checkoutId);
}

export async function updateCheckoutEmail(checkoutId: string, email: string): Promise<CheckoutActionResult> {
	const result = await mutate(checkoutEmailUpdateDocument, {
		variables: {
			checkoutId,
			email,
			languageCode: await checkoutGraphqlLanguageCode(),
		},
	});

	if (!result.ok) {
		return { ok: false, error: await requestFailed(result.error) };
	}

	return await checkoutResult(result.data.checkoutEmailUpdate);
}

/** Persists guest marketing consent on checkout metadata for ORDER_CREATED webhooks / ESP apps. */
export async function updateCheckoutMarketingConsent(
	checkoutId: string,
	optedIn: boolean,
): Promise<SimpleActionResult> {
	const result = await mutate(checkoutMetadataUpdateDocument, {
		variables: {
			id: checkoutId,
			input: buildMarketingConsentMetadata(optedIn),
		},
	});

	if (!result.ok) {
		return { ok: false, error: await requestFailed(result.error) };
	}

	const errors = result.data.updateMetadata?.errors ?? [];
	if (errors.length > 0) {
		const { server: t } = await getCheckoutServerTranslations();
		return {
			ok: false,
			error: refused(errors, t("marketingSaveFailed")),
		};
	}

	return { ok: true };
}

export async function updateCheckoutShippingAddress(
	checkoutId: string,
	shippingAddress: AddressInput,
	saveAddress?: boolean,
): Promise<CheckoutActionResult> {
	const phone = await checkAddressPhone(shippingAddress);
	if (!phone.ok) return phone.result;
	const result = await mutate(checkoutShippingAddressUpdateDocument, {
		variables: {
			checkoutId,
			shippingAddress: phone.address,
			saveAddress,
			languageCode: await checkoutGraphqlLanguageCode(),
		},
	});

	if (!result.ok) {
		return { ok: false, error: await requestFailed(result.error) };
	}

	return withAutoOffer(
		checkoutId,
		await withPhoneMessage(await checkoutResult(result.data.checkoutShippingAddressUpdate)),
	);
}

export async function attachCustomerToCheckout(checkoutId: string): Promise<CheckoutActionResult> {
	const result = await mutate(checkoutCustomerAttachDocument, {
		variables: {
			checkoutId,
			languageCode: await checkoutGraphqlLanguageCode(),
		},
	});

	if (!result.ok) {
		return { ok: false, error: await requestFailed(result.error) };
	}

	return await checkoutResult(result.data.checkoutCustomerAttach);
}

export async function registerCheckoutAccount(input: {
	email: string;
	password: string;
	channel: string;
	redirectUrl: string;
}): Promise<SimpleActionResult> {
	// Confirmation emails embed this URL — reject foreign origins (phishing vector).
	if (!isAllowedRedirectUrl(input.redirectUrl)) {
		const { server: t } = await getCheckoutServerTranslations();
		console.warn(
			"Received an invalid redirection URL for password reset. " +
				"Make sure to configure NEXT_PUBLIC_STOREFRONT_URL, " +
				"see https://github.com/saleor/saleor-docs/blob/-/docs/configuration/allowed-origins.md",
			{ redirectUrl: input.redirectUrl },
		);
		return { ok: false, error: t("invalidRedirectUrl") };
	}

	const result = await rawMutation<{
		accountRegister?: {
			errors: Array<{ field?: string | null; message?: string | null; code?: string | null }>;
		};
	}>({
		query: `mutation AccountRegister($input: AccountRegisterInput!) {
			accountRegister(input: $input) {
				errors { field message code }
			}
		}`,
		variables: { input },
	});

	if (!result.ok) {
		return { ok: false, error: await requestFailed(result.error) };
	}

	const errors = result.data.accountRegister?.errors ?? [];
	if (errors.length > 0) {
		const uniqueOnly = errors.every((error) => error.code === "UNIQUE");
		if (uniqueOnly) {
			return { ok: true };
		}

		const { server: t } = await getCheckoutServerTranslations();
		logRefusal("account register", errors);
		return {
			ok: false,
			fieldErrors: errors.map(
				(error): CheckoutFieldError => ({
					field: error.field,
					message: error.field === "password" ? t("passwordTooWeak") : t("createAccountFailed"),
					code: error.code as CheckoutFieldError["code"],
				}),
			),
		};
	}

	return { ok: true };
}

type RecoverLine = { variantId: string; quantity: number };

export async function recoverOrphanedCheckout(
	channel: string,
	lines: RecoverLine[],
): Promise<CheckoutActionResult & { checkoutId?: string }> {
	const locale = await resolveCheckoutLocaleSlug();
	const createResult = await mutate(checkoutCreateDocument, {
		variables: {
			channel,
			languageCode: graphqlLanguageCodeVariables(locale).languageCode,
			metadata: await checkoutCreateContextMetadata(locale),
		},
	});

	if (!createResult.ok) {
		return { ok: false, error: await requestFailed(createResult.error) };
	}

	const created = await checkoutResult(createResult.data.checkoutCreate);
	if (!created.ok) {
		return created;
	}

	let checkout = created.checkout;

	if (lines.length > 0) {
		const linesResult = await mutate(checkoutLinesAddDocument, {
			variables: {
				checkoutId: checkout.id,
				lines,
				languageCode: await checkoutGraphqlLanguageCode(),
			},
		});

		if (!linesResult.ok) {
			return { ok: false, error: await requestFailed(linesResult.error) };
		}

		const added = await checkoutResult(linesResult.data.checkoutLinesAdd);
		if (!added.ok) {
			return added;
		}

		checkout = added.checkout;
	}

	await saveCheckoutId(channel, checkout.id);

	return { ok: true, checkout, checkoutId: checkout.id };
}

export async function detachCheckoutCustomer(checkoutId: string): Promise<void> {
	await Checkout.detachCustomer(checkoutId);
}

export async function calculateDeliveryOptions(checkoutId: string): Promise<DeliveryOptionsActionResult> {
	const result = await mutate(deliveryOptionsCalculateDocument, {
		variables: { id: checkoutId },
	});

	if (!result.ok) {
		return { ok: false, error: await requestFailed(result.error) };
	}

	const payload = result.data.deliveryOptionsCalculate;
	if (!payload) {
		const { server: t } = await getCheckoutServerTranslations();
		return { ok: false, error: t("noSaleorResponse") };
	}

	if (payload.errors?.length) {
		const { server: t } = await getCheckoutServerTranslations();
		return { ok: false, error: refused(payload.errors, t("shippingMethodsFailed")) };
	}

	// Saleor lists methods the shipping-filter webhook excluded with `active: false`. Show only
	// usable ones, and apply the delivery-area rule again with the live settings.
	const usable = (payload.deliveries ?? []).filter((delivery) => delivery.shippingMethod?.active !== false);
	const live = await fetchCheckoutOnServer(checkoutId);
	if (!live.ok || !live.checkout) return { ok: true, deliveries: usable };
	const settings = await getLiveDeliverySettings(live.checkout.channel.slug);
	// Unreadable settings: keep what Saleor returned; the check before ordering refuses anyway.
	if (!settings) return { ok: true, deliveries: usable };
	const address = deliveryAddressOf(live.checkout.shippingAddress);
	const cart = { lines: checkoutEligibilityLines(live.checkout.lines) };
	const offered = usable
		.map((delivery) => delivery.shippingMethod?.id)
		.filter((id): id is string => Boolean(id));
	return {
		ok: true,
		deliveries: usable.filter(
			(delivery) =>
				delivery.shippingMethod &&
				decideShippingMethod(settings, delivery.shippingMethod.id, address, cart, offered).allowed,
		),
	};
}

export async function updateCheckoutDeliveryMethod(
	checkoutId: string,
	deliveryMethodId: string,
): Promise<CheckoutActionResult> {
	const result = await mutate(checkoutDeliveryMethodUpdateDocument, {
		variables: {
			checkoutId,
			deliveryMethodId,
			languageCode: await checkoutGraphqlLanguageCode(),
		},
	});

	if (!result.ok) {
		return { ok: false, error: await requestFailed(result.error) };
	}

	const updated = await checkoutResult(result.data.checkoutDeliveryMethodUpdate);
	if (!updated.ok || isPickup(updated.checkout)) return updated;
	// Saleor already refused an excluded method; check again with the live settings (the webhook
	// lets everything through when it cannot be reached) and undo a choice that does not fit.
	const method = updated.checkout.delivery?.shippingMethod;
	const settings = await getLiveDeliverySettings(updated.checkout.channel.slug);
	// Area rule only here (Saleor has applied the national rule through the shipping filter); the
	// fee ↔ free twin choice is reconciled just after (withAutoOffer) and checked before ordering.
	if (
		method &&
		!decideShippingMethod(settings, method.id, deliveryAddressOf(updated.checkout.shippingAddress)).allowed
	) {
		await mutate(checkoutDeliveryMethodClearDocument, {
			variables: { checkoutId, languageCode: await checkoutGraphqlLanguageCode() },
			maxRetries: 0,
		});
		const { server: t } = await getCheckoutServerTranslations();
		return { ok: false, error: settings ? t("deliveryAreaMismatch") : t("deliveryCheckFailed") };
	}
	if (method && isQuoteMethod(settings, method.id) && updated.checkout.giftCards.length > 0) {
		const { server: t } = await getCheckoutServerTranslations();
		return { ok: false, error: t("giftCardNotForQuote") };
	}
	// « Livraison offerte » never applies to a delivery request (the fee is set later): taken off.
	const code = updated.checkout.voucherCode;
	if (method && isQuoteMethod(settings, method.id) && code && !isAutoOfferCode(code)) {
		const promotions = await getLivePromotionSettings(updated.checkout.channel.slug);
		if (!promotions || isFreeDeliveryCode(promotions, code)) {
			await mutate(checkoutRemovePromoCodeDocument, {
				variables: { checkoutId, promoCode: code, languageCode: await checkoutGraphqlLanguageCode() },
				maxRetries: 0,
			});
			const { server: t } = await getCheckoutServerTranslations();
			return { ok: false, error: t("freeDeliveryNotForQuote") };
		}
	}
	return withAutoOffer(checkoutId, updated);
}

/**
 * « Retrait » (Saleor click & collect): choose the channel's pickup point. Saleor checks that the
 * cart can be collected there and copies the point's address onto the checkout; no delivery
 * address is asked. Only the pickup point configured in Studio can be chosen.
 */
export async function selectCheckoutPickup(checkoutId: string): Promise<CheckoutActionResult> {
	const { server: t } = await getCheckoutServerTranslations();
	const live = await fetchCheckoutOnServer(checkoutId);
	if (!live.ok || !live.checkout) return { ok: false, error: t("deliveryCheckFailed") };
	const settings = await getLiveDeliverySettings(live.checkout.channel.slug);
	if (!settings) return { ok: false, error: t("deliveryCheckFailed") };
	const warehouseId = settings.pickup.warehouseId;
	if (!settings.pickup.enabled || !warehouseId) return { ok: false, error: t("pickupUnavailable") };
	const points = await liveQuery(checkoutCollectionPointsDocument, { variables: { id: checkoutId } });
	if (!points.ok) return { ok: false, error: t("deliveryCheckFailed") };
	if (!points.data.checkout?.availableCollectionPoints.some((point) => point.id === warehouseId))
		return { ok: false, error: t("pickupUnavailable") };
	const result = await mutate(checkoutDeliveryMethodUpdateDocument, {
		variables: {
			checkoutId,
			deliveryMethodId: warehouseId,
			languageCode: await checkoutGraphqlLanguageCode(),
		},
	});
	if (!result.ok) return { ok: false, error: await requestFailed(result.error) };
	return withAutoOffer(checkoutId, await checkoutResult(result.data.checkoutDeliveryMethodUpdate));
}

/** Back to home delivery: Saleor refuses an address change while a pickup point is set. */
export async function clearCheckoutPickup(checkoutId: string): Promise<CheckoutActionResult> {
	const result = await mutate(checkoutDeliveryMethodClearDocument, {
		variables: { checkoutId, languageCode: await checkoutGraphqlLanguageCode() },
	});
	if (!result.ok) return { ok: false, error: await requestFailed(result.error) };
	return withAutoOffer(checkoutId, await checkoutResult(result.data.checkoutDeliveryMethodUpdate));
}

export async function updateCheckoutBillingAddress(input: {
	checkoutId: string;
	billingAddress: AddressInput;
	saveAddress: boolean;
}): Promise<CheckoutActionResult> {
	const phone = await checkAddressPhone(input.billingAddress);
	if (!phone.ok) return phone.result;
	const result = await mutate(checkoutBillingAddressUpdateDocument, {
		variables: {
			checkoutId: input.checkoutId,
			billingAddress: phone.address,
			saveAddress: input.saveAddress,
			languageCode: await checkoutGraphqlLanguageCode(),
		},
	});

	if (!result.ok) {
		return { ok: false, error: await requestFailed(result.error) };
	}

	return withPhoneMessage(await checkoutResult(result.data.checkoutBillingAddressUpdate));
}

export async function initializePaymentGateways(
	variables: PaymentGatewaysInitializeMutationVariables,
): Promise<PaymentGatewaysInitializeActionResult> {
	if (await isManualSettlementCheckout(variables.checkoutId)) {
		const { server: t } = await getCheckoutServerTranslations();
		return { ok: false, error: t("onlinePaymentDisabled") };
	}

	const result = await mutate(paymentGatewaysInitializeDocument, {
		variables,
	});

	if (!result.ok) {
		return { ok: false, error: await requestFailed(result.error) };
	}

	const payload = result.data.paymentGatewayInitialize;
	if (!payload) {
		const { server: t } = await getCheckoutServerTranslations();
		return { ok: false, error: t("noSaleorResponse") };
	}

	if (payload.errors?.length) {
		const { server: t } = await getCheckoutServerTranslations();
		return { ok: false, error: refused(payload.errors, t("gatewayInitFailed")) };
	}

	return { ok: true, data: payload };
}

export async function initializeCheckoutTransaction(
	variables: TransactionInitializeMutationVariables,
): Promise<TransactionInitializeActionResult> {
	const { server: t } = await getCheckoutServerTranslations();

	// Manual settlement: no gateway may register a transaction — in particular the Dummy
	// gateway must never simulate a payment on a real customer order.
	if (await isManualSettlementCheckout(variables.checkoutId)) {
		return { ok: false, error: t("onlinePaymentDisabled") };
	}

	const dummyGuardError = getDummyPaymentGuardError(variables.paymentGateway?.id);
	if (dummyGuardError) {
		return { ok: false, error: t("dummyNotAllowed") };
	}

	const stripeGuardError = getStripePaymentGuardError(variables.paymentGateway?.id);
	if (stripeGuardError) {
		return { ok: false, error: t("stripeNotEnabled") };
	}

	// Defense in depth: never trust the client-supplied amount. Saleor re-validates
	// coverage at checkoutComplete, but rejecting here avoids authorizing a wrong amount.
	if (typeof variables.amount === "number") {
		const live = await fetchCheckoutOnServer(variables.checkoutId);
		if (!live.ok || !live.checkout) {
			return { ok: false, error: t("totalVerifyFailed") };
		}

		const liveAmount = getCheckoutPayAmount(live.checkout);
		if (liveAmount === null || hasMaterialCheckoutTotalChange(liveAmount, variables.amount)) {
			return {
				ok: false,
				error: t("totalChanged"),
			};
		}
	}

	const result = await mutate(transactionInitializeDocument, {
		variables,
	});

	if (!result.ok) {
		return { ok: false, error: await requestFailed(result.error) };
	}

	const payload = result.data.transactionInitialize;
	if (!payload) {
		return { ok: false, error: t("noSaleorResponse") };
	}

	if (payload.errors?.length) {
		return { ok: false, error: refused(payload.errors, t("paymentInitFailed")) };
	}

	return { ok: true, data: payload };
}

export async function processCheckoutTransaction(
	variables: TransactionProcessMutationVariables,
): Promise<TransactionProcessActionResult> {
	// Mirror the initialize guards: when every integrated gateway is disabled for this
	// environment, a direct call to this action must not drive transactions either.
	// Forks adding gateways should extend this check alongside the initialize guards.
	if (!isStripePaymentEnabled() && !isDummyPaymentAllowed()) {
		const { server: t } = await getCheckoutServerTranslations();
		return { ok: false, error: t("paymentsDisabled") };
	}

	const result = await mutate(transactionProcessDocument, {
		variables,
	});

	if (!result.ok) {
		return { ok: false, error: await requestFailed(result.error) };
	}

	const payload = result.data.transactionProcess;
	if (!payload) {
		const { server: t } = await getCheckoutServerTranslations();
		return { ok: false, error: t("noSaleorResponse") };
	}

	if (payload.errors?.length) {
		const { server: t } = await getCheckoutServerTranslations();
		return { ok: false, error: refused(payload.errors, t("paymentProcessFailed")) };
	}

	return { ok: true, data: payload };
}

/** checkoutComplete errors that mean a line can no longer be ordered (Saleor 3.23 codes). */
const ORDER_LINE_UNAVAILABLE_CODES: ReadonlySet<string> = new Set([
	"INSUFFICIENT_STOCK",
	"UNAVAILABLE_VARIANT_IN_CHANNEL",
	"PRODUCT_NOT_PUBLISHED",
	"PRODUCT_UNAVAILABLE_FOR_PURCHASE",
]);

const GIFT_CARD_PROBLEM_MESSAGES: Record<
	GiftCardCheckoutProblem,
	"giftCardMixed" | "giftCardNoPromo" | "giftCardNoGiftCard" | "giftCardDiscounted"
> = {
	mixed: "giftCardMixed",
	"promo-code": "giftCardNoPromo",
	"gift-card": "giftCardNoGiftCard",
	discounted: "giftCardDiscounted",
};

/**
 * Before an order is created: a gift card is bought on its own, with no code, promotion or other
 * gift card (see `@/lib/gift-cards/rules`). Returns the order markers to record: they are always
 * written (empty when not applicable), so a value a customer wrote on the checkout never survives.
 */
async function guardGiftCardsBeforeCompletion(
	checkoutId: string,
): Promise<
	| { ok: true; markers: { key: string; value: string }[]; nothingToPay: boolean }
	| { ok: false; error: string }
> {
	const { server: t } = await getCheckoutServerTranslations();
	const live = await fetchCheckoutOnServer(checkoutId);
	if (!live.ok || !live.checkout) return { ok: false, error: t("serviceUnavailable") };
	const checkout = live.checkout;
	const problem = giftCardCheckoutProblem(checkout);
	if (problem) return { ok: false, error: t(GIFT_CARD_PROBLEM_MESSAGES[problem]) };
	const currency = checkout.totalPrice?.gross.currency ?? "XOF";
	const used =
		checkout.giftCards.length > 0
			? giftCardCoverage({
					lineTotals: checkout.lines.map((line) => line.totalPrice?.gross.amount ?? 0),
					shipping: checkout.shippingPrice?.gross.amount ?? 0,
					total: checkout.totalPrice?.gross.amount ?? 0,
				})
			: 0;
	return {
		ok: true,
		// Fully paid by gift cards: Saleor records the order as paid; no payment instructions.
		nothingToPay: (checkout.totalPrice?.gross.amount ?? 0) <= 0.0005 && checkout.giftCards.length > 0,
		markers: [
			{ key: GIFT_CARD_METADATA_KEYS.order, value: cartComposition(checkout.lines).giftCardsOnly ? "1" : "" },
			{
				key: GIFT_CARD_METADATA_KEYS.usedLabel,
				value: used > 0 ? formatEmailMoney({ amount: used, currency }) : "",
			},
			{ key: GIFT_CARD_METADATA_KEYS.usedAmount, value: used > 0 ? String(used) : "" },
		],
	};
}

/**
 * The discount as the customer saw it, for the order's pages and e-mails: an automatic offer's
 * merchant name (never its code) or the code the customer typed. A « Livraison offerte » code on a
 * delivery request is refused here too.
 */
async function discountNameForOrder(
	checkoutId: string,
	offer: AutoOfferOutcome,
	quote: boolean,
): Promise<{ ok: true; value: string } | { ok: false; error: string }> {
	const { server: t } = await getCheckoutServerTranslations();
	const live = await fetchCheckoutOnServer(checkoutId);
	if (!live.ok || !live.checkout) return { ok: false, error: t("serviceUnavailable") };
	const code = live.checkout.voucherCode;
	if (!code) return { ok: true, value: "" };
	if (isAutoOfferCode(code))
		return { ok: true, value: offer.offer?.name ?? live.checkout.discountName ?? "" };
	if (quote) {
		const promotions = await getLivePromotionSettings(live.checkout.channel.slug);
		if (!promotions || isFreeDeliveryCode(promotions, code))
			return { ok: false, error: t("freeDeliveryNotForQuote") };
	}
	return { ok: true, value: `Code ${code}` };
}

export async function runCheckoutComplete(checkoutId: string): Promise<CheckoutCompleteActionResult> {
	// « Offre sur le panier »: everything is checked again right before ordering. Should the offer
	// change at this last moment (it started, ended, or no longer fits), nothing is ordered: the
	// customer sees the new total first.
	const offer = await syncAutoOffer(checkoutId).catch(() => null);
	if (!offer || offer.status === "unavailable") {
		const { server: t } = await getCheckoutServerTranslations();
		return { ok: false, error: t("serviceUnavailable") };
	}
	if (offer.status === "applied" || offer.status === "removed") {
		const { server: t } = await getCheckoutServerTranslations();
		return { ok: false, error: t("offerChanged") };
	}
	const giftCards = await guardGiftCardsBeforeCompletion(checkoutId);
	if (!giftCards.ok) return { ok: false, error: giftCards.error };
	const delivery = await guardDeliveryBeforeCompletion(checkoutId);
	if (!delivery.ok) return { ok: false, error: delivery.error };
	const discountName = await discountNameForOrder(checkoutId, offer, delivery.quote);
	if (!discountName.ok) return { ok: false, error: discountName.error };
	// The e-mail templates read these (« Carte cadeau » line, gift card order wording, the discount
	// as the customer saw it); Saleor builds the « Commande reçue » e-mail inside checkoutComplete,
	// so they are written first.
	const marked = await mutate(checkoutMetadataUpdateDocument, {
		variables: {
			id: checkoutId,
			input: [...giftCards.markers, { key: DISCOUNT_NAME_METADATA_KEY, value: discountName.value }],
		},
		maxRetries: 0,
	});
	if (!marked.ok || (marked.data.updateMetadata?.errors?.length ?? 0) > 0) {
		// Without them a gift card order could receive delivery wording: nothing is created.
		console.warn("[gift-cards] could not record the gift card markers", checkoutId);
		const { server: t } = await getCheckoutServerTranslations();
		return { ok: false, error: t("serviceUnavailable") };
	}
	if (delivery.snapshot.length > 0) {
		// Saleor copies checkout metadata onto the order: the area, delay and pickup texts as they
		// were when the customer ordered (Studio's area check and the confirmation page read them).
		const tagged = await mutate(checkoutMetadataUpdateDocument, {
			variables: { id: checkoutId, input: delivery.snapshot },
			maxRetries: 0,
		});
		if (!tagged.ok || (tagged.data.updateMetadata?.errors?.length ?? 0) > 0) {
			console.warn("[delivery] could not record the delivery snapshot", checkoutId);
		}
	}
	const completion = await loadCheckoutForCompletion(checkoutId);
	const manualCheckout = completion?.manual ?? null;
	const manualSettlement = manualCheckout !== null;

	// Before complete — Saleor copies checkout (and line) public metadata onto the order.
	await enrichCheckoutCommerceContext(checkoutId);
	if (giftCards.nothingToPay) {
		// Nothing left to pay (gift cards cover the order): no settlement tag, and a value a customer
		// wrote on the checkout is cleared (checkout metadata is customer-writable).
		// The e-mails still print French totals: the total labels are written, the payment details blanked.
		const snapshot = manualCheckout
			? buildSettlementEmailSnapshot(manualCheckout.settlement, manualCheckout.totals)
			: [];
		const totals = new Set<string>([
			SETTLEMENT_EMAIL_METADATA_KEYS.totalLabel,
			SETTLEMENT_EMAIL_METADATA_KEYS.subtotalLabel,
			SETTLEMENT_EMAIL_METADATA_KEYS.shippingLabel,
			SETTLEMENT_EMAIL_METADATA_KEYS.discountLabel,
		]);
		await mutate(checkoutMetadataUpdateDocument, {
			variables: {
				id: checkoutId,
				input: [
					{ key: SETTLEMENT_METADATA_KEY, value: "" },
					...snapshot.map((entry) => (totals.has(entry.key) ? entry : { key: entry.key, value: "" })),
				],
			},
			maxRetries: 0,
		});
	} else if (manualCheckout && !delivery.quote) {
		await tagManualSettlementCheckout(checkoutId, manualCheckout);
	} else if (delivery.quote) {
		// Delivery request: no payment instructions until Studio confirms the agreed fee. Only the
		// formatted totals are written (the e-mail shows the items and « À confirmer »); the
		// settlement tag and the payment numbers are cleared (checkout metadata is customer-writable).
		const snapshot = manualCheckout
			? buildSettlementEmailSnapshot(manualCheckout.settlement, manualCheckout.totals)
			: [];
		const labels = new Set<string>([
			SETTLEMENT_EMAIL_METADATA_KEYS.totalLabel,
			SETTLEMENT_EMAIL_METADATA_KEYS.subtotalLabel,
			SETTLEMENT_EMAIL_METADATA_KEYS.discountLabel,
		]);
		await mutate(checkoutMetadataUpdateDocument, {
			variables: {
				id: checkoutId,
				input: [
					{ key: SETTLEMENT_METADATA_KEY, value: "" },
					...snapshot.map((entry) => (labels.has(entry.key) ? entry : { key: entry.key, value: "" })),
				],
			},
			maxRetries: 0,
		});
	}
	if (completion) {
		await labelCheckoutLinesForEmails(completion.checkout.lines);
	}

	const result = await mutate(checkoutCompleteDocument, {
		variables: { checkoutId },
	});

	if (!result.ok) {
		return { ok: false, error: await requestFailed(result.error) };
	}

	const payload = result.data.checkoutComplete;
	if (!payload) {
		const { server: t } = await getCheckoutServerTranslations();
		return { ok: false, error: t("noSaleorResponse") };
	}

	if (payload.errors?.length) {
		const { server: t } = await getCheckoutServerTranslations();
		// Completion runs after the payment (or for a free order, instead of one). A line that
		// sold out or became unavailable in between leaves a paid shopper without an order:
		// say so plainly instead of Saleor's raw text, and do not suggest paying again.
		const itemUnavailable = payload.errors.some((error) =>
			error.code ? ORDER_LINE_UNAVAILABLE_CODES.has(error.code) : false,
		);
		// Manual settlement needs the channel's `allowUnpaidOrders`; without it Saleor
		// refuses an order with no payment. Nothing was created — say so plainly.
		const unpaidRefused =
			manualSettlement && payload.errors.some((error) => error.code === "CHECKOUT_NOT_FULLY_PAID");
		return {
			ok: false,
			error: itemUnavailable
				? manualSettlement
					? t("manualOrderNotPlacedItemUnavailable")
					: t("orderNotPlacedItemUnavailable")
				: unpaidRefused
					? t("unpaidOrdersNotEnabled")
					: refused(payload.errors, t("completeOrderFailed")),
			fieldErrors: customerFieldErrors(payload.errors, (await checkoutResultCopy()).fields),
		};
	}

	const orderId = payload.order?.id;
	if (!orderId) {
		const { server: t } = await getCheckoutServerTranslations();
		return {
			ok: false,
			error: t("orderCreateFailed"),
		};
	}

	// Return orderViewToken for client `navigateToOrderConfirmation()` — do not `redirect()` here (see
	// navigate-to-order.ts). Cookie clear runs in `after()` so the client can leave
	// `/checkout?checkout=…` first; RootViews keeps PaymentCompletingScreen up meanwhile.
	// No cache invalidation: cart chrome is a cookie-gated dynamic hole, the client
	// hard-navigates to order confirmation, and other tabs sync via bumpChromeVersion()
	// in navigateToOrderConfirmation().
	// The order now exists in Saleor. If the order-view secret is missing (misconfigured
	// production), signing throws — failing here would show an error for a placed order and
	// every retry would hit it again. Fall back to the Saleor-id landing instead: the
	// existing redacted view + e-mail step-up, no access is widened.
	let orderViewToken: string;
	try {
		orderViewToken = signOrderViewToken(orderId);
		await setOrderViewCookie(orderViewToken);
	} catch (error) {
		console.error(
			"[checkout] order placed but order-view token could not be signed — set ORDER_VIEW_SECRET",
			error,
		);
		orderViewToken = orderId;
	}

	const order = payload.order;
	emitCommerceEvent({
		name: "checkout_completed",
		channel: order?.channel?.slug ?? "",
		value: order?.total?.gross?.amount ?? 0,
		currency: order?.total?.gross?.currency ?? "",
		transactionId: orderId,
	});

	after(async () => {
		await Checkout.clearCheckoutCookieByValue(checkoutId);
	});

	return { ok: true, orderId, orderNumber: order?.number ?? null, orderViewToken };
}

export async function getAddressValidationRules(
	countryCode: CountryCode,
): Promise<AddressValidationRulesActionResult> {
	const result = await liveQuery(addressValidationRulesDocument, {
		variables: { countryCode },
	});

	if (!result.ok) {
		return { ok: false, error: await requestFailed(result.error) };
	}

	if (!result.data.addressValidationRules) {
		const { server: t } = await getCheckoutServerTranslations();
		return { ok: false, error: t("validationRulesUnavailable") };
	}

	return { ok: true, rules: result.data.addressValidationRules };
}

export async function removeCheckoutLines(
	checkoutId: string,
	lineIds: string[],
): Promise<CheckoutActionResult> {
	const result = await mutate(checkoutLinesDeleteDocument, {
		variables: {
			checkoutId,
			lineIds,
			languageCode: await checkoutGraphqlLanguageCode(),
		},
	});

	if (!result.ok) {
		return { ok: false, error: await requestFailed(result.error) };
	}

	return withAutoOffer(checkoutId, await checkoutResult(result.data.checkoutLinesDelete));
}

export async function applyCheckoutPromoCode(
	checkoutId: string,
	promoCode: string,
): Promise<CheckoutActionResult> {
	// An automatic offer's hidden code is never accepted from the customer.
	if (isAutoOfferCode(promoCode)) {
		const { server: t } = await getCheckoutServerTranslations();
		return { ok: false, error: t("promoCodeInvalid") };
	}
	// A gift card is paid only by Wave or Orange Money: no code and no other gift card on it.
	const current = await fetchCheckoutOnServer(checkoutId);
	if (current.ok && current.checkout && cartComposition(current.checkout.lines).giftCards > 0) {
		const { server: t } = await getCheckoutServerTranslations();
		return { ok: false, error: t("giftCardNoPromo") };
	}
	// « Livraison offerte »: Saleor accepts it only once a delivery method is chosen — say so plainly
	// rather than « not valid for this cart ».
	const currentMethod = current.ok ? current.checkout?.delivery?.shippingMethod : null;
	if (current.ok && current.checkout?.isShippingRequired && !currentMethod && !isPickup(current.checkout)) {
		const promotions = await getLivePromotionSettings(current.checkout.channel.slug);
		if (promotions && isFreeDeliveryCode(promotions, promoCode)) {
			const { server: t } = await getCheckoutServerTranslations();
			return { ok: false, error: t("freeDeliveryNeedsMethod") };
		}
	}
	// « Livraison offerte » is refused on a delivery request (the fee is not known yet).
	if (current.ok && current.checkout && currentMethod) {
		const delivery = await getLiveDeliverySettings(current.checkout.channel.slug);
		if (isQuoteMethod(delivery, currentMethod.id)) {
			const promotions = await getLivePromotionSettings(current.checkout.channel.slug);
			if (!promotions || isFreeDeliveryCode(promotions, promoCode)) {
				const { server: t } = await getCheckoutServerTranslations();
				return { ok: false, error: t("freeDeliveryNotForQuote") };
			}
		}
	}
	// The offer this code would replace (shown to the customer with the new discount and total).
	const replacedOffer =
		current.ok && current.checkout && isAutoOfferCode(current.checkout.voucherCode)
			? (current.checkout.discountName ?? null)
			: null;
	const result = await mutate(checkoutAddPromoCodeDocument, {
		variables: {
			checkoutId,
			promoCode,
			languageCode: await checkoutGraphqlLanguageCode(),
		},
	});

	if (!result.ok) {
		return { ok: false, error: await requestFailed(result.error) };
	}

	const added = await checkoutResult(result.data.checkoutAddPromoCode);
	// Gift cards are refused on a delivery request (the fee is not known yet): take it back off.
	if (added.ok && added.checkout.giftCards.length > 0) {
		const method = added.checkout.delivery?.shippingMethod;
		const settings = method ? await getLiveDeliverySettings(added.checkout.channel.slug) : null;
		if (method && isQuoteMethod(settings, method.id)) {
			// Best effort: if the removal fails, the check before ordering still refuses.
			await mutate(checkoutRemovePromoCodeDocument, {
				variables: { checkoutId, promoCode, languageCode: await checkoutGraphqlLanguageCode() },
				maxRetries: 0,
			});
			const { server: t } = await getCheckoutServerTranslations();
			return { ok: false, error: t("giftCardNotForQuote") };
		}
	}
	if (added.ok && replacedOffer && added.checkout.voucherCode && !isAutoOfferCode(added.checkout.voucherCode))
		return { ...added, offerNotice: { kind: "replaced", name: replacedOffer } };
	return added;
}

export async function removeCheckoutPromoCode(
	checkoutId: string,
	promoCode: string,
): Promise<CheckoutActionResult> {
	// Only customer codes are removable; an automatic offer follows the cart.
	if (isAutoOfferCode(promoCode)) {
		const { server: t } = await getCheckoutServerTranslations();
		return { ok: false, error: t("promoCodeInvalid") };
	}
	const result = await mutate(checkoutRemovePromoCodeDocument, {
		variables: {
			checkoutId,
			promoCode,
			languageCode: await checkoutGraphqlLanguageCode(),
		},
	});

	if (!result.ok) {
		return { ok: false, error: await requestFailed(result.error) };
	}

	const removed = await checkoutResult(result.data.checkoutRemovePromoCode);
	if (!removed.ok) return removed;
	// The customer's code is gone: the best automatic offer applies again, and the customer is told.
	const outcome = await syncAutoOffer(checkoutId).catch(() => null);
	if (outcome?.status !== "applied" || !outcome.offer) return removed;
	const fresh = await fetchCheckoutOnServer(checkoutId);
	if (!fresh.ok || !fresh.checkout) return removed;
	return { ok: true, checkout: fresh.checkout, offerNotice: { kind: "restored", name: outcome.offer.name } };
}

/** Takes a gift card off the checkout by its id: the customer only ever sees its last 4 characters. */
export async function removeCheckoutGiftCard(
	checkoutId: string,
	giftCardId: string,
): Promise<CheckoutActionResult> {
	const result = await mutate(checkoutRemovePromoCodeDocument, {
		variables: {
			checkoutId,
			promoCodeId: giftCardId,
			languageCode: await checkoutGraphqlLanguageCode(),
		},
	});

	if (!result.ok) {
		return { ok: false, error: await requestFailed(result.error) };
	}

	return await checkoutResult(result.data.checkoutRemovePromoCode);
}

export async function requestCheckoutPasswordReset(input: {
	email: string;
	channel: string;
	redirectUrl: string;
}): Promise<SimpleActionResult> {
	// Reset emails embed this URL — reject foreign origins (phishing vector).
	if (!isAllowedRedirectUrl(input.redirectUrl)) {
		const { server: t } = await getCheckoutServerTranslations();
		console.warn(
			"Received an invalid redirection URL for password reset. " +
				"Make sure to configure NEXT_PUBLIC_STOREFRONT_URL, " +
				"see https://github.com/saleor/saleor-docs/blob/-/docs/configuration/allowed-origins.md",
			{ redirectUrl: input.redirectUrl },
		);
		return { ok: false, error: t("invalidRedirectUrl") };
	}

	const result = await rawMutation<RequestPasswordResetMutation>({
		query: requestPasswordResetDocument.toString(),
		variables: input,
	});

	if (!result.ok) {
		return { ok: false, error: await requestFailed(result.error) };
	}

	// Swallow Saleor validation errors (e.g. unknown email) — same anti-enumeration
	// posture as POST /api/auth/reset-password.
	const errors = result.data.requestPasswordReset?.errors ?? [];
	if (errors.length > 0) {
		console.error("Checkout password reset validation errors");
	}

	return { ok: true };
}

export async function setUserDefaultAddress(
	addressId: string,
	type: AddressTypeEnum,
): Promise<SimpleActionResult> {
	const result = await mutate(userSetDefaultAddressDocument, {
		variables: { id: addressId, type },
	});

	if (!result.ok) {
		return { ok: false, error: await requestFailed(result.error) };
	}

	const errors = result.data.accountSetDefaultAddress?.errors ?? [];
	if (errors.length > 0) {
		const { server: t } = await getCheckoutServerTranslations();
		return { ok: false, error: refused(errors, t("setDefaultAddressFailed")) };
	}

	return { ok: true };
}
