import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";
import { BrandSignature, type BrandSignatureTone } from "./brand-signature";

export type BrandLoaderSize = "inline" | "compact" | "page";

export interface BrandLoaderProps {
	size?: BrandLoaderSize;
	tone?: BrandSignatureTone;
	/** Visible caption under page loaders. Screen readers always get the status label. */
	label?: string;
	className?: string;
}

const sizeClasses: Record<BrandLoaderSize, string> = {
	inline: "w-5",
	compact: "w-10",
	page: "w-24 sm:w-28",
};

/**
 * Breathing MURIDEEN signature (SVG + CSS keyframes in brand.css, ~3s ease-in-out).
 * Loops expand/contract and turn slightly; the M stays still. Honours
 * `prefers-reduced-motion` (opacity pulse only). Never add artificial delays to
 * show it — prefer skeletons for grids; use this for genuinely pending work.
 */
export function BrandLoader({ size = "compact", tone = "default", label, className }: BrandLoaderProps) {
	const t = useTranslations("common.loading");
	const srLabel = label ?? t("label");

	if (size === "page") {
		return (
			<div
				role="status"
				aria-live="polite"
				className={cn("flex min-h-[50vh] flex-col items-center justify-center gap-5 px-6", className)}
			>
				<BrandSignature animated tone={tone} className={sizeClasses.page} strokeWidth={1} />
				{label ? <p className="text-sm text-muted-foreground">{label}</p> : null}
				<span className="sr-only">{srLabel}</span>
			</div>
		);
	}

	return (
		<span role="status" aria-live="polite" className={cn("inline-flex items-center", className)}>
			<BrandSignature animated tone={tone} className={sizeClasses[size]} strokeWidth={1.2} />
			<span className="sr-only">{srLabel}</span>
		</span>
	);
}
