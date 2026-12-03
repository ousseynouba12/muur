import { cn } from "@/lib/utils";
import {
	LOOP_ROTATIONS,
	LOOP_RX,
	LOOP_RY,
	MONOGRAM_PATH,
	SIGNATURE_CENTER,
	SIGNATURE_VIEWBOX,
} from "./geometry";

export type BrandSignatureTone = "default" | "inverse";

export interface BrandSignatureProps {
	className?: string;
	/** `default` on light surfaces (Deep Bissap M) · `inverse` on Deep Bissap bands (Warm White M). */
	tone?: BrandSignatureTone;
	/** Accessible name. Omit for a decorative mark (aria-hidden). */
	title?: string;
	/** Breathing animation — used by {@link BrandLoader}; static by default. */
	animated?: boolean;
	/** Loop stroke width in viewBox units (thin by design). */
	strokeWidth?: number;
}

const toneClasses: Record<BrandSignatureTone, { loops: string; accent: string; mark: string }> = {
	default: { loops: "stroke-petal", accent: "stroke-primary/40", mark: "fill-primary" },
	inverse: { loops: "stroke-petal/80", accent: "stroke-inverse/30", mark: "fill-warm-white" },
};

/**
 * Complete MURIDEEN signature: twelve elliptical loops (15° apart) around a centred M.
 * Pure SVG — scales without quality loss. Use selectively (footer, loaders, empty
 * states, order confirmation); never on every card or section.
 */
export function BrandSignature({
	className,
	tone = "default",
	title,
	animated = false,
	strokeWidth = 0.9,
}: BrandSignatureProps) {
	const colors = toneClasses[tone];
	const evenLoops = LOOP_ROTATIONS.filter((_, i) => i % 2 === 0);
	const oddLoops = LOOP_ROTATIONS.filter((_, i) => i % 2 === 1);

	const ellipse = (deg: number) => (
		<ellipse
			key={deg}
			cx={SIGNATURE_CENTER}
			cy={SIGNATURE_CENTER}
			rx={LOOP_RX}
			ry={LOOP_RY}
			transform={`rotate(${deg} ${SIGNATURE_CENTER} ${SIGNATURE_CENTER})`}
		/>
	);

	return (
		<svg
			viewBox={`0 0 ${SIGNATURE_VIEWBOX} ${SIGNATURE_VIEWBOX}`}
			className={cn("h-auto w-full", className)}
			role={title ? "img" : undefined}
			aria-hidden={title ? undefined : true}
			aria-label={title}
			focusable="false"
		>
			<g fill="none" strokeWidth={strokeWidth} vectorEffect="non-scaling-stroke">
				<g className={cn(colors.loops, animated && "murideen-loops")}>{evenLoops.map(ellipse)}</g>
				<g className={cn(colors.accent, animated && "murideen-loops-alt")}>{oddLoops.map(ellipse)}</g>
			</g>
			<path d={MONOGRAM_PATH} className={colors.mark} />
		</svg>
	);
}
