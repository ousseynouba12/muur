import { cn } from "@/lib/utils";
import { MONOGRAM_PATH } from "./geometry";

export interface BrandMonogramProps {
	className?: string;
	/** Accessible name. Omit for a decorative mark. */
	title?: string;
}

/** The MURIDEEN M on its own. Inherits colour from `currentColor` (`text-*`). */
export function BrandMonogram({ className, title }: BrandMonogramProps) {
	return (
		<svg
			viewBox="76 78 48 44"
			className={cn("h-6 w-auto fill-current", className)}
			role={title ? "img" : undefined}
			aria-hidden={title ? undefined : true}
			aria-label={title}
			focusable="false"
		>
			<path d={MONOGRAM_PATH} />
		</svg>
	);
}
