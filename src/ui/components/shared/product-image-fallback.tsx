import { BrandMonogram } from "@/ui/components/brand";
import { cn } from "@/lib/utils";

/**
 * Bissap placeholder for a product without usable media (none in Saleor, or the file
 * failed to load): Dusty Petal monogram on the soft petal surface. Decorative — the
 * surrounding link / product name carries the accessible label.
 */
export function ProductImageFallback({ className }: { className?: string }) {
	return (
		<div
			aria-hidden="true"
			className={cn("absolute inset-0 flex items-center justify-center bg-secondary text-petal", className)}
		>
			<BrandMonogram className="h-auto w-[34%] max-w-16" />
		</div>
	);
}
