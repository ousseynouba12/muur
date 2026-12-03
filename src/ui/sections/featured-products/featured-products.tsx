import type { ProductCardData } from "@/ui/components/plp/product-card-data";
import { ProductCard } from "@/ui/components/plp/product-card";
import { HorizontalRail } from "@/ui/components/shared/horizontal-rail";
import { Section } from "@/ui/sections/section";
import { SectionHeader } from "@/ui/sections/section-header";

export interface FeaturedProductsProps {
	heading: string;
	ctaLabel: string;
	products: readonly ProductCardData[];
}

const RAIL_IMAGE_SIZES = "(max-width: 767px) 50vw, (max-width: 1023px) 33vw, 25vw";

/**
 * "À découvrir." — editorial selection (≤ 8, automatic or manual). Horizontal rail:
 * 2 / 3 / 4 cards visible, previous/next on desktop when more exist. Hidden when empty.
 * "Tout voir" opens the full catalogue (no separate page).
 */
export function FeaturedProducts({ heading, ctaLabel, products }: FeaturedProductsProps) {
	if (products.length === 0) return null;
	const headingId = "home-products-heading";

	return (
		<Section spacing="sm" width="wide" aria-labelledby={headingId} className="pb-section-md">
			<SectionHeader
				id={headingId}
				heading={heading}
				cta={{ label: ctaLabel, href: "/products" }}
				className="mb-6 flex-row items-end justify-between sm:mb-8"
			/>
			<HorizontalRail label={heading} layout="products">
				{products.map((product) => (
					<ProductCard key={product.id} product={product} imageSizes={RAIL_IMAGE_SIZES} />
				))}
			</HorizontalRail>
		</Section>
	);
}
