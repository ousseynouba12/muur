"use client";

import { useEffect, useState, type FC, type FormEvent } from "react";
import { Tag, ChevronDown, ShoppingBag, X } from "lucide-react";
import { ProductThumbnail } from "@/ui/components/shared/product-thumbnail";
import { Button } from "@/ui/components/ui/button";
import { Input } from "@/ui/components/ui/input";
import { cn } from "@/lib/utils";
import {
	applyCheckoutPromoCode,
	removeCheckoutGiftCard,
	removeCheckoutPromoCode,
} from "@/app/(checkout)/actions";
import { giftCardCoverage } from "@/lib/gift-cards/rules";
import { type CheckoutErrorFragment, type CheckoutFragment, type OrderFragment } from "@/checkout/graphql";
import { useCheckoutData } from "@/checkout/providers/checkout-data";
import { useTranslations } from "next-intl";
import { useCheckoutBrowseLocale } from "@/checkout/providers/checkout-browse";
import { getLocaleDefinition } from "@/config/locale";
import { localeConfig } from "@/config/locale";
import { contactFieldAttributes } from "@/checkout/lib/consts/input-attributes";
import { pickTranslatedName } from "@/lib/saleor-translations";
import { useIsQuoteDelivery, useNationalFreeRequest } from "@/checkout/providers/checkout-delivery";
import { isAutoOfferCode } from "@/lib/promotions/auto-offers";
import { currencyDigits, linesBeforeOrderDiscount } from "@/lib/promotions/display";

// ============================================================================
// Types
// ============================================================================

interface LineItem {
	id: string;
	quantity: number;
	name: string;
	attributes: string[];
	imageUrl?: string | null;
	imageAlt?: string | null;
	totalAmount: number;
}

interface OrderSummaryData {
	lines: LineItem[];
	currency: string;
	subtotal: number;
	shipping: number;
	tax: number;
	discount: number;
	total: number;
	/** Shipping applies but no delivery method is chosen yet — never show "free". */
	shippingPending: boolean;
	/** False for gift card orders (digital): no delivery line at all. */
	shippingRequired: boolean;
	/** Value covered by gift cards (deducted by Saleor from the total). */
	giftCardAmount: number;
	/** The order-level discount as shown: an automatic offer's name, a customer code, or a name. */
	discountInfo?: { kind: "offer" | "code" | "name"; name: string } | null;
	/** Gift cards on the checkout: last 4 characters only. */
	giftCards: { id: string; display: string; balance: number }[];
	editable?: boolean;
}

interface OrderSummaryProps {
	checkout?: CheckoutFragment;
	order?: OrderFragment;
	editable?: boolean;
	onCheckoutChange?: () => void;
	/** Line ids Saleor marked unavailable (warehouse stock for this destination). */
	unavailableLineIds?: readonly string[];
	onRemoveUnavailableLine?: (lineId: string) => void | Promise<void>;
	isRemovingUnavailableLine?: boolean;
	/** Orders: the delivery fee of this request is still to be confirmed (Saleor lists it at 0 — never « free »). */
	quotePending?: boolean;
}

// ============================================================================
// Data Adapters
// ============================================================================

function translatedAttributeLabels(
	attributes:
		| ReadonlyArray<{
				values: ReadonlyArray<{ name?: string | null; translation?: { name?: string | null } | null }>;
		  }>
		| null
		| undefined,
): string[] {
	return (
		attributes
			?.map((attr) => {
				const value = attr.values[0];
				if (!value) return null;
				const label = pickTranslatedName({ name: value.name ?? "", translation: value.translation });
				return label || null;
			})
			.filter((name): name is string => Boolean(name)) ?? []
	);
}

function checkoutLineDisplayName(line: CheckoutFragment["lines"][number]): string {
	const product = line.variant?.product;
	if (product) {
		return pickTranslatedName(product);
	}

	const variant = line.variant;
	if (variant) {
		return pickTranslatedName(variant);
	}

	return "";
}

