import { Suspense } from "react";
import { notFound } from "next/navigation";
import Image from "next/image";
import { MapPin, CreditCard } from "lucide-react";
import { getTranslations } from "next-intl/server";
import { getOrdersForNumberLookup } from "@/lib/account/get-orders";
import { hasAuthSession } from "@/lib/auth/has-auth-session";
import { resolveLocaleFromSlug } from "@/config/locale";
import { pickTranslatedName } from "@/lib/saleor-translations";
import { variantDisplayName } from "@/lib/variant-name";
import { LinkWithChannel } from "@/ui/atoms/link-with-channel";
import { formatDate, formatMoney } from "@/lib/utils";
import { OrderTimeline } from "@/ui/components/account/order-timeline";
import { OrderStatusBadge } from "@/ui/components/account/order-status-badge";
import { AccountOrderDetailSkeleton } from "@/ui/components/account/account-skeleton";
import { type AddressDetailsFragment } from "@/gql/graphql";
import { getManualSettlement } from "@/lib/manual-settlement/server";
import { getOrderPaymentState, needsSettlement } from "@/lib/order-payment-status";
import { cn } from "@/lib/utils";
import { buildWhatsAppLink } from "@/lib/whatsapp";
import { buttonClassName } from "@/ui/components/ui/button";
import { PaymentBrandLogo } from "@/ui/components/settlement/payment-brand-logo";

type Props = {
	params: Promise<{ locale: string; channel: string; number: string }>;
};

export default function OrderDetailPage({ params }: Props) {
	return (
		<Suspense fallback={<AccountOrderDetailSkeleton />}>
			<OrderDetailContent params={params} />
		</Suspense>
	);
}

