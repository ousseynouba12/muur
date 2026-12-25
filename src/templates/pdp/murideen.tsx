import type { ReactNode } from "react";
import { definePdpTemplate, type PdpTemplateProps } from "@/lib/storefront/templates";
import { FavoriteButton } from "@/ui/components/favorites/favorite-button";
import { ProductRouteSkeleton } from "@/ui/components/pdp/product-route-skeleton";
import { BestsellerBadge } from "@/ui/components/ui/sale-label";
import { GiftCardEyebrow, GiftCardHowItWorks, GiftCardVisual } from "@/ui/components/pdp/gift-card-info";

/**
 * MURIDEEN PDP — balanced editorial split.
 * Desktop: photography left (sticky, 7/12), product information + purchase right (5/12).
 * Mobile: gallery → name/price → variants → add to cart → details (the buy box keeps
 * Saleor's variant/stock validation; the sticky purchase bar sits above the bottom nav).
 */
function MurideenPdpLayout({ product, slots }: PdpTemplateProps): ReactNode {
	// MURIDEEN gift card (digital): a drawn card instead of photographs, and how it works.
	const isGiftCard = product.extensions?.isGiftCard === true;
	return (
		<div className="flex flex-col bg-background">
			<div className="container-content flex-1 pb-section-sm pt-3 sm:pt-6 lg:pt-8">
				<div className="mb-5 hidden sm:block">{slots.breadcrumbs}</div>

				<div className="grid gap-6 lg:grid-cols-12 lg:gap-14">
					<div className="min-w-0 lg:sticky lg:top-[calc(var(--header-height)_+_1.5rem)] lg:col-span-7 lg:self-start">
						{isGiftCard ? <GiftCardVisual /> : null}
						{/* The gallery stays placed once; a gift card has no photographs to show. */}
						<div className={isGiftCard ? "hidden" : undefined}>{slots.gallery}</div>
					</div>

					<div className="flex min-w-0 flex-col gap-3 lg:col-span-5 lg:pt-2">
						<div className="order-1 flex items-center justify-between gap-3">
							{/* Category is rendered by the buy box; only merchandising flags here. */}
							<div className="flex min-w-0 items-center gap-2">
								{isGiftCard ? <GiftCardEyebrow /> : null}
								{product.isBestseller ? <BestsellerBadge /> : null}
							</div>
							<FavoriteButton
								slug={product.slug}
								productName={product.name}
								variant="inline"
								className="h-11 w-11"
							/>
						</div>

						<h1 className="order-2 text-balance text-h1 text-foreground">{product.name}</h1>

						{slots.buyBox}

						{isGiftCard ? (
							<div className="order-4 mt-6">
								<GiftCardHowItWorks />
							</div>
						) : null}
						<div className={isGiftCard ? "order-4 mt-8 [&_.pdp-shipping-policy]:hidden" : "order-4 mt-8"}>
							{slots.attributes}
						</div>
					</div>
				</div>
			</div>
		</div>
	);
}

export const murideenPdp = definePdpTemplate({
	id: "murideen",
	gallery: "standard",
	Layout: MurideenPdpLayout,
	Skeleton: ProductRouteSkeleton,
});
