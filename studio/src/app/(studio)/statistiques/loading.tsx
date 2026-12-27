import { Skeleton } from "@studio/ui/skeleton";

/** Statistics are computed on the server; the first calculation after a restart can take a few seconds. */
export default function StatistiquesLoading() {
	return (
		<div role="status" aria-live="polite" className="space-y-6">
			<span className="sr-only">Calcul des statistiques…</span>
			<div className="space-y-2 border-b border-border pb-5">
				<Skeleton className="h-7 w-48" />
				<Skeleton className="h-4 w-80 max-w-full" />
			</div>
			<Skeleton className="h-10 w-72" />
			<div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
				{[0, 1, 2, 3].map((index) => (
					<Skeleton key={index} className="h-36" />
				))}
			</div>
			<Skeleton className="h-64" />
		</div>
	);
}