function orderLineDisplayName(line: OrderFragment["lines"][number]): string {
	const product = line.variant?.product;
	if (product) {
		return pickTranslatedName(product);
	}

	if (line.productName) {
		return line.productName;
	}

	const variant = line.variant;
	if (variant) {
		return pickTranslatedName(variant);
	}

	return "";
}

function extractCheckoutData(checkout: CheckoutFragment): OrderSummaryData {
	const lines: LineItem[] = checkout.lines.map((line) => {
		const variantImage = line.variant?.media?.find((m) => m.type === "IMAGE");
		const productImage = line.variant?.product?.media?.find((m) => m.type === "IMAGE");
		const image = variantImage || productImage;

		return {
			id: line.id,
			quantity: line.quantity,
			name: checkoutLineDisplayName(line),
			attributes: translatedAttributeLabels(line.variant?.attributes),
			imageUrl: image?.url,
			imageAlt: image?.alt,
			totalAmount: line.totalPrice?.gross?.amount || 0,
		};
	});

	// Whole-order code or automatic offer: Saleor's lines and subtotal are already net of it.
	const checkoutCurrency = checkout.totalPrice?.gross?.currency || localeConfig.fallbackCurrency;
	const orderDiscount = checkout.discount?.amount || 0;
	const grossLines = linesBeforeOrderDiscount(
		lines.map((line) => line.totalAmount),
		orderDiscount,
		currencyDigits(checkoutCurrency),
	);
	lines.forEach((line, index) => {
		line.totalAmount = grossLines[index] ?? line.totalAmount;
	});
	return {
		lines,
		currency: checkoutCurrency,
		subtotal: (checkout.subtotalPrice?.gross?.amount || 0) + orderDiscount,
		discountInfo: isAutoOfferCode(checkout.voucherCode)
			? { kind: "offer", name: checkout.translatedDiscountName || checkout.discountName || "" }
			: checkout.voucherCode
				? { kind: "code", name: checkout.voucherCode }
				: null,
		shipping: checkout.shippingPrice?.gross?.amount || 0,
		tax: checkout.totalPrice?.tax?.amount || 0,
		discount: checkout.discount?.amount || 0,
		total: checkout.totalPrice?.gross?.amount || 0,
		shippingPending: checkout.isShippingRequired && !checkout.delivery?.shippingMethod,
		shippingRequired: checkout.isShippingRequired,
		giftCardAmount:
			checkout.giftCards.length > 0
				? giftCardCoverage({
						lineTotals: checkout.lines.map((line) => line.totalPrice?.gross?.amount || 0),
						shipping: checkout.shippingPrice?.gross?.amount || 0,
						total: checkout.totalPrice?.gross?.amount || 0,
					})
				: 0,
		giftCards: checkout.giftCards.map((card) => ({
			id: card.id,
			display: card.displayCode,
			balance: card.currentBalance.amount,
		})),
		editable: true,
	};
}

function extractOrderData(order: OrderFragment): OrderSummaryData {
	const lines: LineItem[] = order.lines.map((line) => {
		return {
			id: line.id,
			quantity: line.quantity,
			name: orderLineDisplayName(line),
			attributes: translatedAttributeLabels(line.variant?.attributes),
			imageUrl: line.thumbnail?.url,
			imageAlt: line.thumbnail?.alt,
			totalAmount: line.totalPrice?.gross?.amount || 0,
		};
	});

	const discount = order.discounts?.reduce((sum, d) => sum + (d.amount?.amount || 0), 0) || 0;
	const orderCurrency = order.total?.gross?.currency || localeConfig.fallbackCurrency;
	const grossLines = linesBeforeOrderDiscount(
		lines.map((line) => line.totalAmount),
		discount,
		currencyDigits(orderCurrency),
	);
	lines.forEach((line, index) => {
		line.totalAmount = grossLines[index] ?? line.totalAmount;
	});

	return {
		lines,
		currency: orderCurrency,
		subtotal: (order.subtotal?.gross?.amount || 0) + discount,
		discountInfo:
			order.discounts?.length === 1 && order.discounts[0]?.name
				? { kind: "name", name: order.discounts[0].name }
				: null,
		shipping: order.shippingPrice?.gross?.amount || 0,
		tax: order.total?.tax?.amount || 0,
		discount,
		total: order.total?.gross?.amount || 0,
		shippingPending: false,
		shippingRequired: order.isShippingRequired,
		giftCardAmount: giftCardCoverage({
			lineTotals: order.lines.map((line) => line.totalPrice?.gross?.amount || 0),
			shipping: order.shippingPrice?.gross?.amount || 0,
			total: order.total?.gross?.amount || 0,
		}),
		giftCards: [],
		editable: false,
	};
}

