"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { LinkWithChannel } from "@/ui/atoms/link-with-channel";
import { Minus, Plus, Trash2, ArrowRight, Truck } from "lucide-react";
import { BrandSignature } from "@/ui/components/brand/brand-signature";
import { Button, buttonClassName } from "@/ui/components/ui/button";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetCloseButton } from "@/ui/components/ui/sheet";
import { useCart } from "./cart-context";
import type { DeleteCartLine, UpdateCartLineQuantity } from "./cart-mutations";
import { bumpChromeVersion } from "@/lib/chrome-sync";
import { cn } from "@/lib/utils";
import { ProductThumbnail } from "@/ui/components/shared/product-thumbnail";
import { formatMoney } from "@/lib/utils";
import { localeConfig, resolveLocaleFromSlug } from "@/config/locale";
import { hasDiscount } from "@/lib/pricing";
import { CART_THUMBNAIL_IMAGE_SIZES, PRODUCT_IMAGE_QUALITY } from "@/lib/images";
import { buildCheckoutPath } from "@paper/session-bridge";
import type { CartContent, StorefrontPolicies } from "@/lib/content";
import { formatContentLabel } from "@/lib/content/format-label";
import type { CartFreeDelivery } from "@/lib/custom/free-delivery-status";
import { FreeDeliveryProgress } from "./free-delivery-progress";

interface CartLine {
	id: string;
	quantity: number;
	/** False for digital gift cards (no delivery). */
	requiresShipping?: boolean;
	totalPrice: {
		gross: {
			amount: number;
			currency: string;
		};
	};
	variant: {
		id: string;
		name: string;
		product: {
			id: string;
			name: string;
			slug: string;
			productType?: { kind?: string | null } | null;
			thumbnail?: {
				url: string;
				alt?: string | null;
			} | null;
		};
		pricing?: {
			price?: {
				gross: {
					amount: number;
					currency: string;
				};
			} | null;
			priceUndiscounted?: {
				gross: {
					amount: number;
					currency: string;
				};
			} | null;
		} | null;
		attributes?: Array<{
			attribute: {
				name?: string | null;
				slug?: string | null;
			};
			values: Array<{
				name?: string | null;
				value?: string | null;
			}>;
		}>;
	};
}

import { getColorHex, isColorAttribute } from "@/lib/colors";
import { variantDisplayName } from "@/lib/variant-name";

interface VariantAttribute {
	name: string;
	value: string;
	colorHex?: string;
	isColor: boolean;
}

function getVariantDetails(variant: CartLine["variant"]): VariantAttribute[] {
	const attributes = variant.attributes || [];
	const result: VariantAttribute[] = [];

	for (const attr of attributes) {
		const slug = attr.attribute.slug || "";
		const name = attr.attribute.name || slug;
		const value = attr.values[0];

		if (!value?.name) continue;

		const isColor = isColorAttribute(slug);

		result.push({
			name,
			value: value.name,
			colorHex: isColor ? getColorHex(value) : undefined,
			isColor,
		});
	}

	// Sort: color first, then others
	return result.sort((a, b) => {
		if (a.isColor && !b.isColor) return -1;
		if (!a.isColor && b.isColor) return 1;
		return 0;
	});
}

interface CartDrawerProps {
	checkoutId: string | null;
	lines: CartLine[];
	totalPrice: {
		gross: {
			amount: number;
			currency: string;
		};
	} | null;
	localeSlug: string;
	cart: CartContent;
	policies: StorefrontPolicies;
	/** National free delivery (server-computed); replaces the content threshold once configured. */
	freeDelivery: CartFreeDelivery;
	deleteCartLine: DeleteCartLine;
	updateCartLineQuantity: UpdateCartLineQuantity;
}

