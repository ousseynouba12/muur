import { cn } from "@/lib/utils";

/** `fluid` follows the parent font size (1em), e.g. inside a container-scaled card. */
export type BrandWordmarkSize = "sm" | "md" | "lg" | "fluid";

export interface BrandWordmarkProps {
	className?: string;
	size?: BrandWordmarkSize;
	/** Show the BY BOUSSO BALLY line (hide in tight mobile headers if needed). */
	withSubtitle?: boolean;
	/** Render the visible name as decorative (when an outer link already names it). */
	decorative?: boolean;
}

const sizes: Record<BrandWordmarkSize, { word: string; sub: string }> = {
	sm: { word: "text-[1.375rem]", sub: "text-[0.5rem] tracking-[0.32em]" },
	md: { word: "text-[1.75rem]", sub: "text-[0.5625rem] tracking-[0.34em]" },
	lg: { word: "text-[2.75rem] sm:text-[3.25rem]", sub: "text-[0.6875rem] tracking-[0.38em]" },
	fluid: { word: "text-[length:1em]", sub: "text-[length:0.25em] tracking-[0.36em]" },
};

/**
 * Temporary digital wordmark: lowercase "murideen." set in Fraunces with the
 * BY BOUSSO BALLY subtitle in Plus Jakarta Sans. Live text (not an image) so it
 * stays crisp, accessible and inherits `currentColor` on any surface. Replace with
 * the approved logo asset once final brand files are delivered.
 */
export function BrandWordmark({
	className,
	size = "md",
	withSubtitle = true,
	decorative,
}: BrandWordmarkProps) {
	const s = sizes[size];
	return (
		<span
			className={cn("inline-flex flex-col items-center leading-none", className)}
			aria-hidden={decorative ? true : undefined}
		>
			<span className={cn("font-display font-medium lowercase tracking-[-0.02em]", s.word)}>
				murideen<span className="text-hibiscus">.</span>
			</span>
			{withSubtitle ? (
				<span className={cn("mt-1 font-sans font-semibold uppercase opacity-80", s.sub)}>
					by Bousso Bally
				</span>
			) : null}
		</span>
	);
}
