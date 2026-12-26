import { formatMoney, formatMoneyRange } from "@/lib/utils";
import { resolveLocaleFromSlug } from "@/config/locale";
import { getDiscountInfo } from "@/lib/pricing";
import { resolveChannelCurrency } from "@/lib/channels/resolve-channel-currency";
import { getStorefrontContent } from "@/lib/content/server";
import { addVariantToCart } from "@/app/actions";
import { GIFT_CARD_KIND } from "@/lib/gift-cards/rules";
import { getTranslations } from "next-intl/server";
import { advertisedFreeDelivery } from "@/lib/custom/free-delivery-status";
import { resolvePdpVariants } from "@/lib/catalog/get-product-data";
import { pickTranslatedSlug } from "@/lib/saleor-translations";

import { AddToCart } from "./add-to-cart";
import { NonMatrixBuyBox } from "./non-matrix-buy-box";
import { VariantSelectionSection } from "./variant-selection";
import { StickyBar } from "./sticky-bar";
import { Badge } from "@/ui/components/ui/badge";
import { SaleBadge } from "@/ui/components/ui/sale-label";
import { resolveSelectedVariantId, type Product } from "./gallery-utils";

interface VariantSectionDynamicProps {
	product: Product;
	channel: string;
	localeSlug: string;
	searchParams: Promise<{ variant?: string; sku?: string }>;
}

/**
 * Dynamic variant section for PDP.
 *
 * Reads searchParams inside a Suspense boundary so the product shell
 * (name, attributes, JSON-LD) stays in the static prerender cache.
 * Variants + buy-box strategy are resolved here via {@link resolvePdpVariants}
 * — never inside the shell — so high-cardinality catalogs cannot inflate the
 * static RSC payload or leak strategy branching into the prerender.
 */
