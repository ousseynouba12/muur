import { Suspense } from "react";
import { type Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { getStorefrontContent } from "@/lib/content/server";
import { getAllCollections } from "@/lib/custom/storefront-merch";
import { buildBrowsePageMetadata } from "@/lib/seo";
import { buildStorefrontPath } from "@/lib/storefront-path";
import { LinkWithChannel } from "@/ui/atoms/link-with-channel";
import { CollectionCard } from "@/ui/components/collection-card";
import { CategoryHero } from "@/ui/components/plp";
import { EmptyState } from "@/ui/components/shared/empty-state";
import { buttonClassName } from "@/ui/components/ui/button";

type PageProps = { params: Promise<{ locale: string; channel: string }> };

export async function generateMetadata(props: PageProps): Promise<Metadata> {
	const params = await props.params;
	const { surfaces } = await getStorefrontContent(params.channel, params.locale);
	return buildBrowsePageMetadata({
		title: surfaces.collections.title,
		description: surfaces.collections.description,
		locale: params.locale,
		channel: params.channel,
		pathSuffix: "/collections",
	});
}

function CollectionsGridSkeleton() {
	return (
		<div
			className="container-content grid grid-cols-2 gap-3 pb-section-md pt-6 md:grid-cols-3 md:gap-4 lg:grid-cols-4 lg:gap-6"
			aria-hidden="true"
		>
			{Array.from({ length: 4 }).map((_, i) => (
				<div key={i} className="aspect-[4/5] animate-pulse rounded-image bg-muted" />
			))}
		</div>
	);
}

/**
 * Every collection published in the current channel (not only the four featured on
 * the homepage). Cards open the real collection detail route.
 */
async function CollectionsGrid({ params: paramsPromise }: PageProps) {
	const params = await paramsPromise;
	const [collections, t, tHome] = await Promise.all([
		getAllCollections(params.channel, params.locale),
		getTranslations({ locale: params.locale, namespace: "collectionsIndex" }),
		getTranslations({ locale: params.locale, namespace: "home" }),
	]);

	if (collections.length === 0) {
		return (
			<EmptyState
				title={t("emptyTitle")}
				body={t("emptyBody")}
				action={
					<LinkWithChannel href="/products" className={buttonClassName({ asLink: true })}>
						{t("emptyCta")}
					</LinkWithChannel>
				}
			/>
		);
	}

	return (
		<ul className="container-content grid grid-cols-2 gap-x-3 gap-y-8 pb-section-md pt-6 md:grid-cols-3 md:gap-x-4 lg:grid-cols-4 lg:gap-x-6">
			{collections.map((collection, index) => (
				<li key={collection.id}>
					<CollectionCard
						name={collection.name}
						href={`/collections/${collection.urlSlug}`}
						image={collection.image}
						imageSrcSet={collection.imageSrcSet}
						imageAlt={collection.imageAlt}
						priority={index < 2}
						countLabel={
							collection.productCount ? tHome("collectionCount", { count: collection.productCount }) : null
						}
					/>
				</li>
			))}
		</ul>
	);
}

export default async function CollectionsPage(props: PageProps) {
	const params = await props.params;
	const [{ surfaces }, tListing, tNav] = await Promise.all([
		getStorefrontContent(params.channel, params.locale),
		getTranslations({ locale: params.locale, namespace: "productsListing" }),
		getTranslations({ locale: params.locale, namespace: "nav" }),
	]);

	return (
		<>
			<CategoryHero
				title={surfaces.collections.title}
				description={surfaces.collections.description}
				breadcrumbs={[
					{ label: tListing("breadcrumbHome"), href: buildStorefrontPath(params.locale, params.channel) },
					{ label: tNav("primary.collections") },
				]}
				breadcrumbAriaLabel={tNav("breadcrumbAriaLabel")}
			/>
			<Suspense fallback={<CollectionsGridSkeleton />}>
				<CollectionsGrid params={props.params} />
			</Suspense>
		</>
	);
}
