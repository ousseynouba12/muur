import nextVitals from "eslint-config-next/core-web-vitals";

/**
 * Studio may reuse storefront code only through this explicit allowlist (design tokens,
 * fonts, UI primitives, brand components, pure validators). Everything else in the
 * storefront — its data layer, auth, checkout, content providers — is off limits.
 */
const STOREFRONT_ALLOWLIST = [
	"ui/components/ui/[a-z-]+",
	"ui/components/brand(?:/[a-z-]+)?",
	"lib/fonts",
	"lib/utils",
	// « Livraison » delivery contract (pure: keys, parsing, matching, validation).
	"lib/merchant-settings/delivery",
	"lib/merchant-settings/free-delivery",
	"lib/merchant-settings/settlement",
	// The order e-mails' payment-instruction snapshot (pure), written by Studio once a delivery
	// request's fee is confirmed — the same keys the storefront writes at checkout.
	"lib/manual-settlement/email-snapshot",
	"lib/manual-settlement/view",
	// Payment-confirmation e-mail rules shared with the storefront's ORDER_FULLY_PAID handler (pure).
	"lib/order-notifications/payment-confirmation",
	// « Ma vitrine » storefront settings contract (pure: keys, parsing, limits).
	"lib/merchant-settings/storefront",
	// Pure content configuration (no data layer): the homepage merchandising the storefront
	// renders, read to protect collections it names from deletion.
	"lib/content/defaults",
	"config/payment-brand-assets",
	// The footer's TikTok glyph (pure SVG), shown in the « Contact et réseaux » preview.
	"ui/atoms/tiktok-icon",
	// « Offre sur le panier » contract shared with the storefront: descriptor keys and parsing (pure),
	// order-level discount presentation (pure), and the hidden-code derivation from the shared
	// server-side secret (server-only, no data layer).
	"lib/promotions/auto-offers",
	"lib/promotions/display",
	"lib/promotions/auto-offer-code",
];

const config = [
	...nextVitals,
	{ ignores: [".next/**", "src/gql/**", "next-env.d.ts"] },
	{
		files: ["src/**/*.{ts,tsx}"],
		rules: {
			"no-restricted-imports": [
				"error",
				{
					patterns: [
						{
							regex: `^@/(?!(?:${STOREFRONT_ALLOWLIST.join("|")})$)`,
							message:
								"Studio may only import the allowlisted storefront modules (studio/eslint.config.mjs). Use @studio/* for Studio code.",
						},
						{
							group: ["../../src/*", "../../../src/*", "../../../../src/*"],
							message: "Import storefront modules through the @/ allowlist, not relative paths.",
						},
					],
				},
			],
		},
	},
];

export default config;
