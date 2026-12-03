import { cn } from "@/lib/utils";
import { BrandWordmark, type BrandWordmarkProps } from "@/ui/components/brand/brand-wordmark";

/**
 * Shared Logo — the MURIDEEN wordmark (live text, `currentColor`).
 * Used by the browse header, footer and checkout header.
 *
 * @example
 * <Logo />            // Deep Bissap on light surfaces
 * <Logo inverted />   // Warm White on Deep Bissap bands
 */
interface LogoProps {
	className?: string;
	/** Accessible label for the logo */
	ariaLabel?: string;
	/** Light logo for dark/inverted backgrounds (footer) */
	inverted?: boolean;
	size?: BrandWordmarkProps["size"];
	withSubtitle?: boolean;
}

export const Logo = ({
	className,
	ariaLabel = "MURIDEEN by Bousso Sally",
	inverted = false,
	size = "sm",
	withSubtitle = true,
}: LogoProps) => {
	return (
		<span
			role={ariaLabel ? "img" : undefined}
			aria-label={ariaLabel || undefined}
			aria-hidden={ariaLabel ? undefined : true}
			className={cn(inverted ? "text-warm-white" : "text-foreground", "inline-flex", className)}
		>
			<BrandWordmark size={size} withSubtitle={withSubtitle} decorative />
		</span>
	);
};
