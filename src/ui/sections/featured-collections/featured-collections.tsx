import { getTranslations } from "next-intl/server";
import type { CollectionCardView } from "@/lib/custom/storefront-merch";
import { CollectionCard } from "@/ui/components/collection-card";
import { HorizontalRail } from "@/ui/components/shared/horizontal-rail";
import { Section } from "@/ui/sections/section";
import { SectionHeader } from "@/ui/sections/section-header";

export interface FeaturedCollectionsProps {
	locale: string;
	heading: string;
	ctaLabel: string;
	collections: readonly CollectionCardView[];
}

/**
 * "Nos collections." — up to four merchant-featured collections. Swipe rail on
 * mobile/tablet (2 / 3 visible), static grid on desktop. Hidden when empty.
 */
export async function FeaturedCollections({
	locale,
	heading,
	ctaLabel,
	collections,
}: FeaturedCollectionsProps) {
	if (collections.length === 0) return null;
	const t = await getTranslations({ locale, namespace: "home" });
	const headingId = "home-collections-heading";

	return (
		<Section spacing="sm" width="wide" aria-labelledby={headingId} className="pt-section-sm">
			<SectionHeader
				id={headingId}
				heading={heading}
				cta={{ label: ctaLabel, href: "/collections" }}
				className="mb-6 flex-row items-end justify-between sm:mb-8"
			/>
			<HorizontalRail label={heading} layout="collections">
				{collections.map((collection) => (
					<CollectionCard
						key={collection.id}
						name={collection.name}
						href={`/collections/${collection.urlSlug}`}
						image={collection.image}
						imageSrcSet={collection.imageSrcSet}
						imageAlt={collection.imageAlt}
						wideOnDesktop={collections.length <= 2}
						countLabel={
							collection.productCount ? t("collectionCount", { count: collection.productCount }) : null
						}
					/>
				))}
			</HorizontalRail>
		</Section>
	);
}
