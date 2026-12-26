import type { ReactNode } from "react";
import { DiscountPercentLabel, BestsellerBadge } from "@/ui/components/ui/sale-label";
import { FavoriteButton } from "@/ui/components/favorites/favorite-button";
import { cn } from "@/lib/utils";
import { ProductImageFallback } from "@/ui/components/shared/product-image-fallback";
import { formatProductPrice } from "./format-product-price";
import { formatPrice } from "./utils";
import { PLP_IMAGE_SIZES } from "@/lib/images";
import { ProductCardImage } from "@/ui/components/shared/product-card-image";
import { GiftCardThumbnail } from "@/ui/components/shared/gift-card-thumbnail";
import type { ProductCardData } from "./product-card-data";
import { ProductCardLink } from "./product-card-link";

export interface ProductCardBaseProps {
	product: ProductCardData;
	priority?: boolean;
	imageSizes?: string;
	/** Slot over the image (e.g. quick-add). Rendered outside the image link so clicks work. */
	imageOverlay?: ReactNode;
}

export function ProductCardBase({
	product,
	priority = false,
	imageSizes = PLP_IMAGE_SIZES,
	imageOverlay,
}: ProductCardBaseProps) {
	return (
		<article className="group flex h-full flex-col rounded-card bg-card p-1.5 sm:p-2">
			<div className="relative aspect-[3/4] overflow-hidden rounded-image bg-secondary">
				<ProductCardLink href={product.href} className="absolute inset-0 z-0 block" aria-label={product.name}>
					{product.isGiftCard ? (
						<GiftCardThumbnail className="transition-transform duration-slow ease-standard motion-reduce:transition-none md:group-hover:scale-[1.03]" />
					) : product.image ? (
						<ProductCardImage
							src={product.image}
							srcSet={product.imageSrcSet}
							alt={product.imageAlt || product.name}
							sizes={imageSizes}
							className={cn(
								"object-cover transition-[opacity,transform] duration-slow ease-standard motion-reduce:transition-none",
								product.hoverImage ? "md:group-hover:opacity-0" : "md:group-hover:scale-[1.03]",
							)}
							priority={priority}
							// Pre-sized Saleor rung (cardMedia 1024 WebP), desktop hover only, lazy.
							hoverSrc={product.hoverImage}
							hoverClassName="absolute inset-0 hidden h-full w-full object-cover opacity-0 transition-opacity duration-slow ease-standard motion-reduce:transition-none md:block md:group-hover:opacity-100"
						/>
					) : (
						<ProductImageFallback />
					)}
				</ProductCardLink>

				{product.isBestseller ? (
					<div className="pointer-events-none absolute left-2.5 top-2.5 z-[1]">
						<BestsellerBadge />
					</div>
				) : null}

				{imageOverlay ? (
					<div className="pointer-events-none absolute inset-0 z-10 [&>*]:pointer-events-auto">
						{imageOverlay}
					</div>
				) : null}

				<FavoriteButton
					slug={product.slug}
					productName={product.name}
					className="absolute right-2 top-2 z-20"
				/>
			</div>

			<ProductCardLink
				href={product.href}
				className="block flex-1 px-1.5 pb-1.5 pt-3 no-underline hover:no-underline"
			>
				<div className="space-y-1">
					<h3
						className="line-clamp-2 text-sm font-medium leading-snug text-foreground no-underline sm:text-[0.9375rem]"
						title={product.name}
					>
						{product.name}
					</h3>

					{product.colors && product.colors.length > 0 && (
						<div className="flex items-center gap-1.5 pt-0.5">
							{product.colors.slice(0, 4).map((color) => (
								<span
									key={color.slug || color.name}
									className="h-3.5 w-3.5 rounded-full border border-primary/15"
									style={{ backgroundColor: color.hex }}
									title={color.name}
								/>
							))}
							{(() => {
								const overflowDots = Math.max(0, product.colors.length - 4);
								const sampleSize = product.variantSampleSize ?? 0;
								const total = product.variantTotalCount ?? sampleSize;
								const sampleTruncated = total > sampleSize && sampleSize > 0;
								// Never treat leftover *variants* as extra *colors* — that produced
								// misleading "+150" next to three swatches on high-cardinality SKUs.
								if (overflowDots > 0) {
									return <span className="ml-0.5 text-xs text-muted-foreground">+{overflowDots}</span>;
								}
								if (sampleTruncated) {
									return (
										<span className="ml-0.5 text-xs text-muted-foreground" title={`+${total - sampleSize}`}>
											+
										</span>
									);
								}
								return null;
							})()}
						</div>
					)}

					<div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 pt-0.5">
						<span
							className={cn(
								"text-sm font-semibold tabular-nums",
								product.compareAtPrice != null ? "text-hibiscus" : "text-foreground",
							)}
						>
							{formatProductPrice(product)}
						</span>
						{product.compareAtPrice != null && (
							<span className="text-xs tabular-nums text-muted-foreground line-through">
								{formatPrice(product.compareAtPrice, product.currency, product.localeBcp47)}
							</span>
						)}
						{product.discountPercent != null && product.discountPercent > 0 && (
							<DiscountPercentLabel percent={product.discountPercent} />
						)}
					</div>
				</div>
			</ProductCardLink>
		</article>
	);
}
