"use client";

import { useEffect } from "react";
import Link from "next/link";
import { Clock, CreditCard, Info, Mail, MapPin, Package, Store, Truck } from "lucide-react";
import { useTranslations } from "next-intl";

import { clearPaymentCompleting } from "@/checkout/lib/payment/checkout-payment-completion";
import { navigateToStorefrontHome } from "@/lib/auth";
import { useCheckoutBrowseLocale } from "@/checkout/providers/checkout-browse";
import { useCheckoutUser } from "@/checkout/providers/checkout-user";
import { Button, buttonClassName } from "@/ui/components/ui/button";
import { BrandSignature } from "@/ui/components/brand";
import { useOrder } from "@/checkout/hooks/use-order";
import { OrderSummary } from "@/checkout/views/saleor-checkout/order-summary";
import { OrderConfirmationPageShell } from "./order-confirmation-page-shell";
import { PageNotFound } from "@/checkout/views/page-not-found";
import { getLocaleDefinition } from "@/config/locale";
import { useManualSettlement } from "@/lib/manual-settlement";
import { getCustomerOrderStatusLabel } from "@/lib/order-status";
import { getOrderPaymentState, needsSettlement, type OrderPaymentState } from "@/lib/order-payment-status";
import { billingCityCountry } from "@/lib/order-view/sanitize";
import { buildStorefrontPath } from "@/lib/storefront-path";
import { cn } from "@/lib/utils";
import { buildWhatsAppLink } from "@/lib/whatsapp";
import { OrderEmailGate } from "./order-email-gate";
import { PaymentBrandLogo } from "@/ui/components/settlement/payment-brand-logo";
import { SettlementMethodCard } from "@/ui/components/settlement/settlement-method-card";

function formatAddress(address: {
	firstName?: string | null;
	lastName?: string | null;
	streetAddress1?: string | null;
	streetAddress2?: string | null;
	city?: string | null;
	postalCode?: string | null;
	country?: { country?: string | null } | null;
}) {
	const name = [address.firstName, address.lastName].filter(Boolean).join(" ");
	return [
		name,
		address.streetAddress1,
		address.streetAddress2,
		[address.postalCode, address.city].filter(Boolean).join(" "),
		address.country?.country,
	]
		.filter(Boolean)
		.join(", ");
}

function deliveryWindow(
	method: {
		minimumDeliveryDays?: number | null;
		maximumDeliveryDays?: number | null;
	} | null,
): string | null {
	if (!method) {
		return null;
	}
	const min = method.minimumDeliveryDays;
	const max = method.maximumDeliveryDays;
	if (min != null && max != null && min !== max) {
		return `${min}–${max}`;
	}
	if (min != null) {
		return String(min);
	}
	if (max != null) {
		return String(max);
	}
	return null;
}

const PAYMENT_LABEL_KEYS: Partial<Record<OrderPaymentState, "awaiting" | "partial" | "paid">> = {
	awaiting: "awaiting",
	partial: "partial",
	paid: "paid",
};

function DetailRow({
	icon: Icon,
	label,
	children,
}: {
	icon: typeof Mail;
	label: string;
	children: React.ReactNode;
}) {
	return (
		<div className="flex items-start gap-3">
			<Icon className="mt-0.5 h-5 w-5 shrink-0 text-petal" aria-hidden="true" />
			<div className="min-w-0">
				<p className="text-sm font-medium text-foreground">{label}</p>
				<div className="text-sm text-muted-foreground">{children}</div>
			</div>
		</div>
	);
}

