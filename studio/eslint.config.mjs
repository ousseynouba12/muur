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
	"lib/merchant-settings/settlement",
	// Pure content configuration (no data layer): the homepage merchandising the storefront
	// renders, read to protect collections it names from deletion.
	"lib/content/defaults",
	"config/payment-brand-assets",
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