function getCheckoutErrorMessage(errors: readonly CheckoutErrorFragment[] | undefined) {
	return errors?.[0]?.message ?? null;
}

// ============================================================================
// Component
// ============================================================================

export const OrderSummary: FC<OrderSummaryProps> = ({
	checkout,
	order,
	editable,
	onCheckoutChange,
	unavailableLineIds = [],
	onRemoveUnavailableLine,
	isRemovingUnavailableLine,
	quotePending: orderQuotePending,
}) => {
	const t = useTranslations("checkout.summary");
	const tPromo = useTranslations("checkout.promo");
	const checkoutQuote = useIsQuoteDelivery(checkout?.delivery?.shippingMethod?.id);
	const offeredRequest = useNationalFreeRequest(checkout?.lines ?? null, checkoutQuote);
	const localeSlug = useCheckoutBrowseLocale();
	const localeBcp47 = getLocaleDefinition(localeSlug)?.bcp47 ?? localeConfig.default;
	// Collapsed by default on mobile
	const [isExpanded, setIsExpanded] = useState(false);
	const unavailableIds = new Set(unavailableLineIds);

	useEffect(() => {
		if (unavailableLineIds.length > 0) {
			// eslint-disable-next-line react-hooks/set-state-in-effect -- expand summary so the sold-out line is visible
			setIsExpanded(true);
		}
	}, [unavailableLineIds]);

	// Extract data from either checkout or order
	const data = checkout ? extractCheckoutData(checkout) : order ? extractOrderData(order) : null;

	if (!data) {
		return null;
	}

	const {
		lines,
		currency,
		subtotal,
		shipping,
		shippingPending,
		shippingRequired,
		tax,
		discount,
		total,
		giftCardAmount,
		giftCards,
		discountInfo,
	} = data;
	const discountLabel = !discountInfo
		? null
		: discountInfo.kind === "offer"
			? tPromo("autoOffer", { name: discountInfo.name })
			: discountInfo.kind === "code"
				? tPromo("codeLabel", { code: discountInfo.name })
				: discountInfo.name;
	const quotePending = checkout ? checkoutQuote : Boolean(orderQuotePending);
	// While the fee is not confirmed, show the merchandise only (an order Studio is pricing may
	// already carry a fee in Saleor; it is not final until confirmed).
	const itemsTotal = total - shipping;
	const isEditable = editable ?? data.editable;
	const itemCount = lines.reduce((acc, line) => acc + line.quantity, 0);

	const formatMoney = (amount: number) => {
		return new Intl.NumberFormat(localeBcp47, {
			style: "currency",
			currency,
		}).format(amount);
	};

	// Product thumbnails for collapsed state (show max 2 for cleaner look)
	const thumbnails = lines.slice(0, 2);
	const remainingCount = Math.max(0, lines.length - 2);

	return (
		<article>
			{/* Mobile Collapsible Header - Only visible on mobile */}
			<button
				type="button"
				onClick={() => setIsExpanded(!isExpanded)}
				className="flex w-full flex-col gap-1.5 px-4 py-3 text-left md:hidden"
				aria-expanded={isExpanded}
				aria-controls="order-summary-content"
				aria-label={t("toggleOrderSummary", { action: isExpanded ? t("hide") : t("show") })}
			>
				<div className="flex w-full items-center gap-3">
					<p className="min-w-0 flex-1 truncate text-sm font-medium">
						{t("title")}
						<span className="font-normal text-muted-foreground">
							{" · "}
							{t("itemCount", { count: itemCount })}
						</span>
					</p>
					<ChevronDown
						aria-hidden
						className={cn(
							"h-5 w-5 shrink-0 text-muted-foreground transition-transform duration-200",
							isExpanded && "rotate-180",
						)}
					/>
				</div>
				<div className="flex w-full items-center justify-between gap-3">
					{/* Stacked product thumbnails - last image on top */}
					<div className="flex shrink-0">
						{thumbnails.length > 0 ? (
							thumbnails.map((line, idx) => (
								<div
									key={line.id}
									className={cn(
										"relative h-8 w-8 shrink-0 overflow-hidden rounded-md border-2 border-card bg-secondary",
										idx === 0 && "z-[1]",
										idx === 1 && "z-[2] -ml-3",
									)}
								>
									<ProductThumbnail
										src={line.imageUrl}
										alt={line.imageAlt || line.name}
										width={32}
										height={32}
										className="h-full w-full object-cover"
									/>
								</div>
							))
						) : (
							<div className="flex h-8 w-8 items-center justify-center rounded-md bg-secondary">
								<ShoppingBag className="h-4 w-4 text-muted-foreground" />
							</div>
						)}
						{remainingCount > 0 && (
							<div className="z-[3] -ml-3 flex h-8 w-8 shrink-0 items-center justify-center rounded-md border-2 border-card bg-muted text-[10px] font-semibold text-muted-foreground">
								+{remainingCount}
							</div>
						)}
					</div>
					<span className="text-base font-semibold tabular-nums">
						{quotePending ? t("totalPlusDelivery", { amount: formatMoney(itemsTotal) }) : formatMoney(total)}
					</span>
				</div>
				{unavailableLineIds.length > 0 ? (
					<p className="text-xs text-destructive">
						{t("unavailableHint", { count: unavailableLineIds.length })}
					</p>
				) : null}
			</button>

			{/* Desktop Header - Only visible on desktop */}
			<header className="hidden items-center gap-2 bg-secondary/30 px-5 py-4 md:flex">
				<h2 className="text-base font-semibold">{t("title")}</h2>
				<span className="text-sm text-muted-foreground">({t("itemCount", { count: itemCount })})</span>
			</header>

			{/* Collapsible Content - animated on mobile, always visible on desktop */}
			<div id="order-summary-content" className="order-summary-content" data-expanded={isExpanded}>
				<div className="order-summary-inner">
					{/* Products */}
					<section className="border-t border-border">
						<ul className="max-h-[280px] space-y-1 overflow-y-auto px-5 py-4 [scrollbar-gutter:stable]">
							{lines.map((line) => (
								<li key={line.id} className="flex gap-4 py-2">
									{/* Product image with quantity badge */}
									<figure className="relative shrink-0">
										<span className="shadow-xs absolute -right-2 -top-2 z-10 flex h-5 w-5 items-center justify-center rounded-full bg-foreground text-[10px] font-medium text-background">
											{line.quantity}
										</span>
										<div className="relative h-16 w-12 overflow-hidden rounded-lg bg-secondary">
											<ProductThumbnail
												src={line.imageUrl}
												alt={line.imageAlt || line.name}
												width={48}
												height={64}
												className="h-full w-full object-cover object-center"
											/>
										</div>
									</figure>

									{/* Product details */}
									<div className="flex min-w-0 flex-1 flex-col justify-center">
										<p className="truncate text-sm font-medium leading-tight">
											{line.name || t("productFallback")}
										</p>
										{line.attributes.length > 0 && (
											<p className="mt-0.5 truncate text-xs text-muted-foreground">
												{line.attributes.join(" / ")}
											</p>
										)}
										{unavailableIds.has(line.id) ? (
											<div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1">
												<p className="text-xs font-medium text-destructive">{t("soldOut")}</p>
												{onRemoveUnavailableLine ? (
													<button
														type="button"
														className="text-xs font-medium text-foreground underline underline-offset-2 disabled:opacity-50"
														disabled={isRemovingUnavailableLine}
														onClick={() => void onRemoveUnavailableLine(line.id)}
													>
														{t("removeItem")}
													</button>
												) : null}
											</div>
										) : null}
									</div>

									{/* Price */}
									<data
										value={line.totalAmount}
										className="flex flex-col justify-center text-sm font-medium tabular-nums"
									>
										{formatMoney(line.totalAmount)}
									</data>
								</li>
							))}
						</ul>
					</section>

					{/* Discounts - only for editable checkout (requires CheckoutDataProvider) */}
					{isEditable && checkout ? (
						<CheckoutPromoSection
							checkout={checkout}
							onCheckoutChange={onCheckoutChange}
							formatMoney={formatMoney}
						/>
					) : null}

					{/* Amounts */}
					<section className="border-t border-border px-5 py-4">
						<dl className="space-y-2 text-sm tabular-nums">
							<div className="flex justify-between">
								<dt className="text-muted-foreground">{quotePending ? t("itemsSubtotal") : t("subtotal")}</dt>
								<dd>{formatMoney(subtotal)}</dd>
							</div>
							{shippingRequired ? (
								<div className="flex justify-between">
									<dt className="text-muted-foreground">{t("shipping")}</dt>
									<dd className={cn(!shippingPending && !quotePending && shipping === 0 && "text-hibiscus")}>
										{quotePending
											? offeredRequest
												? t("shippingOffered")
												: t("shippingQuote")
											: shippingPending
												? t("shippingPending")
												: shipping === 0
													? t("shippingOffered")
													: formatMoney(shipping)}
									</dd>
								</div>
							) : null}
							{tax > 0 && (
								<div className="flex justify-between">
									<dt className="text-muted-foreground">{t("taxVat")}</dt>
									<dd>{formatMoney(tax)}</dd>
								</div>
							)}
							{discount > 0 && (
								<div className="flex justify-between text-hibiscus">
									<dt data-testid="summary-discount-label">{discountLabel || t("discount")}</dt>
									<dd>-{formatMoney(discount)}</dd>
								</div>
							)}
							{giftCardAmount > 0 && (
								<div className="flex justify-between" data-testid="summary-gift-card">
									<dt className="text-muted-foreground">{t("giftCard")}</dt>
									<dd>-{formatMoney(giftCardAmount)}</dd>
								</div>
							)}
						</dl>
						{isEditable && checkout && giftCards.length > 0 ? (
							<GiftCardList
								checkoutId={checkout.id}
								cards={giftCards}
								formatMoney={formatMoney}
								onCheckoutChange={onCheckoutChange}
							/>
						) : null}

						{/* Total */}
						{quotePending ? (
							<div className="mt-4 space-y-1 border-t border-border/50 pt-4" data-testid="quote-total">
								<div className="flex items-baseline justify-between">
									<span className="text-base font-semibold">{t("itemsTotal")}</span>
									<data value={itemsTotal} className="text-xl font-semibold tabular-nums">
										{formatMoney(itemsTotal)}
									</data>
								</div>
								<p className="text-sm text-muted-foreground">
									{offeredRequest ? t("finalAmountOffered") : t("finalAmountPending")}
								</p>
							</div>
						) : (
							<div className="mt-4 flex items-baseline justify-between border-t border-border/50 pt-4">
								<div className="flex flex-col">
									<span className="text-base font-semibold">{t("total")}</span>
									{tax > 0 && <span className="text-xs text-muted-foreground">{t("includingVat")}</span>}
								</div>
								<data value={total} className="text-xl font-semibold tabular-nums">
									{formatMoney(total)}
								</data>
							</div>
						)}
					</section>
				</div>
			</div>
		</article>
	);
};

