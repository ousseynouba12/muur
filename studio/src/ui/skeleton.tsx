import { cn } from "@/lib/utils";

/** Static placeholder block (no shimmer animation). */
export function Skeleton({ className }: { className?: string }) {
	return <div className={cn("rounded-md bg-muted", className)} aria-hidden="true" />;
}

export function PageSkeleton() {
	return (
		<div role="status" aria-live="polite" className="space-y-6">
			<span className="sr-only">Chargement…</span>
			<div className="space-y-2 border-b border-border pb-5">
				<Skeleton className="h-3 w-24" />
				<Skeleton className="h-7 w-56" />
				<Skeleton className="h-4 w-80 max-w-full" />
			</div>
			<div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
				{[0, 1, 2, 3].map((index) => (
					<Skeleton key={index} className="h-28" />
				))}
			</div>
			<Skeleton className="h-64" />
		</div>
	);
}
