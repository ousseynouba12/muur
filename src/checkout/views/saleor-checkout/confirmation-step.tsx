"use client";

import { useCallback, useEffect, useMemo, useState, type FC } from "react";
import { AlertTriangle, ChevronLeft, Gift, Smartphone } from "lucide-react";
import { cartComposition, giftCardCoverage } from "@/lib/gift-cards/rules";
import { isAutoOfferCode } from "@/lib/promotions/auto-offers";
import { currencyDigits, linesBeforeOrderDiscount } from "@/lib/promotions/display";
import { useTranslations } from "next-intl";
import { Button } from "@/ui/components/ui/button";
import { type AddressFragment, type CheckoutFragment } from "@/checkout/graphql";
import { BillingAddressSection, PaymentError, type BillingAddressData } from "@/checkout/components/payment";
import { useIsQuoteDelivery, useNationalFreeRequest } from "@/checkout/providers/checkout-delivery";
import { useAvailableShippingCountries } from "@/checkout/hooks/use-available-shipping-countries";
import { useCheckoutPayment } from "@/checkout/hooks/use-checkout-payment";
import { useCheckoutStepNumber } from "@/checkout/hooks/use-checkout-steps";
import { useSyncCheckoutRouterUrl } from "@/checkout/hooks/use-sync-checkout-router-url";
import { useUser } from "@/checkout/hooks/use-user";
import { consumePaymentCompletionError } from "@/checkout/lib/payment/checkout-payment-completion";
import { formatMoneyWithFallback, getFormattedMoney } from "@/checkout/lib/utils/money";
import { useCheckoutAvailability } from "@/checkout/providers/checkout-availability";
import { LoadingSpinner } from "@/checkout/ui-kit/loading-spinner";
import { useManualSettlement } from "@/lib/manual-settlement";
import { pickTranslatedName } from "@/lib/saleor-translations";
import { variantDisplayName } from "@/lib/variant-name";
import {
	CheckoutSummaryContext,
	buildPaymentSummaryRows,
	useCheckoutSummaryLabels,
} from "./checkout-summary-context";
import { MobileStickyAction } from "./mobile-sticky-action";
import { PaymentBrandLogo } from "@/ui/components/settlement/payment-brand-logo";

interface ConfirmationStepProps {
	checkout: CheckoutFragment;
	onBack: () => void;
	onGoToInformation?: () => void;
	onPaymentBusyChange?: (busy: boolean) => void;
}

/**
 * Final checkout step for **manual settlement** (replaces the payment step).
 *
 * Review → "Confirmer ma commande" → Saleor `checkoutComplete` creates a real, unpaid
 * order. No gateway, no card form, no transaction. The shared `useCheckoutPayment`
 * pipeline still runs: billing address update, live total refresh + price-change
 * notice, stock/delivery validation, single-flight submit.
 */
