import { brandConfig } from "@/config/brand";
import { STOREFRONT_CONTENT_VERSION, type StorefrontContent } from "@/lib/content/types";

/**
 * MURIDEEN — code fallback for all storefront editorial copy (French).
 *
 * This is the typed, centralized content configuration for the initial version.
 * Saleor Models (CONTENT_PROVIDER=saleor) — and later MURIDEEN Studio — overlay
 * partials on top of it via `mergeStorefrontContent`; empty values never wipe these.
 *
 * Rules:
 * - Copy only. Brand colours, fonts and layouts are code-owned and never configurable.
 * - Referenced entities (collections, products) are Saleor slugs; anything unpublished
 *   or unavailable in the current channel is dropped at render time.
 * - Unverified facts (phone, e-mail, delivery/returns policies) stay `null` until the
 *   brand confirms them — the UI hides what is not set.
 *
 * Export to Configurator seed after editing: `pnpm content:export-seed`.
 */
export const defaultStorefrontContent = {
	version: STOREFRONT_CONTENT_VERSION,
	// Channel-wide facts. `null` threshold = no free-shipping programme is advertised
	// (no progress bar, no "free delivery over" claim) until the brand defines one.
	policies: {
		shipping: {
			freeShippingThreshold: null,
		},
		returns: {
			windowDays: 14,
		},
	},
	contact: {
		instagram: `https://www.instagram.com/${brandConfig.social.instagram}/`,
		email: null,
		pages: {
			contact: null,
			delivery: null,
			returns: null,
			legal: null,
			privacy: null,
		},
	},
	// Manual settlement (Senegal launch): orders are placed unpaid, then settled by Wave or
	// Orange Money outside the site. Numbers, holders and WhatsApp are merchant settings
	// (Saleor channel metadata — src/lib/merchant-settings), never content defaults.
	payment: {
		manualSettlement: {
			enabled: true,
			instructions: [],
			infoMessage: null,
		},
	},
	chrome: {
		announcementBar: {
			enabled: true,
			id: "",
			// Illustrative message — not a verified delivery policy. Edit or disable before launch.
			message: "Livraison disponible partout au Sénégal",
			href: null,
			linkLabel: null,
			dismissible: false,
		},
		nav: {
			allProductsLabel: "Tout",
			viewAllLabel: "Voir tout — {label}",
		},
	},
	surfaces: {
		homepage: {
			hero: {
				eyebrow: "La nouvelle collection",
				heading: "Libre d'être soi.",
				subheading: "Des silhouettes libres. Une identité affirmée.",
				primaryCtaLabel: "Découvrir la collection",
				// Approved editorial photography goes here (see docs/murideen/BRAND-ASSETS.md).
				backgroundImage: null,
				mobileImage: null,
				imageAlt: "",
				// Saleor collection slug; empty → first featured collection → catalogue.
				collectionSlug: "",
			},
			featuredCollections: {
				enabled: true,
				heading: "Nos collections.",
				ctaLabel: "Tout voir",
				// Ordered slugs (max 4). Empty → first published collections of the channel.
				collectionSlugs: [],
			},
			featuredProducts: {
				enabled: true,
				heading: "À découvrir.",
				ctaLabel: "Tout voir",
				mode: "automatic",
				// Manual selection (max 8), preserved while mode is "automatic".
				productSlugs: [],
			},
			// --- Legacy Paper homepage blocks (kept for Saleor Model compatibility; not rendered) ---
			featuredCollection: {
				heading: "À découvrir.",
				collectionSlug: "featured-products",
				limit: 8,
			},
			categories: {
				heading: "Nos catégories",
			},
			photoCredits: [],
			brandStory: {
				heading: "MURIDEEN",
				paragraphs: [brandConfig.tagline],
			},
			values: {
				heading: "La maison",
				columns: [],
				columnsDesktop: 3,
			},
			editorial: {
				heading: "La maison",
				paragraphs: [brandConfig.tagline],
				imagePosition: "right",
				ctaLabel: "Découvrir les collections",
				image: null,
				imageAlt: "",
			},
		},
		about: {
			eyebrow: "La maison",
			title: "MURIDEEN by Bousso Sally.",
			intro: "Une maison de mode féminine contemporaine, née au Sénégal.",
			// Placeholder structure — replace with the brand's approved texts. No invented biography.
			paragraphs: [
				"MURIDEEN imagine des silhouettes libres pour des femmes qui affirment leur identité.",
				"Chaque création célèbre la féminité, l'élégance et l'authenticité d'une identité africaine contemporaine.",
			],
			image: null,
			imageAlt: "",
			founder: null,
		},
		collections: {
			title: "Nos collections.",
			description: "Des histoires de matières, de couleurs et de silhouettes.",
		},
		products: {
			title: "Le vestiaire.",
			description: "Toutes nos créations, à votre rythme.",
		},
		cart: {
			empty: {
				title: "Votre panier est vide",
				body: "Prenez le temps de découvrir nos créations.",
				ctaLabel: "Découvrir le vestiaire",
			},
			trust: {
				freeShippingPrefix: "Livraison offerte dès",
				returnsLabel: "Retours sous {returnsWindowDays} jours",
			},
			drawer: {
				title: "Votre panier",
				addForFreeShipping: "Plus que {amount} pour la livraison offerte",
				freeShippingQualified: "La livraison vous est offerte.",
			},
		},
		checkout: {
			emptyCart: {
				title: "Votre panier est vide",
				body: "Ajoutez une création à votre panier pour passer commande.",
				startShoppingLabel: "Découvrir le vestiaire",
				goBackLabel: "Retour",
			},
			emptySession: {
				title: "Votre panier est vide",
				message: "Ajoutez des créations depuis la boutique, puis revenez ici pour finaliser votre commande.",
			},
			marketingOptInLabel: "Recevoir les nouveautés MURIDEEN par e-mail",
			trust: {
				// No online payment at launch — an empty label hides the "secure payment" cue.
				secureCheckout: "",
				stripeProcessor: "Paiements traités par Stripe",
			},
		},
	},
} satisfies StorefrontContent;
