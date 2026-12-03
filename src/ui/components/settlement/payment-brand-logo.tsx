import {
	PAYMENT_BRAND_ASSETS,
	paymentBrandSrc,
	type PaymentBrandId,
	type PaymentBrandSurface,
} from "@/config/payment-brand-assets";
import { cn } from "@/lib/utils";

/**
 * Brand logo exactly as supplied (original colours, no filters or recolouring). Renders
 * nothing when no asset is registered. Decorative: the brand name is always rendered as
 * text next to it, so it is hidden from assistive technology.
 */
export function PaymentBrandLogo({
	brand,
	surface = "light",
	className,
}: {
	brand: PaymentBrandId;
	surface?: PaymentBrandSurface;
	className?: string;
}) {
	const src = paymentBrandSrc(brand, surface);
	if (!src) return null;
	const { aspectRatio } = PAYMENT_BRAND_ASSETS[brand];
	return (
		// eslint-disable-next-line @next/next/no-img-element -- local static SVG/PNG, no optimizer needed
		<img
			src={src}
			alt=""
			aria-hidden="true"
			width={Math.round(40 * aspectRatio)}
			height={40}
			className={cn("h-10 w-auto shrink-0 object-contain", className)}
			decoding="async"
		/>
	);
}
