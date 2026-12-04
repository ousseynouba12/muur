import type { LucideIcon } from "lucide-react";
import Link from "next/link";
import { Card } from "./card";
import { StatusBadge } from "./status-badge";

/**
 * Key figure. Pass `value` only with real data; without it the card shows an explicit
 * "not available yet" state — never a made-up number. With `href`, the whole card opens
 * the matching list (one link, named by the card's label).
 */
export function SummaryCard({
	label,
	value,
	hint,
	icon: Icon,
	unavailableLabel = "Bientôt disponible",
	href,
}: {
	label: string;
	value?: string;
	hint?: string;
	icon?: LucideIcon;
	unavailableLabel?: string;
	href?: string;
}) {
	return (
		<Card
			className={`flex flex-col gap-3 p-4 sm:p-5${href ? " relative transition-colors hover:border-hibiscus/40" : ""}`}
		>
			<div className="flex items-start justify-between gap-3 sm:min-h-10">
				{href ? (
					<Link
						href={href}
						className="text-sm text-muted-foreground after:absolute after:inset-0 after:rounded-lg after:content-[''] hover:text-foreground focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-ring"
					>
						{label}
					</Link>
				) : (
					<p className="text-sm text-muted-foreground">{label}</p>
				)}
				{Icon ? (
					<Icon className="h-4 w-4 shrink-0 text-muted-foreground" strokeWidth={1.75} aria-hidden="true" />
				) : null}
			</div>
			{value !== undefined ? (
				<p className="text-2xl font-semibold tabular-nums text-foreground">{value}</p>
			) : (
				<div className="flex items-center gap-2">
					<span className="text-2xl font-semibold text-muted-foreground" aria-hidden="true">
						—
					</span>
					<StatusBadge tone="neutral">{unavailableLabel}</StatusBadge>
				</div>
			)}
			{hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
		</Card>
	);
}