export const ConfirmationStep: FC<ConfirmationStepProps> = ({
	checkout,
	onBack,
	onGoToInformation,
	onPaymentBusyChange,
}) => {
	useSyncCheckoutRouterUrl();
	const { availabilityIssue } = useCheckoutAvailability();
	const settlement = useManualSettlement();
	const { user, authenticated } = useUser();
	const t = useTranslations("checkout.settlement");
	const tActions = useTranslations("checkout.actions");
	const tPayment = useTranslations("checkout.payment");
	const tSummary = useTranslations("checkout.summary");
	const tPromo = useTranslations("checkout.promo");
	const tCommon = useTranslations("account.common");

	const isShippingRequired = checkout.isShippingRequired;
	const confirmationStep = useCheckoutStepNumber("PAYMENT", isShippingRequired);
	// Pickup: Saleor's shipping address is the pickup point — the customer's own details are
	// asked as the billing address (« Vos coordonnées »), never copied from the pickup point.
	const isPickup = checkout.deliveryMethod?.__typename === "Warehouse";
	const shippingAddress = isPickup ? null : checkout.shippingAddress;
	const hasShippingAddress = !!shippingAddress;
	const tDelivery = useTranslations("checkout.delivery");
	// Delivery request: the fee is confirmed later by the shop, then the payment instructions.
	const isQuote = useIsQuoteDelivery(checkout.delivery?.shippingMethod?.id);
	// Unlisted locality whose cart qualifies for the national free delivery (still confirmed by the shop).
	const offeredRequest = useNationalFreeRequest(checkout.lines, isQuote);
	// Gift card purchase (digital): sent by e-mail once the payment is confirmed.
	const giftCardsOnly = cartComposition(checkout.lines).giftCardsOnly;
	const tGiftCard = useTranslations("checkout.giftCard");
	const giftCardAmount =
		checkout.giftCards.length > 0
			? giftCardCoverage({
					lineTotals: checkout.lines.map((line) => line.totalPrice?.gross?.amount ?? 0),
					shipping: checkout.shippingPrice?.gross?.amount ?? 0,
					total: checkout.totalPrice?.gross?.amount ?? 0,
				})
			: 0;
	const { resolveBlankCountry } = useAvailableShippingCountries();
	const defaultBillingCountry = resolveBlankCountry(
		checkout.billingAddress?.country?.code ?? checkout.shippingAddress?.country?.code,
	);

	// Saleor requires a billing address to complete a checkout and to mark the order as
	// paid later — default to the delivery address so most customers never see the form.
	const [sameAsBilling, setSameAsBilling] = useState(isShippingRequired && hasShippingAddress);
	const [billingData, setBillingData] = useState<BillingAddressData>(() => ({
		countryCode: defaultBillingCountry,
		formData: {
			firstName: checkout.billingAddress?.firstName || "",
			lastName: checkout.billingAddress?.lastName || "",
			streetAddress1: checkout.billingAddress?.streetAddress1 || "",
			streetAddress2: checkout.billingAddress?.streetAddress2 || "",
			companyName: checkout.billingAddress?.companyName || "",
			city: checkout.billingAddress?.city || "",
			postalCode: checkout.billingAddress?.postalCode || "",
			countryArea: checkout.billingAddress?.countryArea || "",
			phone: checkout.billingAddress?.phone || "",
		},
	}));

	const { submit, errors, setPaymentError, priceChangeNotice, isLoading } = useCheckoutPayment({
		checkout,
		billingData,
		sameAsBilling,
		hasShippingAddress,
		shippingAddress,
		userAddresses: user?.addresses,
		authenticated,
		manualSettlement: true,
	});

	useEffect(() => {
		const stashedError = consumePaymentCompletionError();
		if (stashedError) {
			setPaymentError(stashedError);
		}
	}, [setPaymentError]);

	useEffect(() => {
		onPaymentBusyChange?.(isLoading);
	}, [isLoading, onPaymentBusyChange]);

	useEffect(() => () => onPaymentBusyChange?.(false), [onPaymentBusyChange]);

	const handleBillingDataChange = useCallback((data: BillingAddressData) => setBillingData(data), []);

	const summaryLabels = useCheckoutSummaryLabels();
	const summaryRows = useMemo(
		() =>
			buildPaymentSummaryRows(
				checkout,
				offeredRequest ? { ...summaryLabels, quotePrice: tDelivery("quoteOfferedTitle") } : summaryLabels,
			),
		[checkout, summaryLabels, offeredRequest, tDelivery],
	);

	const handleGoToStep = (step: number) => {
		if (step === 1 && onGoToInformation) onGoToInformation();
		else if (step === 2) onBack();
	};

	const billingFieldErrors = useMemo(() => {
		const { payment: _payment, billing: _billing, ...fieldErrors } = errors;
		return fieldErrors;
	}, [errors]);

	const hasInvalidDelivery = checkout.problems?.some(
		(p) => p.__typename === "CheckoutProblemDeliveryMethodInvalid",
	);
	const isDisabled = isLoading || hasInvalidDelivery || Boolean(availabilityIssue);

	const total = checkout.totalPrice?.gross;
	const totalStr = formatMoneyWithFallback(total);
	const shippingSelected = Boolean(checkout.delivery?.shippingMethod);
	const shippingAmount = checkout.shippingPrice?.gross;
	const discount = checkout.discount?.amount ? checkout.discount : null;
	// Whole-order code or automatic offer: Saleor's lines and subtotal are already net of it; the
	// recap shows them before it, then the discount, so the rows add up.
	const recapCurrency = checkout.totalPrice?.gross?.currency ?? "XOF";
	const grossLineTotals = linesBeforeOrderDiscount(
		checkout.lines.map((line) => line.totalPrice?.gross?.amount ?? 0),
		discount?.amount ?? 0,
		currencyDigits(recapCurrency),
	);
	const discountLabel = isAutoOfferCode(checkout.voucherCode)
		? tPromo("autoOffer", { name: checkout.translatedDiscountName || checkout.discountName || "" })
		: checkout.voucherCode
			? tPromo("codeLabel", { code: checkout.voucherCode })
			: checkout.discountName || tSummary("discount");
	const buttonText = isLoading
		? tActions("confirmingOrder")
		: isQuote
			? tDelivery("quoteSubmit")
			: tActions("confirmOrder");

	return (
		<form className="space-y-8" onSubmit={submit} noValidate>
			{priceChangeNotice ? (
				<div className="flex items-start gap-3 rounded-card bg-rose-mist p-4" role="status">
					<AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-hibiscus" aria-hidden="true" />
					<div>
						<p className="font-medium text-foreground">{tPayment("totalUpdatedTitle")}</p>
						<p className="mt-1 text-sm text-muted-foreground">
							{tPayment("totalUpdatedBody", {
								previous: getFormattedMoney({
									amount: priceChangeNotice.previousAmount,
									currency: priceChangeNotice.currency,
								}),
								next: getFormattedMoney({
									amount: priceChangeNotice.newAmount,
									currency: priceChangeNotice.currency,
								}),
							})}
						</p>
					</div>
				</div>
			) : null}

			<section aria-labelledby="confirmation-review-title" className="space-y-3">
				<h2 id="confirmation-review-title" className="font-display text-h3 text-foreground">
					{t("reviewTitle")}
				</h2>
				<CheckoutSummaryContext
					checkout={checkout}
					rows={summaryRows}
					onGoToStep={isLoading ? undefined : handleGoToStep}
				/>
			</section>

			{hasInvalidDelivery ? (
				<div className="flex items-start gap-3 rounded-card bg-rose-mist p-4" role="alert">
					<AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-hibiscus" aria-hidden="true" />
					<div>
						<p className="font-medium text-foreground">{tPayment("deliveryInvalidTitle")}</p>
						<p className="mt-1 text-sm text-muted-foreground">{tPayment("deliveryInvalidBody")}</p>
					</div>
				</div>
			) : null}

			<section aria-labelledby="confirmation-recap-title" className="rounded-card bg-card p-5">
				<h2 id="confirmation-recap-title" className="text-sm font-semibold text-foreground">
					{tSummary("title")}
				</h2>
				<ul className="mt-3 divide-y divide-border text-sm">
					{checkout.lines.map((line, lineIndex) => {
						const name = line.variant?.product ? pickTranslatedName(line.variant.product) : "";
						// Saleor falls back to the variant's global ID for unnamed variants — never show it.
						const variant = line.variant
							? variantDisplayName({ id: line.variant.id, name: pickTranslatedName(line.variant) })
							: null;
						return (
							<li key={line.id} className="flex items-start justify-between gap-4 py-2.5">
								<span className="min-w-0">
									<span className="block font-medium text-foreground">
										{name || tSummary("productFallback")}
									</span>
									<span className="block text-xs text-muted-foreground">
										{[variant && variant !== name ? variant : null, tCommon("qty", { count: line.quantity })]
											.filter(Boolean)
											.join(" · ")}
									</span>
								</span>
								<span className="shrink-0 tabular-nums">
									{formatMoneyWithFallback(
										line.totalPrice?.gross
											? {
													...line.totalPrice.gross,
													amount: grossLineTotals[lineIndex] ?? line.totalPrice.gross.amount,
												}
											: line.totalPrice?.gross,
									)}
								</span>
							</li>
						);
					})}
				</ul>
				<dl className="mt-3 space-y-1.5 border-t border-border pt-3 text-sm tabular-nums">
					<div className="flex justify-between">
						<dt className="text-muted-foreground">
							{isQuote ? tSummary("itemsSubtotal") : tSummary("subtotal")}
						</dt>
						<dd>
							{formatMoneyWithFallback(
								checkout.subtotalPrice?.gross
									? {
											...checkout.subtotalPrice.gross,
											amount: checkout.subtotalPrice.gross.amount + (discount?.amount ?? 0),
										}
									: checkout.subtotalPrice?.gross,
							)}
						</dd>
					</div>
					{discount ? (
						<div className="flex justify-between text-hibiscus">
							<dt data-testid="confirmation-discount-label">{discountLabel}</dt>
							<dd>{getFormattedMoney(discount, true)}</dd>
						</div>
					) : null}
					{giftCardAmount > 0 ? (
						<div className="flex justify-between" data-testid="confirmation-gift-card">
							<dt className="text-muted-foreground">{tSummary("giftCard")}</dt>
							<dd>
								-
								{formatMoneyWithFallback({
									amount: giftCardAmount,
									currency: checkout.totalPrice?.gross?.currency ?? "XOF",
								})}
							</dd>
						</div>
					) : null}
					{isShippingRequired ? (
						<div className="flex justify-between">
							<dt className="text-muted-foreground">{tSummary("shipping")}</dt>
							<dd>
								{isQuote
									? offeredRequest
										? tSummary("shippingOffered")
										: tSummary("shippingQuote")
									: shippingSelected
										? shippingAmount?.amount === 0
											? tSummary("shippingOffered")
											: formatMoneyWithFallback(shippingAmount)
										: tSummary("shippingPending")}
							</dd>
						</div>
					) : null}
					<div className="flex items-baseline justify-between border-t border-border pt-3">
						<dt className="text-base font-semibold text-foreground">
							{isQuote ? tSummary("itemsTotal") : tSummary("total")}
						</dt>
						<dd className="text-lg font-semibold text-foreground">{totalStr}</dd>
					</div>
					{isQuote ? (
						<p className="text-sm text-muted-foreground">
							{offeredRequest ? tSummary("finalAmountOffered") : tSummary("finalAmountPending")}
						</p>
					) : null}
				</dl>
			</section>

			{giftCardsOnly ? (
				<section
					aria-labelledby="gift-card-title"
					data-testid="gift-card-notice"
					className="rounded-card border border-border bg-card p-5"
				>
					<div className="flex items-start gap-3">
						<span className="mt-0.5 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-rose-mist text-hibiscus">
							<Gift className="h-4 w-4" aria-hidden="true" />
						</span>
						<div className="min-w-0 space-y-2">
							<h2 id="gift-card-title" className="font-semibold text-foreground">
								{tGiftCard("noticeTitle")}
							</h2>
							<p className="text-sm text-foreground/80">
								{checkout.email
									? tGiftCard("noticeBody", { email: checkout.email })
									: tGiftCard("noticeBodyNoEmail")}
							</p>
						</div>
					</div>
				</section>
			) : null}

			{isQuote ? (
				<section
					aria-labelledby="quote-title"
					data-testid="quote-notice"
					className="rounded-card border border-petal/60 bg-rose-mist/60 p-5"
				>
					<div className="flex items-start gap-3">
						<span className="mt-0.5 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-card text-hibiscus">
							<Smartphone className="h-4 w-4" aria-hidden="true" />
						</span>
						<div className="min-w-0 space-y-2">
							<h2 id="quote-title" className="font-semibold text-foreground">
								{offeredRequest ? tDelivery("quoteOfferedTitle") : tDelivery("quoteTitle")}
							</h2>
							<p className="text-sm text-foreground/80">
								{offeredRequest ? tDelivery("quoteOfferedBody") : tDelivery("quoteBody")}
							</p>
							<p className="text-sm text-muted-foreground">
								{offeredRequest ? tDelivery("quoteOfferedNoPayment") : tDelivery("quoteNoPayment")}
							</p>
						</div>
					</div>
				</section>
			) : (
				<section
					aria-labelledby="settlement-title"
					className="rounded-card border border-petal/60 bg-rose-mist/60 p-5"
				>
					<div className="flex items-start gap-3">
						<span className="mt-0.5 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-card text-hibiscus">
							<Smartphone className="h-4 w-4" aria-hidden="true" />
						</span>
						<div className="min-w-0 space-y-2">
							<h2 id="settlement-title" className="font-semibold text-foreground">
								{t("title")}
							</h2>
							<p className="text-sm text-foreground/80">{t("noChargeNotice")}</p>
							{settlement.methods.length > 0 ? (
								<div>
									<p className="tracking-eyebrow text-xs font-medium uppercase text-muted-foreground">
										{t("methodsLabel")}
									</p>
									<ul className="mt-2 flex flex-wrap gap-2">
										{settlement.methods.map((method) => (
											<li
												key={method.id}
												className="inline-flex items-center gap-2 rounded-full bg-card px-3 py-1.5 text-sm font-medium text-foreground"
											>
												<PaymentBrandLogo brand={method.id} className="h-5 rounded" />
												{method.label}
											</li>
										))}
									</ul>
								</div>
							) : null}
							{settlement.whatsappNumber ? (
								<p className="flex items-center gap-2 text-sm text-foreground/80">
									<PaymentBrandLogo brand="whatsapp" className="h-4" />
									{t("receiptViaWhatsApp")}
								</p>
							) : null}
							<p className="text-sm text-muted-foreground">{t("afterConfirmation")}</p>
							{settlement.infoMessage ? (
								<p className="text-sm text-muted-foreground">{settlement.infoMessage}</p>
							) : null}
						</div>
					</div>
				</section>
			)}

			<BillingAddressSection
				billingAddress={checkout.billingAddress}
				shippingAddress={shippingAddress}
				userAddresses={authenticated ? (user?.addresses as AddressFragment[]) : undefined}
				defaultBillingAddressId={user?.defaultBillingAddress?.id}
				isShippingRequired={isShippingRequired}
				errors={billingFieldErrors}
				sectionError={errors.billing}
				onChange={handleBillingDataChange}
				onSameAsShippingChange={setSameAsBilling}
				initialSameAsShipping={sameAsBilling}
				disabled={isLoading}
				title={isPickup ? tDelivery("billingForPickup") : undefined}
			/>

			<PaymentError message={errors.payment || undefined} />

			<div className="flex items-center justify-between gap-4">
				<button
					type="button"
					onClick={onBack}
					disabled={isLoading}
					className="flex min-h-11 items-center gap-1 text-sm text-muted-foreground transition-colors hover:text-foreground disabled:pointer-events-none disabled:opacity-50"
				>
					<ChevronLeft className="h-4 w-4" aria-hidden="true" />
					{isShippingRequired ? tActions("returnToShipping") : tActions("returnToInformation")}
				</button>
				<Button
					type="submit"
					size="lg"
					disabled={isDisabled}
					aria-disabled={isDisabled}
					className="hidden min-w-[240px] md:inline-flex"
				>
					{isLoading ? (
						<span className="flex items-center gap-2">
							<LoadingSpinner />
							{buttonText}
						</span>
					) : (
						buttonText
					)}
				</Button>
			</div>

			<MobileStickyAction
				step={confirmationStep}
				isShippingRequired={isShippingRequired}
				type="submit"
				onAction={submit}
				isLoading={isLoading}
				disabled={isDisabled}
				label={isQuote ? tDelivery("quoteSubmit") : tActions("confirmOrder")}
				loadingText={tActions("confirmingOrder")}
			/>
		</form>
	);
};