async function OrderDetailContent({ params }: Props) {
	const { number, locale, channel } = await params;
	const intlLocale = resolveLocaleFromSlug(locale).bcp47;
	const t = await getTranslations({ locale, namespace: "account.orderDetail" });
	const tCommon = await getTranslations({ locale, namespace: "account.common" });
	const tOrders = await getTranslations({ locale, namespace: "account.orders" });

	if (!(await hasAuthSession())) {
		return <p className="text-sm text-muted-foreground">{t("signInRequired")}</p>;
	}

	const result = await getOrdersForNumberLookup(locale);

	if (!result.ok) {
		return <p className="text-sm text-muted-foreground">{t("loadFailed")}</p>;
	}

	if (!result.data.me) {
		return <p className="text-sm text-muted-foreground">{t("signInRequired")}</p>;
	}

	const orders = result.data.me.orders?.edges ?? [];
	const order = orders.find(({ node }) => node.number === number)?.node;

	if (!order) {
		notFound();
	}

	const itemCount = order.lines.reduce((sum, l) => sum + l.quantity, 0);
	// Financial state (chargeStatus) is independent from the fulfilment status badge.
	const paymentState = getOrderPaymentState(order);
	const paymentLabelKey =
		paymentState === "awaiting" || paymentState === "partial" || paymentState === "paid"
			? paymentState
			: null;
	const [tPayment, tSettlement, settlement] = await Promise.all([
		getTranslations({ locale, namespace: "account.paymentStatus" }),
		getTranslations({ locale, namespace: "checkout.settlement" }),
		getManualSettlement(channel, locale),
	]);
	// Unpaid order (gift card purchase or not): remaining amount and the payment-proof button,
	// as on the order confirmation page. Hidden once the order is fully paid.
	const showSettlement = needsSettlement(paymentState) && settlement.enabled;
	const amountDue =
		paymentState === "partial" && order.totalBalance
			? { amount: Math.abs(order.totalBalance.amount), currency: order.totalBalance.currency }
			: order.total.gross;
	const amountDueLabel = formatMoney(amountDue.amount, amountDue.currency, intlLocale);
	const receiptLink = showSettlement
		? buildWhatsAppLink(
				settlement.whatsappNumber,
				tSettlement("whatsappMessage", { number: order.number, amount: amountDueLabel }),
			)
		: null;
	const helpLink = buildWhatsAppLink(
		settlement.whatsappNumber,
		t("helpWhatsappMessage", { number: order.number }),
	);
	const placedDate = formatDate(new Date(order.created), undefined, intlLocale);

	return (
		<div className="space-y-6">
			<div className="flex flex-wrap items-start justify-between gap-4">
				<div>
					<h1 className="text-balance text-h1">{tOrders("orderNumber", { number: order.number })}</h1>
					<p className="mt-1 text-sm text-muted-foreground">{t("placedOn", { date: placedDate })}</p>
				</div>
				<OrderStatusBadge
					status={order.status}
					statusDisplay={order.statusDisplay}
					localeSlug={locale}
					digital={!order.isShippingRequired}
				/>
			</div>

			<div className="grid gap-6 lg:grid-cols-[1fr_320px]">
				<div className="space-y-6">
					<div className="rounded-xl border">
						<div className="border-b px-5 py-4">
							<h2 className="text-sm font-semibold">{t("items", { count: itemCount })}</h2>
						</div>
						<div className="divide-y">
							{order.lines.map((line) => {
								if (!line.variant) return null;
								const variant = line.variant;
								const product = variant.product;
								const productName = pickTranslatedName(product);
								const variantName = variantDisplayName({ id: variant.id, name: pickTranslatedName(variant) });
								const lineTotal = variant.pricing?.price?.gross
									? variant.pricing.price.gross.amount * line.quantity
									: null;
								const currency = variant.pricing?.price?.gross.currency;
								return (
									<div key={line.id} className="flex items-center gap-4 px-5 py-4">
										{product.thumbnail && (
											<div className="h-16 w-16 shrink-0 overflow-hidden rounded-lg border bg-secondary/30">
												<Image
													src={product.thumbnail.url}
													alt={product.thumbnail.alt ?? productName}
													width={128}
													height={128}
													className="h-full w-full object-contain"
												/>
											</div>
										)}
										<div className="min-w-0 flex-1">
											<LinkWithChannel
												href={`/products/${product.slug}`}
												className="text-sm font-medium [overflow-wrap:anywhere] hover:underline"
											>
												{productName}
											</LinkWithChannel>
											{variantName && (
												<p className="text-[13px] text-muted-foreground [overflow-wrap:anywhere]">
													{variantName}
												</p>
											)}
											<p className="text-[13px] text-muted-foreground">
												{tCommon("qty", { count: line.quantity })}
											</p>
										</div>
										{lineTotal != null && currency && (
											<span className="text-sm font-medium tabular-nums">
												{formatMoney(lineTotal, currency, intlLocale)}
											</span>
										)}
									</div>
								);
							})}
						</div>

						<div className="border-t px-5 py-4">
							<dl className="space-y-2 text-sm">
								<div className="flex justify-between">
									<dt className="text-muted-foreground">{t("subtotal")}</dt>
									<dd className="tabular-nums">
										{formatMoney(order.subtotal.gross.amount, order.subtotal.gross.currency, intlLocale)}
									</dd>
								</div>
								{/* Gift card purchases are digital: no delivery line. */}
								{order.isShippingRequired ? (
									<div className="flex justify-between">
										<dt className="text-muted-foreground">{t("shipping")}</dt>
										<dd className="tabular-nums">
											{order.shippingPrice.gross.amount === 0
												? tCommon("free")
												: formatMoney(
														order.shippingPrice.gross.amount,
														order.shippingPrice.gross.currency,
														intlLocale,
													)}
										</dd>
									</div>
								) : null}
								{order.total.tax.amount > 0 && (
									<div className="flex justify-between">
										<dt className="text-muted-foreground">{t("tax")}</dt>
										<dd className="tabular-nums">
											{formatMoney(order.total.tax.amount, order.total.tax.currency, intlLocale)}
										</dd>
									</div>
								)}
								<div className="flex justify-between border-t pt-2 font-semibold">
									<dt>{t("total")}</dt>
									<dd className="tabular-nums">
										{formatMoney(order.total.gross.amount, order.total.gross.currency, intlLocale)}
									</dd>
								</div>
							</dl>
						</div>
					</div>

					<OrderTimeline order={order} localeSlug={locale} />
				</div>

				<div className="space-y-4">
					{order.shippingAddress && (
						<OrderAddress title={t("shippingAddress")} address={order.shippingAddress} />
					)}
					{order.billingAddress && (
						<OrderAddress title={t("billingAddress")} address={order.billingAddress} />
					)}

					{paymentLabelKey ? (
						<div className="rounded-xl border px-5 py-4">
							<h3 className="mb-3 text-sm font-semibold">{t("paymentTitle")}</h3>
							<div className="flex items-center gap-3">
								<CreditCard className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
								<span className={cn("text-sm", paymentState !== "paid" && "font-medium text-hibiscus")}>
									{tPayment(paymentLabelKey)}
								</span>
							</div>
							{showSettlement ? (
								<div data-testid="order-settlement">
									<p className="mt-3 flex flex-wrap items-baseline justify-between gap-x-3 text-sm">
										<span className="text-muted-foreground">{tSettlement("amountDueLabel")}</span>
										<data value={amountDue.amount} className="font-semibold tabular-nums">
											{amountDueLabel}
										</data>
									</p>
									<p className="mt-3 text-xs text-muted-foreground">{t("settlementHint")}</p>
									{receiptLink ? (
										<>
											<a
												href={receiptLink}
												target="_blank"
												rel="noopener noreferrer"
												className={buttonClassName({ className: "mt-4 w-full" })}
											>
												<PaymentBrandLogo brand="whatsapp" surface="dark" className="mr-2 h-5" />
												{tSettlement("sendReceipt")}
												<span className="sr-only"> {tSettlement("opensWhatsApp")}</span>
											</a>
											<p className="mt-2 text-xs text-muted-foreground">{tSettlement("attachHint")}</p>
										</>
									) : null}
								</div>
							) : null}
						</div>
					) : null}

					{helpLink ? (
						<a
							href={helpLink}
							target="_blank"
							rel="noopener noreferrer"
							className="block w-full rounded-xl border px-5 py-3 text-center text-sm font-medium transition-colors hover:bg-secondary/50"
						>
							{t("needHelp")}
						</a>
					) : null}
				</div>
			</div>
		</div>
	);
}

function OrderAddress({ title, address }: { title: string; address: AddressDetailsFragment }) {
	return (
		<div className="rounded-xl border px-5 py-4">
			<h3 className="mb-3 text-sm font-semibold">{title}</h3>
			<div className="flex gap-3">
				<MapPin className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
				<div className="text-sm leading-relaxed">
					<p className="font-medium">
						{address.firstName} {address.lastName}
					</p>
					<p className="text-muted-foreground">{address.streetAddress1}</p>
					{address.streetAddress2 && <p className="text-muted-foreground">{address.streetAddress2}</p>}
					<p className="text-muted-foreground">
						{address.postalCode} {address.city}
					</p>
					<p className="text-muted-foreground">{address.country.country}</p>
				</div>
			</div>
		</div>
	);
}