export const OrderConfirmation = () => {
	const { order, access } = useOrder();
	const { authenticated } = useCheckoutUser();
	const storefrontLocale = useCheckoutBrowseLocale();
	const settlement = useManualSettlement();
	const t = useTranslations("checkout.confirmation");
	const tSettlement = useTranslations("checkout.settlement");
	const tStatus = useTranslations("account.orderStatus");
	const tPaymentStatus = useTranslations("account.paymentStatus");
	const tFind = useTranslations("checkout.orderFind");
	const tErrors = useTranslations("checkout.errors");
	const tActions = useTranslations("checkout.actions");

	useEffect(() => {
		if (!order?.id) {
			return;
		}

		clearPaymentCompleting();
	}, [order?.id]);

	if (!order) {
		return <PageNotFound title={tErrors("orderNotFoundTitle")} message={tErrors("orderNotFoundMessage")} />;
	}

	const channel = order.channel?.slug ?? "";
	const verified = access === "verified";
	const shippingAddress = order.shippingAddress;
	const billingLabel = billingCityCountry(order.billingAddress ?? null);
	const email = order.userEmail || "";
	// Gift card purchase (digital, no delivery): « Carte cadeau envoyée », never « Expédiée ».
	const giftCardOrder =
		!order.isShippingRequired &&
		(order.deliveryInfo as Record<string, string | undefined> | null)?.murideen_gift_card_order === "1";
	// Pickup orders are handed over, not shipped: « Retirée » rather than « Expédiée ».
	const statusLabel =
		giftCardOrder && order.status === "FULFILLED"
			? t("giftCardSent")
			: order.deliveryMethod?.__typename === "Warehouse" && order.status === "FULFILLED"
				? t("pickedUp")
				: order.deliveryMethod?.__typename === "Warehouse" && order.status === "PARTIALLY_FULFILLED"
					? t("partiallyPickedUp")
					: getCustomerOrderStatusLabel(tStatus, order.status, order.statusDisplay);
	const method = order.deliveryMethod && "name" in order.deliveryMethod ? order.deliveryMethod : null;
	const days = deliveryWindow(method);
	// « Livraison » snapshot (texts as they were when the customer ordered).
	const deliveryInfo = (order.deliveryInfo ?? {}) as Record<string, string | undefined>;
	const isPickup = order.deliveryMethod?.__typename === "Warehouse";
	const delayText = deliveryInfo.murideen_delivery_delay || "";
	// Delivery request whose fee the shop has not confirmed yet: no payment instructions, and the
	// delivery fee is « à confirmer » (never free). Display only — Studio holds payment and shipment.
	const quotePending =
		deliveryInfo.murideen_delivery_quote === "1" && deliveryInfo.murideen_delivery_quote_confirmed !== "1";
	// Unlisted locality whose cart qualified for the national free delivery (wording only).
	const offeredRequest = quotePending && deliveryInfo.murideen_delivery_offered === "national-request";
	const trackingNumbers =
		order.fulfillments
			?.map((fulfillment) => fulfillment.trackingNumber)
			.filter((value): value is string => Boolean(value)) ?? [];

	// Financial state comes from Saleor's chargeStatus. It is redacted on the public
	// (unverified) view, so payment details and instructions only show once verified.
	const paymentState = verified ? getOrderPaymentState(order) : "unknown";
	const paymentLabelKey = PAYMENT_LABEL_KEYS[paymentState];
	const showSettlement = verified && settlement.enabled && needsSettlement(paymentState) && !quotePending;

	const bcp47 = getLocaleDefinition(storefrontLocale)?.bcp47 ?? "fr-FR";
	const amountDue =
		paymentState === "partial" && order.totalBalance
			? { amount: Math.abs(order.totalBalance.amount), currency: order.totalBalance.currency }
			: order.total?.gross;
	const amountDueLabel = amountDue
		? new Intl.NumberFormat(bcp47, { style: "currency", currency: amountDue.currency }).format(
				amountDue.amount,
			)
		: "";
	const whatsappLink = showSettlement
		? buildWhatsAppLink(
				settlement.whatsappNumber,
				tSettlement("whatsappMessage", { number: order.number, amount: amountDueLabel }),
			)
		: null;
	const methodNames = new Intl.ListFormat(bcp47, { style: "long", type: "disjunction" }).format(
		settlement.methods.map((m) => m.label),
	);
	const steps =
		settlement.instructions.length > 0
			? settlement.instructions
			: [
					methodNames
						? tSettlement("steps.transfer", { methods: methodNames })
						: tSettlement("steps.transferGeneric"),
					tSettlement("steps.keepReceipt"),
					tSettlement("steps.sendReceipt"),
				];

	return (
		<OrderConfirmationPageShell storefrontChannel={channel}>
			<main className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8 lg:py-12">
				<div className="flex flex-col gap-8 md:flex-row">
					<div className="order-2 min-w-0 flex-1 space-y-6 md:order-1">
						<section className="rounded-card bg-card p-6 text-center md:p-10" aria-labelledby="order-title">
							<BrandSignature className="mx-auto h-20 w-20 md:h-24 md:w-24" />
							<p className="mt-5 text-eyebrow uppercase text-muted-foreground">
								{t("orderNumber", { number: order.number })}
							</p>
							<h1 id="order-title" className="mt-2 text-balance font-display text-h1 text-foreground">
								{verified ? t("thankYou") : t("publicTitle")}
							</h1>
							{verified ? (
								<p className="mt-3 text-foreground/80">
									{quotePending
										? offeredRequest
											? t("quoteOfferedRegistered")
											: t("quoteRegistered")
										: giftCardOrder
											? t("giftCardRegistered")
											: t("registered")}
								</p>
							) : null}
							<dl className="mt-6 flex flex-wrap items-center justify-center gap-2 text-sm">
								<div className="inline-flex items-center gap-1.5 rounded-full bg-secondary px-3 py-1.5">
									<dt className="text-muted-foreground">{t("orderStatusLabel")}</dt>
									<dd className="font-medium text-foreground">{statusLabel}</dd>
								</div>
								{paymentLabelKey ? (
									<div
										className={cn(
											"inline-flex items-center gap-1.5 rounded-full px-3 py-1.5",
											paymentState === "paid" ? "bg-secondary" : "bg-rose-mist ring-1 ring-petal/70",
										)}
									>
										<dt className="text-muted-foreground">{t("paymentStatusLabel")}</dt>
										<dd
											className={cn(
												"font-medium",
												paymentState === "paid" ? "text-foreground" : "text-hibiscus",
											)}
										>
											{tPaymentStatus(paymentLabelKey)}
										</dd>
									</div>
								) : null}
							</dl>
						</section>

						{giftCardOrder ? (
							<section
								className="rounded-card bg-card p-6 md:p-8"
								aria-labelledby="gift-card-title"
								data-testid="order-gift-card"
							>
								<h2 id="gift-card-title" className="font-display text-h3 text-foreground">
									{order.status === "FULFILLED" ? t("giftCardSentTitle") : t("giftCardPendingTitle")}
								</h2>
								<p className="mt-3 text-sm text-foreground/80">
									{order.status === "FULFILLED"
										? t("giftCardSentBody")
										: verified && email
											? t("giftCardPendingBody", { email })
											: t("giftCardPendingBodyNoEmail")}
								</p>
							</section>
						) : null}
						{verified && quotePending ? (
							<section
								className="rounded-card bg-card p-6 md:p-8"
								aria-labelledby="quote-title"
								data-testid="order-quote-pending"
							>
								<h2 id="quote-title" className="font-display text-h3 text-foreground">
									{offeredRequest ? t("quoteOfferedTitle") : t("quoteTitle")}
								</h2>
								<p className="mt-3 text-sm text-foreground/80">
									{offeredRequest ? t("quoteOfferedBody") : t("quoteBody")}
								</p>
								<p className="mt-2 text-sm text-muted-foreground">{t("quoteNoPayment")}</p>
								{settlement.whatsappNumber ? (
									<a
										href={
											buildWhatsAppLink(
												settlement.whatsappNumber,
												t("quoteWhatsappMessage", { number: order.number }),
											) ?? undefined
										}
										target="_blank"
										rel="noopener noreferrer"
										className="mt-4 inline-flex items-center gap-2 text-sm font-medium text-foreground underline underline-offset-2"
									>
										<PaymentBrandLogo brand="whatsapp" className="h-4" />
										{t("quoteWhatsapp")}
									</a>
								) : null}
							</section>
						) : null}
						{showSettlement ? (
							<section className="rounded-card bg-card p-6 md:p-8" aria-labelledby="settlement-how-title">
								<h2 id="settlement-how-title" className="font-display text-h3 text-foreground">
									{tSettlement("howTitle")}
								</h2>
								<div className="mt-4 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 rounded-card bg-secondary px-4 py-3">
									<span className="text-sm text-muted-foreground">{tSettlement("amountDueLabel")}</span>
									<data
										value={amountDue?.amount}
										className="text-xl font-semibold tabular-nums text-foreground"
									>
										{amountDueLabel}
									</data>
								</div>

								{settlement.methods.length > 0 ? (
									<div className="mt-6">
										<h3 className="tracking-eyebrow text-xs font-medium uppercase text-muted-foreground">
											{tSettlement("methodsTitle")}
										</h3>
										<ul className="mt-3 grid gap-3 lg:grid-cols-2">
											{settlement.methods.map((method) => (
												<SettlementMethodCard key={method.id} method={method} />
											))}
										</ul>
									</div>
								) : (
									<p className="mt-6 text-sm text-muted-foreground" role="note">
										{tSettlement("methodsUnavailable")}
									</p>
								)}

								<ol className="mt-6 space-y-4">
									{steps.map((step, index) => (
										<li key={step} className="flex gap-3">
											<span
												aria-hidden="true"
												className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-semibold text-primary-foreground"
											>
												{index + 1}
											</span>
											<p className="pt-1 text-sm text-foreground">{step}</p>
										</li>
									))}
								</ol>

								<p className="mt-6 rounded-card bg-rose-mist p-4 text-sm text-foreground/80">
									{tSettlement("verificationNote")}
								</p>
								{settlement.infoMessage ? (
									<p className="mt-3 text-sm text-muted-foreground">{settlement.infoMessage}</p>
								) : null}

								<div className="mt-6">
									{whatsappLink ? (
										<>
											<a
												href={whatsappLink}
												target="_blank"
												rel="noopener noreferrer"
												className={buttonClassName({ size: "lg", className: "w-full sm:w-auto" })}
											>
												<PaymentBrandLogo brand="whatsapp" surface="dark" className="mr-2 h-5" />
												{tSettlement("sendReceipt")}
												<span className="sr-only"> {tSettlement("opensWhatsApp")}</span>
											</a>
											<p className="mt-2 text-xs text-muted-foreground">{tSettlement("attachHint")}</p>
										</>
									) : (
										<p className="text-sm text-muted-foreground" role="note">
											{tSettlement("whatsappUnavailable", { number: order.number })}
										</p>
									)}
								</div>
							</section>
						) : null}

						{verified && paymentState === "paid" ? (
							<p className="rounded-card bg-card p-5 text-sm text-foreground" role="status">
								{tSettlement("paidConfirmed")}
							</p>
						) : null}

						<section className="rounded-card bg-card p-6 md:p-8" aria-labelledby="order-details-title">
							<h2 id="order-details-title" className="font-semibold text-foreground">
								{verified ? t("detailsTitle") : t("publicTitle")}
							</h2>
							<p className="mt-1 text-sm text-muted-foreground">
								{verified ? t("confirmedEmail", { email }) : t("publicBody")}
							</p>
							<div className="mt-5 space-y-4">
								{verified ? (
									<>
										{email ? (
											<DetailRow icon={Mail} label={t("contactEmail")}>
												{email}
											</DetailRow>
										) : null}
										{isPickup ? (
											<>
												<DetailRow icon={Store} label={t("pickupPoint")}>
													{[
														deliveryInfo.murideen_pickup_name,
														shippingAddress ? formatAddress(shippingAddress) : null,
													]
														.filter(Boolean)
														.join(" · ")}
												</DetailRow>
												{deliveryInfo.murideen_pickup_hours ? (
													<DetailRow icon={Clock} label={t("pickupHours")}>
														<span className="whitespace-pre-line">{deliveryInfo.murideen_pickup_hours}</span>
													</DetailRow>
												) : null}
												{deliveryInfo.murideen_pickup_instructions ? (
													<DetailRow icon={Info} label={t("pickupInstructions")}>
														<span className="whitespace-pre-line">
															{deliveryInfo.murideen_pickup_instructions}
														</span>
													</DetailRow>
												) : null}
											</>
										) : shippingAddress ? (
											<DetailRow icon={MapPin} label={t("shippingAddress")}>
												{formatAddress(shippingAddress)}
											</DetailRow>
										) : null}
										{billingLabel ? (
											<DetailRow icon={CreditCard} label={t("billingAddress")}>
												{billingLabel}
											</DetailRow>
										) : null}
										{method?.name ? (
											<DetailRow icon={Package} label={t("shippingMethod")}>
												{method.name}
												{quotePending
													? ` · ${offeredRequest ? t("quoteOfferedFee") : t("quoteFee")}`
													: delayText
														? ` · ${delayText}`
														: days
															? ` · ${t("deliveryDays", { days })}`
															: ""}
											</DetailRow>
										) : null}
										{trackingNumbers.length > 0 ? (
											<DetailRow icon={Truck} label={t("tracking")}>
												<ul>
													{trackingNumbers.map((number) => (
														<li key={number}>{number}</li>
													))}
												</ul>
											</DetailRow>
										) : null}
									</>
								) : (
									<OrderEmailGate orderId={order.id} />
								)}
							</div>
						</section>

						<div className="flex flex-col items-center gap-3 pt-2">
							<Button
								type="button"
								variant={showSettlement && whatsappLink ? "outline-solid" : "default"}
								size="lg"
								className="min-w-[240px]"
								onClick={() => navigateToStorefrontHome(channel, storefrontLocale)}
							>
								{tActions("continueShopping")}
							</Button>
							{verified && channel && !authenticated ? (
								<a
									href={buildStorefrontPath(storefrontLocale, channel, "/signup")}
									className="text-sm text-muted-foreground underline underline-offset-2"
								>
									{t("createAccount")}
								</a>
							) : null}
							<Link
								href={`/order/find?locale=${encodeURIComponent(storefrontLocale)}`}
								className="text-sm text-muted-foreground underline underline-offset-2"
							>
								{tFind("findAnother")}
							</Link>
							{!verified && channel && !authenticated ? (
								<a
									href={buildStorefrontPath(storefrontLocale, channel, "/login")}
									className="text-sm text-muted-foreground underline underline-offset-2"
								>
									{t("signIn")}
								</a>
							) : null}
						</div>
					</div>

					<div className="order-1 md:order-2 md:shrink-0 md:basis-[34%]">
						<div className="overflow-hidden rounded-card bg-card md:sticky md:top-8">
							<OrderSummary order={order} editable={false} quotePending={quotePending} />
						</div>
					</div>
				</div>
			</main>
		</OrderConfirmationPageShell>
	);
};
