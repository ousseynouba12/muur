import type { LucideIcon } from "lucide-react";
import { Card } from "./card";
import { StatusBadge } from "./status-badge";

/**
 * Key figure. Pass `value` only with real data; without it the card shows an explicit
 * "not available yet" state — never a made-up number.
 */
export function SummaryCard({
	label,
	value,
	hint,
	icon: Icon,
	unavailableLabel = "Bientôt disponible",
}: {
	label: string;
	value?: string;
	hint?: string;
	icon?: LucideIcon;
	unavailableLabel?: string;
}) {
	return (
		<Card className="flex flex-col gap-3 p-4 sm:p-5">
			<div className="flex items-start justify-between gap-3 sm:min-h-10">
				<p className="text-sm text-muted-foreground">{label}</p>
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
