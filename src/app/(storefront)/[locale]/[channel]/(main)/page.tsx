import { Suspense } from "react";
import { brandConfig } from "@/config/brand";
import { getStorefrontContent } from "@/lib/content/server";
import {
	getCollectionsByIds,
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

type HeroVisual = { image: string; mobileImage: string; alt: string };

/**
 * Resolve the hero CTA to a real, channel-visible route: the configured collection,
 * else the first featured collection, else the catalogue. Never a hardcoded slug.
 * With « Image de la collection sélectionnée », also returns that collection's current cover
 * image (read from Saleor at render time, never copied); `null` → the signature motif.
 */
async function resolveHero(
	channel: string,
	locale: string,
	hero: {
		collectionSlug?: string;
		collectionId?: string;
		ctaTarget?: "collection" | "all";
		useCollectionImage?: boolean;
	},
	featured: readonly CollectionCardView[],
): Promise<{ href: string; visual: HeroVisual | null }> {
	if (hero.ctaTarget === "all") return { href: "/products", visual: null };
	if (hero.collectionId) {
		const [match] = await getCollectionsByIds(channel, locale, [hero.collectionId]);
		if (match)
			return {
				href: `/collections/${match.urlSlug}`,
				visual:
					hero.useCollectionImage && match.cover
						? { image: match.cover.url, mobileImage: match.cover.mobileUrl, alt: match.cover.alt }
						: null,
			};
	}
	// The chosen collection is unavailable: same CTA fallbacks, and the signature motif (the
	// fallback collection is not the one the merchant chose its image from).
	const heroSlug = hero.collectionSlug;
	if (heroSlug?.trim()) {
		const [match] = await getFeaturedCollections(channel, locale, [heroSlug]);
		if (match) return { href: `/collections/${match.urlSlug}`, visual: null };
	}
	const first = featured[0];
	return { href: first ? `/collections/${first.urlSlug}` : "/products", visual: null };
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
		!featuredCollections.enabled
			? Promise.resolve([])
			: featuredCollections.collectionIds !== undefined
				? getCollectionsByIds(channel, locale, featuredCollections.collectionIds)
				: getFeaturedCollections(channel, locale, featuredCollections.collectionSlugs),
		featuredProducts.enabled
			? getFeaturedProductsForHome(channel, locale, featuredProducts)
			: Promise.resolve([]),
	]);
	const { href: heroHref, visual } = await resolveHero(channel, locale, hero, collections);

	return (
		<>
			<BissapHero
				eyebrow={hero.eyebrow}
				heading={hero.heading}
				subheading={hero.subheading}
				cta={{ label: hero.primaryCtaLabel, href: heroHref }}
				image={hero.useCollectionImage ? (visual?.image ?? null) : hero.backgroundImage}
				mobileImage={hero.useCollectionImage ? (visual?.mobileImage ?? null) : hero.mobileImage}
				imageAlt={hero.useCollectionImage ? (visual?.alt ?? "") : hero.imageAlt}
				imagePosition={hero.useCollectionImage ? "center" : hero.imagePosition}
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