type CheckoutPromoSectionProps = {
	checkout: CheckoutFragment;
	onCheckoutChange?: () => void;
	formatMoney: (amount: number) => string;
};

/**
 * Promo editor — isolated so read-only order summaries skip CheckoutDataProvider.
 * « Offre sur le panier »: an automatic offer is shown by its name (never a code), without a
 * remove button; the code field stays available, and a customer code that replaces the offer (or
 * the offer coming back once the code is removed) is announced with the new discount and total.
 */
function CheckoutPromoSection({ checkout, onCheckoutChange, formatMoney }: CheckoutPromoSectionProps) {
	const tPromo = useTranslations("checkout.promo");
	const tErrors = useTranslations("checkout.errors");
	const [promoCode, setPromoCode] = useState("");
	const [promoError, setPromoError] = useState<string | null>(null);
	const [promoNotice, setPromoNotice] = useState<string | null>(null);
	const [isPromoBusy, setIsPromoBusy] = useState(false);
	const { setCheckout } = useCheckoutData();

	const autoOffer = isAutoOfferCode(checkout.voucherCode);
	const appliedPromoCode = autoOffer ? null : checkout.voucherCode;
	const appliedDiscountName = checkout.translatedDiscountName || checkout.discountName;

	const noticeFor = (result: {
		checkout: CheckoutFragment;
		offerNotice?: { kind: string; name: string };
	}) => {
		if (!result.offerNotice) return null;
		const values = {
			name: result.offerNotice.name,
			discount: `−${formatMoney(result.checkout.discount?.amount ?? 0)}`,
			total: formatMoney(result.checkout.totalPrice?.gross?.amount ?? 0),
		};
		return result.offerNotice.kind === "replaced"
			? tPromo("replacedOffer", values)
			: tPromo("restoredOffer", values);
	};

	const handleApplyPromo = async (event: FormEvent<HTMLFormElement>) => {
		event.preventDefault();

		if (isPromoBusy) return;

		const trimmedCode = promoCode.trim();
		if (!trimmedCode) return;

		setPromoError(null);
		setPromoNotice(null);
		setIsPromoBusy(true);

		try {
			const result = await applyCheckoutPromoCode(checkout.id, trimmedCode);

			if (!result.ok) {
				const errorMessage =
					result.error ?? getCheckoutErrorMessage(result.fieldErrors) ?? tErrors("discountApplyFailed");
				setPromoError(errorMessage);
				return;
			}

			setCheckout(result.checkout);
			setPromoNotice(noticeFor(result));
			setPromoCode("");
			onCheckoutChange?.();
		} finally {
			setIsPromoBusy(false);
		}
	};

	const handleRemovePromo = async () => {
		if (!appliedPromoCode || isPromoBusy) return;

		setPromoError(null);
		setPromoNotice(null);
		setIsPromoBusy(true);

		try {
			const result = await removeCheckoutPromoCode(checkout.id, appliedPromoCode);

			if (!result.ok) {
				const errorMessage =
					result.error ?? getCheckoutErrorMessage(result.fieldErrors) ?? tErrors("discountRemoveFailed");
				setPromoError(errorMessage);
				return;
			}

			setCheckout(result.checkout);
			setPromoNotice(noticeFor(result));
			onCheckoutChange?.();
		} finally {
			setIsPromoBusy(false);
		}
	};

	const codeForm = (
		<form className="flex gap-2" onSubmit={handleApplyPromo}>
			<div className="relative flex-1">
				<Tag className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
				<Input
					name={contactFieldAttributes.promoCode.name}
					inputMode={contactFieldAttributes.promoCode.inputMode}
					autoComplete={contactFieldAttributes.promoCode.autoComplete}
					placeholder={tPromo("placeholder")}
					value={promoCode}
					onChange={(e) => {
						setPromoCode(e.target.value);
						setPromoError(null);
					}}
					aria-invalid={Boolean(promoError)}
					className="h-10 bg-white pl-10 text-sm"
					disabled={isPromoBusy}
				/>
			</div>
			<Button
				type="submit"
				variant="outline-solid"
				disabled={!promoCode.trim() || isPromoBusy}
				className="h-10 bg-white px-4 text-sm"
			>
				{isPromoBusy ? tPromo("applying") : tPromo("apply")}
			</Button>
		</form>
	);

	return (
		<section className="border-t border-border px-5 py-4">
			{appliedPromoCode ? (
				<div className="flex items-center gap-3 rounded-lg border border-petal/60 bg-rose-mist p-3">
					<Tag className="h-4 w-4 shrink-0 text-hibiscus" />
					<div className="min-w-0 flex-1">
						<p className="truncate text-sm font-medium text-foreground">{appliedPromoCode}</p>
						{appliedDiscountName ? (
							<p className="truncate text-xs text-hibiscus">{appliedDiscountName}</p>
						) : null}
					</div>
					<Button
						type="button"
						variant="ghost"
						size="icon"
						disabled={isPromoBusy}
						onClick={() => void handleRemovePromo()}
						aria-label={tPromo("removeAriaLabel")}
						className="h-8 w-8 shrink-0 text-hibiscus hover:bg-card hover:text-foreground"
					>
						<X className="h-4 w-4" />
					</Button>
				</div>
			) : autoOffer ? (
				<div className="space-y-3">
					<div
						className="flex items-center gap-3 rounded-lg border border-petal/60 bg-rose-mist p-3"
						data-testid="auto-offer"
					>
						<Tag className="h-4 w-4 shrink-0 text-hibiscus" />
						<div className="min-w-0 flex-1">
							<p className="truncate text-sm font-medium text-foreground">
								{tPromo("autoOffer", { name: appliedDiscountName ?? "" })}
							</p>
							<p className="truncate text-xs text-hibiscus">
								{tPromo("autoOfferAuto")} · −{formatMoney(checkout.discount?.amount ?? 0)}
							</p>
						</div>
					</div>
					<p className="text-xs text-muted-foreground">{tPromo("autoOfferHint")}</p>
					{codeForm}
				</div>
			) : (
				codeForm
			)}
			{promoNotice ? (
				<p className="mt-2 text-sm text-foreground" role="status" data-testid="promo-notice">
					{promoNotice}
				</p>
			) : null}
			{promoError ? (
				<p className="mt-2 text-sm text-destructive" role="alert">
					{promoError}
				</p>
			) : null}
		</section>
	);
}

