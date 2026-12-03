import type { PartialStorefrontContent } from "@/lib/content/saleor/types";
import type { StorefrontContent } from "@/lib/content/types";

/** Keep base array when override is missing or empty (unset Saleor list fields). */
function coalesceArray<T>(override: readonly T[] | undefined, base: readonly T[]): readonly T[] {
	if (override === undefined || override.length === 0) {
		return base;
	}
	return override;
}

function mergePayment(
	base: StorefrontContent["payment"],
	override: PartialStorefrontContent["payment"],
): StorefrontContent["payment"] {
	const manual = override?.manualSettlement;
	return {
		manualSettlement: {
			...base.manualSettlement,
			...manual,
			instructions: coalesceArray(
				manual?.instructions as readonly string[] | undefined,
				base.manualSettlement.instructions,
			),
		},
	};
}

/** Deep-merge partial storefront content over defaults (Saleor / URL providers). */
export function mergeStorefrontContent(
	base: StorefrontContent,
	override: PartialStorefrontContent | null | undefined,
): StorefrontContent {
	if (!override) return base;

	return {
		version: base.version,
		policies: {
			shipping: {
				...base.policies.shipping,
				...override.policies?.shipping,
			},
			returns: {
				...base.policies.returns,
				...override.policies?.returns,
			},
		},
		contact: {
			...base.contact,
			...override.contact,
			pages: { ...base.contact.pages, ...override.contact?.pages },
		},
		payment: mergePayment(base.payment, override.payment),
		chrome: {
			...base.chrome,
			...override.chrome,
			announcementBar: {
				...base.chrome.announcementBar,
				...override.chrome?.announcementBar,
			},
			nav: {
				...base.chrome.nav,
				...override.chrome?.nav,
			},
		},
		surfaces: {
			homepage: {
				...base.surfaces.homepage,
				...override.surfaces?.homepage,
				hero: { ...base.surfaces.homepage.hero, ...override.surfaces?.homepage?.hero },
				featuredCollections: {
					...base.surfaces.homepage.featuredCollections,
					...override.surfaces?.homepage?.featuredCollections,
					collectionSlugs: coalesceArray(
						override.surfaces?.homepage?.featuredCollections?.collectionSlugs,
						base.surfaces.homepage.featuredCollections.collectionSlugs,
					),
				},
				featuredProducts: {
					...base.surfaces.homepage.featuredProducts,
					...override.surfaces?.homepage?.featuredProducts,
					productSlugs: coalesceArray(
						override.surfaces?.homepage?.featuredProducts?.productSlugs,
						base.surfaces.homepage.featuredProducts.productSlugs,
					),
				},
				featuredCollection: {
					...base.surfaces.homepage.featuredCollection,
					...override.surfaces?.homepage?.featuredCollection,
				},
				categories: {
					...base.surfaces.homepage.categories,
					...override.surfaces?.homepage?.categories,
				},
				photoCredits: coalesceArray(
					override.surfaces?.homepage?.photoCredits,
					base.surfaces.homepage.photoCredits,
				),
				brandStory: {
					...base.surfaces.homepage.brandStory,
					...override.surfaces?.homepage?.brandStory,
					paragraphs: coalesceArray(
						override.surfaces?.homepage?.brandStory?.paragraphs,
						base.surfaces.homepage.brandStory.paragraphs,
					),
				},
				values: {
					...base.surfaces.homepage.values,
					...override.surfaces?.homepage?.values,
					columns: coalesceArray(
						override.surfaces?.homepage?.values?.columns,
						base.surfaces.homepage.values.columns,
					),
				},
				editorial: {
					...base.surfaces.homepage.editorial,
					...override.surfaces?.homepage?.editorial,
					paragraphs: coalesceArray(
						override.surfaces?.homepage?.editorial?.paragraphs,
						base.surfaces.homepage.editorial.paragraphs,
					),
				},
			},
			about: {
				...base.surfaces.about,
				...override.surfaces?.about,
				paragraphs: coalesceArray(override.surfaces?.about?.paragraphs, base.surfaces.about.paragraphs),
				founder:
					override.surfaces?.about?.founder?.name && override.surfaces.about.founder.bio?.length
						? {
								name: override.surfaces.about.founder.name,
								role: override.surfaces.about.founder.role,
								bio: override.surfaces.about.founder.bio,
								image: override.surfaces.about.founder.image ?? null,
							}
						: (base.surfaces.about.founder ?? null),
			},
			collections: {
				...base.surfaces.collections,
				...override.surfaces?.collections,
			},
			products: {
				...base.surfaces.products,
				...override.surfaces?.products,
			},
			cart: {
				...base.surfaces.cart,
				...override.surfaces?.cart,
				empty: { ...base.surfaces.cart.empty, ...override.surfaces?.cart?.empty },
				trust: { ...base.surfaces.cart.trust, ...override.surfaces?.cart?.trust },
				drawer: { ...base.surfaces.cart.drawer, ...override.surfaces?.cart?.drawer },
			},
			checkout: {
				...base.surfaces.checkout,
				...override.surfaces?.checkout,
				emptyCart: {
					...base.surfaces.checkout.emptyCart,
					...override.surfaces?.checkout?.emptyCart,
				},
				emptySession: {
					...base.surfaces.checkout.emptySession,
					...override.surfaces?.checkout?.emptySession,
				},
				trust: {
					...base.surfaces.checkout.trust,
					...override.surfaces?.checkout?.trust,
				},
			},
		},
	};
}
