import { cn } from "@/lib/utils";

export type StatusTone = "neutral" | "info" | "success" | "warning" | "danger" | "pending";

const tones: Record<StatusTone, { badge: string; dot: string }> = {
	neutral: { badge: "border-border bg-card text-muted-foreground", dot: "bg-muted-foreground" },
	info: { badge: "border-border bg-card text-foreground", dot: "bg-hibiscus" },
	success: { badge: "border-success/25 bg-success/5 text-success", dot: "bg-success" },
	warning: { badge: "border-warning/25 bg-warning/5 text-warning", dot: "bg-warning" },
	danger: { badge: "border-destructive/25 bg-destructive/5 text-destructive", dot: "bg-destructive" },
	pending: { badge: "border-hibiscus/25 bg-hibiscus/5 text-hibiscus", dot: "bg-hibiscus" },
};

/** Status pill: a coloured dot plus text — colour is never the only signal. */
export function StatusBadge({
	tone = "neutral",
	children,
	className,
}: {
	tone?: StatusTone;
	children: string;
	className?: string;
}) {
	const style = tones[tone];
	return (
		<span
			className={cn(
				"inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border px-2 py-0.5 text-xs font-medium",
				style.badge,
				className,
			)}
		>
			<span className={cn("h-1.5 w-1.5 rounded-full", style.dot)} aria-hidden="true" />
			{children}
		</span>
	);
}
