/**
 * MURIDEEN Studio — same Bissap design system as the storefront: the root Tailwind config
 * (tokens → CSS variables from src/styles/brand.css) is reused as-is. Studio only adds a
 * white `surface` (cards, dialogs, form fields) to stand out from the near-white workspace,
 * and scans its own pages plus the reused storefront primitives.
 */
const base = require("../tailwind.config.cjs");

/** @type {import('tailwindcss').Config} */
module.exports = {
	...base,
	content: [
		"./src/**/*.{ts,tsx}",
		"../src/ui/components/ui/**/*.{ts,tsx}",
		"../src/ui/components/brand/**/*.{ts,tsx}",
	],
	theme: {
		...base.theme,
		extend: {
			...base.theme.extend,
			colors: {
				...base.theme.extend.colors,
				surface: "oklch(var(--studio-surface) / <alpha-value>)",
			},
		},
	},
};