export async function VariantSectionDynamic({
	product,
	channel,
	localeSlug,
	searchParams,
}: VariantSectionDynamicProps) {
	const { variant: variantParam, sku: skuParam } = await searchParams;
	const intlLocale = resolveLocaleFromSlug(localeSlug).bcp47;

	const [t, tFree, national, content, currency, variantResult] = await Promise.all([
		getTranslations({ locale: localeSlug, namespace: "pdp" }),
		getTranslations({ locale: localeSlug, namespace: "cart.freeDelivery" }),
		advertisedFreeDelivery(channel),
		getStorefrontContent(channel, localeSlug),
		resolveChannelCurrency(channel),
		resolvePdpVariants(product, channel, localeSlug, {
			variantId: variantParam,
			sku: skuParam,
		}),
	]);

	const { variants, totalCount, overBudget, strategy } = variantResult;
	const productWithVariants: Product = {
		...product,
		variants,
		variantTotalCount: totalCount,
		overVariantBudget: overBudget,
	};

	const selectedVariantID = resolveSelectedVariantId(productWithVariants, variantParam);
	const selectedVariant = variants.find(({ id }) => id === selectedVariantID);

	const isAvailable =
		strategy !== "matrix"
			? Boolean(selectedVariant?.quantityAvailable) || (product.isAvailable ?? false)
			: variants.some((variant) => variant.quantityAvailable);

	// Prefer no-selection over out-of-stock when the URL names a variant we couldn't hydrate.
	const isAddToCartDisabled = !selectedVariantID || !selectedVariant?.quantityAvailable;
	const disabledReason = !selectedVariant
		? ("no-selection" as const)
		: !selectedVariant.quantityAvailable
			? ("out-of-stock" as const)
			: undefined;

	const price = selectedVariant?.pricing?.price?.gross
		? selectedVariant.pricing.price.gross.amount === 0
			? t("free")
			: formatMoney(
					selectedVariant.pricing.price.gross.amount,
					selectedVariant.pricing.price.gross.currency,
					intlLocale,
				)
		: formatMoneyRange(
				{
					start: product.pricing?.priceRange?.start?.gross,
					stop: product.pricing?.priceRange?.stop?.gross,
				},
				intlLocale,
			) || "";

	// Before a size is chosen, the « from » price of the range is compared with its undiscounted
	// counterpart, so a catalogue promotion shows struck through on the product page too.
	const rangeStart = product.pricing?.priceRange?.start?.gross;
	const rangeStartUndiscounted = product.pricing?.priceRangeUndiscounted?.start?.gross;
	const currentPrice = selectedVariant ? selectedVariant.pricing?.price?.gross?.amount : rangeStart?.amount;
	const undiscountedMoney = selectedVariant
		? selectedVariant.pricing?.priceUndiscounted?.gross
		: rangeStartUndiscounted;
	const undiscountedPrice = undiscountedMoney?.amount;
	const { isOnSale, discountPercent } = getDiscountInfo(currentPrice, undiscountedPrice);

	const compareAtPrice =
		isOnSale && undiscountedMoney
			? formatMoney(undiscountedMoney.amount, undiscountedMoney.currency, intlLocale)
			: null;

	const freeShippingThreshold = content.policies.shipping.freeShippingThreshold;
	// A gift card is digital: no delivery wording on its buy box.
	const isGiftCard = product.productType?.kind === GIFT_CARD_KIND;
	// « Livraison offerte partout au Sénégal », once configured, is the only source.
	const freeShippingTrustLabel = isGiftCard
		? null
		: national.configured
			? national.threshold !== null
				? tFree("from", {
						// The product's own price currency (the channel list needs a token the storefront
						// does not have, so `currency` may be a fallback).
						amount: formatMoney(
							national.threshold,
							selectedVariant?.pricing?.price?.gross.currency ?? rangeStart?.currency ?? currency,
							intlLocale,
						),
					})
				: null
			: freeShippingThreshold != null
				? `${content.surfaces.cart.trust.freeShippingPrefix} ${formatMoney(
						freeShippingThreshold,
						currency,
						intlLocale,
					)}`
				: null;
	const secureCheckoutLabel = content.surfaces.checkout.trust.secureCheckout;

	async function addToCart() {
		"use server";

		if (!selectedVariantID) {
			return;
		}

		try {
			const linePrice = selectedVariant?.pricing?.price?.gross;
			await addVariantToCart({
				channel,
				localeSlug,
				variantId: selectedVariantID,
				value: linePrice?.amount ?? 0,
				currency: linePrice?.currency ?? "",
			});
		} catch (error) {
			console.error("Add to cart failed:", error);
		}
	}

	const buyBox =
		strategy === "matrix" ? (
			<VariantSelectionSection
				variants={variants}
				selectedVariantId={selectedVariantID}
				productSlug={pickTranslatedSlug(product)}
				channel={channel}
			/>
		) : (
			<NonMatrixBuyBox
				strategy={strategy}
				selectedVariant={selectedVariant}
				hint={strategy === "external" ? t("buyBox.externalHint") : t("buyBox.overBudgetHint")}
				summaryLabel={t("buyBox.selectedSummary")}
			/>
		);

	return (
		<>
			<div className="order-1 flex items-center gap-2">
				{product.category && <span className="text-sm text-muted-foreground">{product.category.name}</span>}
				{isOnSale && <SaleBadge />}
				{!isAvailable && (
					<Badge variant="secondary" className="text-xs">
						{t("outOfStock")}
					</Badge>
				)}
			</div>

			<form action={addToCart} className="order-3 mt-4 space-y-6">
				{buyBox}

				<AddToCart
					price={price}
					compareAtPrice={compareAtPrice}
					discountPercent={discountPercent}
					disabled={isAddToCartDisabled}
					disabledReason={disabledReason}
					secureCheckoutLabel={secureCheckoutLabel}
					freeShippingTrustLabel={freeShippingTrustLabel}
				/>

				<StickyBar productName={product.name} price={price} show={!isAddToCartDisabled} />
			</form>
		</>
	);
}
