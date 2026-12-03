import Link from "next/link";
import type { ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import type { Crumb } from "@studio/lib/navigation";

/** Workspace header: breadcrumbs, title (Fraunces), short description and actions. */
export function PageHeader({
	title,
	description,
	breadcrumbs = [],
	actions,
}: {
	title: string;
	description?: string;
	breadcrumbs?: readonly Crumb[];
	actions?: ReactNode;
}) {
	return (
		<header className="mb-6 flex flex-col gap-4 border-b border-border pb-5 sm:mb-8 sm:flex-row sm:items-end sm:justify-between">
			<div className="min-w-0">
				{breadcrumbs.length > 0 ? (
					<nav aria-label="Fil d'Ariane" className="mb-2">
						<ol className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
							{breadcrumbs.map((crumb, index) => {
								const last = index === breadcrumbs.length - 1;
								return (
									<li key={`${crumb.label}-${index}`} className="flex items-center gap-1">
										{crumb.href && !last ? (
											<Link
												href={crumb.href}
												className="rounded-sm hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
											>
												{crumb.label}
											</Link>
										) : (
											<span aria-current={last ? "page" : undefined}>{crumb.label}</span>
										)}
										{last ? null : <ChevronRight className="h-3 w-3" aria-hidden="true" />}
									</li>
								);
							})}
						</ol>
					</nav>
				) : null}
				<h1 className="font-display text-2xl font-medium leading-tight tracking-tight text-foreground sm:text-[1.75rem]">
					{title}
				</h1>
				{description ? <p className="mt-1.5 max-w-2xl text-sm text-muted-foreground">{description}</p> : null}
			</div>
			{actions ? <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div> : null}
		</header>
	);
}