type GiftCardListProps = {
	checkoutId: string;
	cards: { id: string; display: string; balance: number }[];
	formatMoney: (amount: number) => string;
	onCheckoutChange?: () => void;
};

/** Gift cards on the checkout (last 4 characters only), each removable. */
function GiftCardList({ checkoutId, cards, formatMoney, onCheckoutChange }: GiftCardListProps) {
	const t = useTranslations("checkout.summary");
	const { setCheckout } = useCheckoutData();
	const [busy, setBusy] = useState<string | null>(null);
	const [error, setError] = useState<string | null>(null);

	const remove = async (id: string) => {
		if (busy) return;
		setBusy(id);
		setError(null);
		try {
			const result = await removeCheckoutGiftCard(checkoutId, id);
			if (result.ok) {
				setCheckout(result.checkout);
				onCheckoutChange?.();
			} else {
				setError(result.error ?? t("giftCardRemoveFailed"));
			}
		} finally {
			setBusy(null);
		}
	};

	return (
		<ul className="mt-3 space-y-2 text-sm" aria-label={t("giftCardsApplied")}>
			{cards.map((card) => (
				<li
					key={card.id}
					className="flex items-center justify-between gap-3 rounded-md bg-accent/30 px-3 py-2"
				>
					<span className="min-w-0">
						<span className="font-medium text-foreground">{t("giftCardCode", { code: card.display })}</span>
						<span className="block text-xs text-muted-foreground">
							{t("giftCardBalance", { amount: formatMoney(card.balance) })}
						</span>
					</span>
					<Button
						type="button"
						variant="ghost"
						size="sm"
						onClick={() => void remove(card.id)}
						disabled={busy !== null}
						aria-label={t("giftCardRemove", { code: card.display })}
					>
						<X className="h-4 w-4" aria-hidden="true" />
					</Button>
				</li>
			))}
			{error ? (
				<li role="alert" className="text-destructive">
					{error}
				</li>
			) : null}
		</ul>
	);
}
