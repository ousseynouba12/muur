import { cn } from "@/lib/utils";
import { productGridDesktopClassName, type ProductGridDesktopColumns } from "./product-grid";

export function ProductsGridSkeleton({
	className,
	desktopColumns = 4,
	itemCount = 8,
}: {
	className?: string;
	desktopColumns?: ProductGridDesktopColumns;
	itemCount?: number;
}) {
	return (
		<div className={cn("container-content py-8", className)}>
			<div
				className={cn(
					"grid grid-cols-2 gap-3 md:gap-4 lg:gap-6",
					productGridDesktopClassName[desktopColumns],
				)}
				data-testid="ProductListSkeleton"
			>
				{Array.from({ length: itemCount }).map((_, i) => (
					<div key={i} className="animate-pulse rounded-card bg-card p-1.5 sm:p-2">
						<div className="aspect-[3/4] rounded-image bg-muted" />
						<div className="space-y-2 px-1.5 pb-1.5 pt-3">
							<div className="h-3.5 w-3/4 rounded-full bg-muted" />
							<div className="h-3.5 w-1/3 rounded-full bg-muted" />
						</div>
					</div>
				))}
			</div>
		</div>
	);
}
