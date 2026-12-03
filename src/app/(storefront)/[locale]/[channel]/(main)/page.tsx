import { Suspense } from "react";
import { brandConfig } from "@/config/brand";
import { getStorefrontContent } from "@/lib/content/server";
import {
	getFeaturedCollections,
	getFeaturedProductsForHome,
	type CollectionCardView,
} from "@/lib/custom/storefront-merch";
import { toProductCardData } from "@/lib/listing/providers/saleor/to-card";
import { BissapHero } from "@/ui/sections/bissap-hero/bissap-hero";
import { FeaturedCollections } from "@/ui/sections/featured-collections/featured-collections";
import { FeaturedProducts } from "@/ui/sections/featured-products/featured-products";

export const metadata = {
	description: brandConfig.description,
};

// Prefetch: default (auto). With global `partialPrefetching`, viewport links already get the
// homepage App Shell. No link uses `prefetch={true}` to "/".

type HomeParams = Promise<{ locale: string; channel: string }>;

/** Fold-height placeholder so client-nav App Shells keep layout while URL data resolves. */
function HomePageFallback() {
	return (
		<div aria-hidden="true" className="pt-3 sm:pt-4 lg:pt-6">
			<div className="container-wide">
				<div className="grid min-h-[32rem] animate-pulse overflow-hidden rounded-card bg-primary/90 lg:min-h-[min(40rem,calc(100svh-var(--chrome-offset)-3rem))]" />
			</div>
			<div className="container-wide py-section-sm">
				<div className="mb-8 h-8 w-56 animate-pulse rounded-full bg-muted" />
				<div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-4 lg:gap-6">
					{[0, 1, 2, 3].map((i) => (
						<div key={i} className="aspect-[4/5] animate-pulse rounded-image bg-muted" />
					))}
				</div>
			</div>
		</div>
	);
}

/**
 * Resolve the hero CTA to a real, channel-visible route: the configured collection,
 * else the first featured collection, else the catalogue. Never a hardcoded slug.
 */
async function resolveHeroHref(
	channel: string,
	locale: string,
	heroSlug: string | undefined,
	featured: readonly CollectionCardView[],
): Promise<string> {
	if (heroSlug?.trim()) {
		const [match] = await getFeaturedCollections(channel, locale, [heroSlug]);
		if (match) return `/collections/${match.urlSlug}`;
	}
	const first = featured[0];
	return first ? `/collections/${first.urlSlug}` : "/products";
}

/**
 * MURIDEEN homepage — short and focused: hero → Nos collections. → À découvrir.
 * (announcement bar, header, footer and bottom nav come from the browse layout).
 * Every block reads the content provider; every entity is channel-validated Saleor data.
 */
async function HomePageContent({ params }: { params: HomeParams }) {
	const { locale, channel } = await params;
	const content = await getStorefrontContent(channel, locale);
	const { hero, featuredCollections, featuredProducts } = content.surfaces.homepage;

	const [collections, products] = await Promise.all([
		featuredCollections.enabled
			? getFeaturedCollections(channel, locale, featuredCollections.collectionSlugs)
			: Promise.resolve([]),
		featuredProducts.enabled
			? getFeaturedProductsForHome(channel, locale, featuredProducts)
			: Promise.resolve([]),
	]);
	const heroHref = await resolveHeroHref(channel, locale, hero.collectionSlug, collections);

	return (
		<>
			<BissapHero
				eyebrow={hero.eyebrow}
				heading={hero.heading}
				subheading={hero.subheading}
				cta={{ label: hero.primaryCtaLabel, href: heroHref }}
				image={hero.backgroundImage}
				mobileImage={hero.mobileImage}
				imageAlt={hero.imageAlt}
			/>

			<FeaturedCollections
				locale={locale}
				heading={featuredCollections.heading}
				ctaLabel={featuredCollections.ctaLabel}
				collections={collections}
			/>

			<FeaturedProducts
				heading={featuredProducts.heading}
				ctaLabel={featuredProducts.ctaLabel}
				products={products.map((product) => toProductCardData(product, locale, channel))}
			/>
		</>
	);
}

/**
 * Sync page shell — `params` are URL data and must stay behind Suspense for a shared
 * instant App Shell (Next.js 16.3 Partial Prefetching).
 */
export default function Page({ params }: { params: HomeParams }) {
	return (
		<Suspense fallback={<HomePageFallback />}>
			<HomePageContent params={params} />
		</Suspense>
	);
}
