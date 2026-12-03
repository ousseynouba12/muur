/**
 * Third-party brand logos (Wave, Orange Money, WhatsApp), served from `public/brand/payments/`.
 *
 * Files are used as supplied by the merchant — never redrawn, recoloured or generated.
 * Provenance and outstanding production permissions are tracked in
 * docs/murideen/BRAND-ASSETS.md ("Logos des moyens de règlement"). Setting `src` to `null`
 * hides a logo everywhere (the UI then shows the method name alone, no placeholder).
 */
export type PaymentBrandId = "wave" | "orange_money" | "whatsapp";

/** Background the logo sits on: `light` (cards, warm white) or `dark` (Deep Bissap button). */
export type PaymentBrandSurface = "light" | "dark";

export type PaymentBrandAsset = {
	/** Public path of the file for light backgrounds, or `null` when no asset is available. */
	src: string | null;
	/** Variant supplied by the brand for dark backgrounds; falls back to `src` when absent. */
	srcOnDark?: string;
	/** Intrinsic aspect ratio (width / height) of the file, for layout without shift. */
	aspectRatio: number;
};

export const PAYMENT_BRAND_ASSETS: Record<PaymentBrandId, PaymentBrandAsset> = {
	// Provisional (development): App Store icon supplied by the merchant, cropped to the
	// icon tile only. Replace with the official file from Wave before production.
	wave: { src: "/brand/payments/wave.png", aspectRatio: 1 },
	// Supplied PNG (SeekLogo copy, not Orange's own kit) — confirm with Orange Money Sénégal.
	orange_money: { src: "/brand/payments/orange-money.png", aspectRatio: 1 },
	// Official WhatsApp Brand Resource Center glyphs (Digital RGB, 2026), unmodified SVG.
	whatsapp: {
		src: "/brand/payments/whatsapp-glyph-green.svg",
		srcOnDark: "/brand/payments/whatsapp-glyph-white.svg",
		aspectRatio: 1,
	},
};

export function paymentBrandSrc(
	brand: PaymentBrandId,
	surface: PaymentBrandSurface = "light",
): string | null {
	const asset = PAYMENT_BRAND_ASSETS[brand];
	if (!asset.src) return null;
	return surface === "dark" ? (asset.srcOnDark ?? asset.src) : asset.src;
}
