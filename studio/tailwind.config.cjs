/**
 * MURIDEEN Studio — same Bissap design system as the storefront: the root Tailwind config
 * (tokens → CSS variables from src/styles/brand.css) is reused as-is; only the content
 * globs change so Studio pages and the reused storefront primitives are scanned.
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
};