export function CartDrawer({
	checkoutId,
	lines,
	totalPrice,
	localeSlug,
	cart,
	policies,
	freeDelivery,
	deleteCartLine,
	updateCartLineQuantity,
}: CartDrawerProps) {
	const { isOpen, closeCart } = useCart();
	const [isCartBusy, setIsCartBusy] = useState(false);
	// Functional drawer chrome (totals, buttons, a11y labels) — code-owned i18n (ADR 0002).
	const t = useTranslations("cart.drawer");
	const tFree = useTranslations("cart.freeDelivery");

	const itemCount = lines.reduce((sum, line) => sum + line.quantity, 0);
	const subtotal = totalPrice?.gross.amount ?? 0;
	const currency = totalPrice?.gross.currency ?? localeConfig.fallbackCurrency;
	const intlLocale = resolveLocaleFromSlug(localeSlug).bcp47;

	const runCartMutation = (mutation: () => Promise<void>) => {
		setIsCartBusy(true);
		void mutation().finally(() => {
			// This tab re-renders via `refresh()` inside the action; other tabs
			// sync their cart chrome on next focus.
			bumpChromeVersion();
			setIsCartBusy(false);
		});
	};

	const handleRemove = (lineId: string) => {
		if (!checkoutId) return;
		runCartMutation(() => deleteCartLine(checkoutId, lineId));
	};

	const handleUpdateQuantity = (lineId: string, newQuantity: number) => {
		if (!checkoutId || newQuantity < 1) return;
		runCartMutation(() => updateCartLineQuantity(checkoutId, lineId, newQuantity));
	};

	const checkoutHref = checkoutId
		? buildCheckoutPath({ checkoutId, step: "contact", browseLocale: localeSlug })
		: "/checkout";
	const { drawer } = cart;

	// Single source of truth: the same threshold drives the progress bar, the summary
	// shipping row, and the trust signal — and matches the announcement bar copy.
	// « Livraison offerte partout au Sénégal », once configured, is the only source (original
	// subtotal, computed on the server like the checkout); the content threshold is the fallback.
	const national = freeDelivery.configured;
	const freeShippingThreshold = national ? null : policies.shipping.freeShippingThreshold;
	const freeShippingEnabled = freeShippingThreshold != null;
	const qualifiesForFreeShipping = national
		? freeDelivery.status?.kind === "reached"
		: freeShippingEnabled && subtotal >= freeShippingThreshold;
	const progressToFreeShipping =
		freeShippingEnabled && freeShippingThreshold > 0
			? Math.min((subtotal / freeShippingThreshold) * 100, 100)
			: 100;
	const amountToFreeShipping = freeShippingEnabled ? Math.max(freeShippingThreshold - subtotal, 0) : 0;

	return (
		<Sheet open={isOpen} onOpenChange={(open) => !open && closeCart()}>
			<SheetContent side="right" className="flex w-full flex-col bg-background p-0 sm:max-w-md">
				{/* Header */}
				<SheetHeader className="h-16 flex-row items-center justify-between space-y-0 border-b border-border px-5 sm:px-6">
					<div className="flex items-baseline gap-3">
						<SheetTitle className="font-display text-xl font-medium">{drawer.title}</SheetTitle>
						<span className="text-sm text-muted-foreground">({t("itemCount", { count: itemCount })})</span>
					</div>
					<SheetCloseButton className="static" />
				</SheetHeader>

				{/* National free delivery progress */}
				{lines.length > 0 && national && (
					<FreeDeliveryProgress
						status={freeDelivery.status}
						currency={currency}
						intlLocale={intlLocale}
						className="border-b border-border bg-card px-6 py-4"
					/>
				)}

				{/* Free Shipping Progress */}
				{lines.length > 0 && freeShippingEnabled && (
					<div className="border-b border-border bg-secondary/50 px-6 py-4">
						<div className="mb-2 flex items-center gap-2 text-sm">
							<Truck className={cn("h-4 w-4", amountToFreeShipping <= 0 && "text-success")} />
							{amountToFreeShipping > 0 ? (
								<span>
									{formatContentLabel(drawer.addForFreeShipping, {
										amount: formatMoney(amountToFreeShipping, currency, intlLocale),
									})}
								</span>
							) : (
								<span className="font-medium text-success">{drawer.freeShippingQualified}</span>
							)}
						</div>
						<div className="h-1.5 overflow-hidden rounded-full bg-border">
							<div
								className={cn(
									"h-full rounded-full transition-all duration-500 ease-out",
									amountToFreeShipping <= 0 ? "bg-success" : "bg-foreground",
								)}
								style={{ width: `${progressToFreeShipping}%` }}
							/>
						</div>
					</div>
				)}

				{/* Cart Items */}
				<div className="flex-1 overflow-y-auto">
					{lines.length === 0 ? (
						<div className="flex h-full flex-col items-center justify-center px-6 text-center">
							<BrandSignature className="mb-6 w-20 opacity-80" />
							<h3 className="mb-2 font-display text-2xl font-medium">{cart.empty.title}</h3>
							<p className="mb-6 text-sm text-muted-foreground">{cart.empty.body}</p>
							<LinkWithChannel
								href="/products"
								onClick={closeCart}
								className={buttonClassName({ asLink: true })}
							>
								{cart.empty.ctaLabel}
							</LinkWithChannel>
						</div>
					) : (
						<ul className="divide-y divide-border">
							{lines.map((line) => {
								const variantAttributes = getVariantDetails(line.variant);
								const variantName = variantDisplayName(line.variant);
								const isDiscounted = hasDiscount(
									line.variant.pricing?.price?.gross.amount,
									line.variant.pricing?.priceUndiscounted?.gross.amount,
								);

								return (
									<li key={line.id} className="px-5 py-4 sm:px-6">
										<div className="flex gap-4">
											{/* Product Image */}
											<LinkWithChannel
												href={`/products/${line.variant.product.slug}?variant=${line.variant.id}`}
												onClick={closeCart}
												className="group relative h-28 w-[5.25rem] shrink-0 overflow-hidden rounded-image bg-secondary"
											>
												<ProductThumbnail
													giftCard={line.variant.product.productType?.kind === "GIFT_CARD"}
													src={line.variant.product.thumbnail?.url}
													alt={line.variant.product.thumbnail?.alt ?? line.variant.product.name}
													fill
													sizes={CART_THUMBNAIL_IMAGE_SIZES}
													quality={PRODUCT_IMAGE_QUALITY}
													className="object-cover transition-transform duration-300 group-hover:scale-105"
												/>
											</LinkWithChannel>

											{/* Product Details */}
											<div className="min-w-0 flex-1">
												<div className="flex items-start justify-between gap-2">
													<div className="min-w-0">
														<LinkWithChannel
															href={`/products/${line.variant.product.slug}?variant=${line.variant.id}`}
															onClick={closeCart}
															className="line-clamp-1 text-sm font-medium hover:underline"
														>
															{line.variant.product.name}
														</LinkWithChannel>
														{/* Variant attributes: Color swatch + values separated by | */}
														{variantAttributes.length > 0 ? (
															<div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
																{variantAttributes.map((attr, index) => (
																	<span key={attr.name} className="flex min-w-0 items-center gap-1.5">
																		{index > 0 && <span className="text-border">|</span>}
																		{attr.colorHex && (
																			<span
																				className="h-3 w-3 rounded-full border border-border"
																				style={{ backgroundColor: attr.colorHex }}
																			/>
																		)}
																		{/* Show "Size X" for size attributes, just value for colors */}
																		<span className="min-w-0 [overflow-wrap:anywhere]">
																			{attr.isColor ? attr.value : `${attr.name} ${attr.value}`}
																		</span>
																	</span>
																))}
															</div>
														) : variantName ? (
															<p className="mt-1 line-clamp-2 text-xs text-muted-foreground [overflow-wrap:anywhere]">
																{variantName}
															</p>
														) : null}
													</div>
													<Button
														variant="ghost"
														size="icon"
														className="-mr-2 -mt-2 h-10 w-10 shrink-0 text-muted-foreground hover:text-destructive"
														onClick={() => handleRemove(line.id)}
														disabled={isCartBusy}
													>
														<Trash2 className="h-4 w-4" />
														<span className="sr-only">
															{t("removeItem", { product: line.variant.product.name })}
														</span>
													</Button>
												</div>

												{/* Quantity & Price */}
												<div className="mt-3 flex items-center justify-between">
													{/* Quantity Selector */}
													<div className="flex items-center rounded-full border border-border bg-card">
														<button
															type="button"
															onClick={() => handleUpdateQuantity(line.id, line.quantity - 1)}
															disabled={line.quantity <= 1 || isCartBusy}
															className="inline-flex h-9 w-9 items-center justify-center rounded-full transition-colors hover:bg-accent disabled:cursor-not-allowed disabled:opacity-40"
														>
															<Minus className="h-3 w-3" />
															<span className="sr-only">{t("decreaseQuantity")}</span>
														</button>
														<span
															className="w-7 text-center text-sm font-medium tabular-nums"
															aria-live="polite"
														>
															{line.quantity}
														</span>
														<button
															type="button"
															onClick={() => handleUpdateQuantity(line.id, line.quantity + 1)}
															disabled={isCartBusy}
															className="inline-flex h-9 w-9 items-center justify-center rounded-full transition-colors hover:bg-accent disabled:cursor-not-allowed disabled:opacity-40"
														>
															<Plus className="h-3 w-3" />
															<span className="sr-only">{t("increaseQuantity")}</span>
														</button>
													</div>

													{/* Price */}
													<div className="text-right">
														<span className="text-sm font-semibold tabular-nums">
															{formatMoney(
																line.totalPrice.gross.amount,
																line.totalPrice.gross.currency,
																intlLocale,
															)}
														</span>
														{isDiscounted && line.variant.pricing?.priceUndiscounted && (
															<span className="block text-xs text-muted-foreground line-through">
																{formatMoney(
																	line.variant.pricing.priceUndiscounted.gross.amount * line.quantity,
																	line.variant.pricing.priceUndiscounted.gross.currency,
																	intlLocale,
																)}
															</span>
														)}
													</div>
												</div>
											</div>
										</div>
									</li>
								);
							})}
						</ul>
					)}
				</div>

				{/* Footer */}
				{lines.length > 0 && (
					<div className="border-t border-border bg-card pb-[env(safe-area-inset-bottom)]">
						{/* Order Summary */}
						<div className="space-y-2 px-6 py-4">
							<div className="flex items-center justify-between text-sm">
								<span className="text-muted-foreground">{t("subtotal")}</span>
								<span>{formatMoney(subtotal, currency, intlLocale)}</span>
							</div>
							{/* Gift cards only (digital): no delivery row. */}
							{lines.some((line) => line.requiresShipping !== false) ? (
								<div className="flex items-center justify-between text-sm">
									<span className="text-muted-foreground">{t("shipping")}</span>
									<span>
										{qualifiesForFreeShipping
											? national
												? t("shippingOfferedSenegal")
												: t("shippingFree")
											: t("shippingCalculated")}
									</span>
								</div>
							) : null}
							<div className="flex items-center justify-between border-t border-border pt-3 text-base font-semibold">
								<span>{t("total")}</span>
								<span>{formatMoney(subtotal, currency, intlLocale)}</span>
							</div>
						</div>

						{/* Actions */}
						<div className="space-y-3 px-6 pb-6">
							<Link
								href={checkoutHref}
								onClick={(event) => {
									if (isCartBusy) {
										event.preventDefault();
										return;
									}
									closeCart();
								}}
								aria-disabled={isCartBusy}
								className={buttonClassName({
									asLink: true,
									size: "lg",
									className: "group w-full",
								})}
							>
								<span>{t("checkout")}</span>
								<ArrowRight className="h-4 w-4 shrink-0 transition-transform group-hover:translate-x-1" />
							</Link>
							<LinkWithChannel
								href="/products"
								onClick={closeCart}
								className={buttonClassName({
									asLink: true,
									variant: "outline-solid",
									size: "lg",
									className: "w-full",
								})}
							>
								{t("continueShopping")}
							</LinkWithChannel>
						</div>

						{/* Trust signal — only when a free-shipping programme is configured (no implied returns policy). */}
						{national && freeDelivery.status?.kind === "below" && (
							<div className="flex items-center justify-center gap-6 border-t border-border px-6 pb-4 pt-4 text-xs text-muted-foreground">
								<span className="flex items-center gap-1.5" data-testid="free-delivery-from">
									<Truck className="h-4 w-4" aria-hidden="true" />
									{tFree("from", {
										amount: formatMoney(freeDelivery.status.threshold, currency, intlLocale),
									})}
								</span>
							</div>
						)}
						{freeShippingEnabled && (
							<div className="flex items-center justify-center gap-6 border-t border-border px-6 pb-4 pt-4 text-xs text-muted-foreground">
								<span className="flex items-center gap-1.5">
									<Truck className="h-4 w-4" aria-hidden="true" />
									{cart.trust.freeShippingPrefix} {formatMoney(freeShippingThreshold, currency, intlLocale)}
								</span>
							</div>
						)}
					</div>
				)}
			</SheetContent>
		</Sheet>
	);
}
