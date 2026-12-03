import { Fraunces, Plus_Jakarta_Sans } from "next/font/google";
import { cn } from "@/lib/utils";

/**
 * MURIDEEN typography (Bissap design system).
 *
 * - **Fraunces** — editorial display (hero, section headings, brand statements).
 *   Variable font: one file covers every weight, optical size via `font-optical-sizing`.
 * - **Plus Jakarta Sans** — interface (nav, product names, prices, forms, checkout).
 *   Variable font, latin subset only.
 *
 * Both are self-hosted by `next/font` at build time (no runtime Google request) and
 * exposed as CSS variables consumed by `--font-display` / `--font-sans` in brand.css.
 * Geist Mono stays imported only by checkout / `global-error` (codes, order numbers).
 */
const fraunces = Fraunces({
	subsets: ["latin"],
	variable: "--font-fraunces",
	display: "swap",
	style: ["normal", "italic"],
	axes: ["opsz"],
	adjustFontFallback: true,
});

const jakarta = Plus_Jakarta_Sans({
	subsets: ["latin"],
	variable: "--font-jakarta",
	display: "swap",
	adjustFontFallback: true,
});

export type RootHtmlFontProps = {
	lang: string;
	className: string;
	/** Dismiss island may set attrs/styles on `<html>` after click. */
	suppressHydrationWarning: true;
};

/** Shared `<html>` font classes for every root layout (browse, checkout, root). */
export function getRootHtmlFontProps(htmlLang: string): RootHtmlFontProps {
	return {
		lang: htmlLang,
		className: cn(fraunces.variable, jakarta.variable, "min-h-dvh"),
		suppressHydrationWarning: true,
	};
}
