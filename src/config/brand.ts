/**
 * Brand Configuration
 *
 * Centralized branding settings for the storefront.
 * Update these values when customizing for a new store.
 *
 * @example
 * ```tsx
 * import { brandConfig } from "@/config/brand";
 *
 * <title>{brandConfig.siteName}</title>
 * <Suspense><CopyrightText /></Suspense> // never `new Date()` during render (sync IO under Cache Components)
 * ```
 */

export const brandConfig = {
	/** Site name used in titles, metadata, and headers */
	siteName: "MURIDEEN",

	/** Legal entity name for copyright notices */
	copyrightHolder: "MURIDEEN by Bousso Sally",

	/** Organization name for structured data (JSON-LD) */
	organizationName: "MURIDEEN by Bousso Sally",

	/** Default brand name for products without a brand */
	defaultBrand: "MURIDEEN",

	/** Tagline/description for the store */
	tagline: "Mode féminine contemporaine, pensée au Sénégal.",

	/** Homepage meta description */
	description:
		"MURIDEEN by Bousso Sally — maison de mode féminine contemporaine sénégalaise. Robes, ensembles et silhouettes libres.",

	/** Logo aria-label for accessibility */
	logoAriaLabel: "MURIDEEN — accueil",

	/** Title template - %s will be replaced with page title */
	titleTemplate: "%s | MURIDEEN",

	/** Social media handles */
	social: {
		/** Twitter/X handle (without @) - set to null to disable */
		twitter: null as string | null,
		/** Instagram handle (without @) - set to null to disable */
		instagram: "murideen___" as string | null,
		/** Facebook page URL - set to null to disable */
		facebook: null as string | null,
	},
} as const;

/**
 * Helper to format page title using brand template.
 */
export function formatPageTitle(title: string): string {
	return brandConfig.titleTemplate.replace("%s", title);
}

/**
 * Get copyright text with specified year.
 * Render through `CopyrightText` inside `<Suspense>`: it calls `io()` before reading the clock.
 */
export function getCopyrightText(year: number = new Date().getFullYear()): string {
	return `© ${year} ${brandConfig.copyrightHolder}. Tous droits réservés.`;
}
