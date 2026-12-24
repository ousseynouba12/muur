import {
	instagramUrl,
	tiktokUrl,
	splitParagraphs,
	type StorefrontSettings,
} from "@/lib/merchant-settings/storefront";
import type { StorefrontContent } from "@/lib/content/types";

/**
 * Overlay « Ma vitrine » settings (channel metadata, saved from MURIDEEN Studio) on the
 * storefront content (code defaults ← Saleor Models). Precedence: Studio > Models > defaults.
 *
 * Only sections the merchant has saved change; everything else keeps the existing default
 * content. Pure function — the content shape and layout stay code-owned.
 */
export function applyStorefrontSettings(
	content: StorefrontContent,
	settings: StorefrontSettings,
): StorefrontContent {
	const { hero, announcement, featuredCollections, featuredProducts, about } = settings;
	const homepage = content.surfaces.homepage;
	return {
		...content,
		settingsRevision: settings.revision,
		contact: {
			...content.contact,
			...(settings.instagram !== undefined
				? { instagram: settings.instagram ? instagramUrl(settings.instagram) : null }
				: {}),
			...(settings.tiktok !== undefined
				? { tiktok: settings.tiktok ? tiktokUrl(settings.tiktok) : null }
				: {}),
			...(settings.email !== undefined ? { email: settings.email } : {}),
		},
		chrome: {
			...content.chrome,
			announcementBar: announcement
				? { ...content.chrome.announcementBar, enabled: announcement.enabled, message: announcement.message }
				: content.chrome.announcementBar,
		},
		surfaces: {
			...content.surfaces,
			homepage: {
				...homepage,
				hero: hero
					? {
							...homepage.hero,
							heading: hero.heading || homepage.hero.heading,
							subheading: hero.subheading,
							primaryCtaLabel: hero.ctaLabel || homepage.hero.primaryCtaLabel,
							ctaTarget: hero.destination.type,
							collectionId:
								hero.destination.type === "collection" ? hero.destination.collectionId : undefined,
							collectionSlug: "",
							// `collection`: resolved at render time from the CTA collection's cover image.
							useCollectionImage: hero.imageSource === "collection",
							backgroundImage: hero.imageSource === "custom" ? (hero.image?.url ?? null) : null,
							// The art-directed mobile crop belonged to the replaced visual.
							mobileImage: null,
							imageAlt: hero.imageSource === "custom" ? (hero.image?.alt ?? "") : "",
							imagePosition: hero.imageSource === "custom" ? (hero.image?.position ?? "center") : "center",
						}
					: homepage.hero,
				featuredCollections: featuredCollections
					? {
							...homepage.featuredCollections,
							enabled: true,
							collectionIds: featuredCollections.collectionIds,
						}
					: homepage.featuredCollections,
				featuredProducts: featuredProducts
					? {
							...homepage.featuredProducts,
							enabled: true,
							mode: featuredProducts.mode,
							productIds: featuredProducts.productIds,
						}
					: homepage.featuredProducts,
			},
			about: about
				? {
						...content.surfaces.about,
						title: about.title || content.surfaces.about.title,
						intro: about.intro,
						paragraphs: splitParagraphs(about.body),
						image: about.image?.url ?? null,
						imageAlt: about.image?.alt ?? "",
					}
				: content.surfaces.about,
		},
	};
}
