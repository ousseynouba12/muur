import type { ReactNode } from "react";
import { TriangleAlert } from "lucide-react";

export function ErrorState({
	title = "Une erreur est survenue",
	description = "Le contenu n'a pas pu être chargé. Réessayez dans un instant.",
	action,
}: {
	title?: string;
	description?: string;
	action?: ReactNode;
}) {
	return (
		<div
			role="alert"
			className="flex flex-col items-center rounded-lg border border-destructive/25 bg-card px-6 py-12 text-center"
		>
			<TriangleAlert className="mb-3 h-6 w-6 text-destructive" strokeWidth={1.75} aria-hidden="true" />
			<p className="text-base font-semibold text-foreground">{title}</p>
			<p className="mt-1.5 max-w-md text-sm text-muted-foreground">{description}</p>
			{action ? <div className="mt-5">{action}</div> : null}
		</div>
	);
}
