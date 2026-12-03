import type { ReactNode } from "react";
import { Inbox, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

export function EmptyState({
	title,
	description,
	icon: Icon = Inbox,
	action,
	className,
}: {
	title: string;
	description?: string;
	icon?: LucideIcon;
	action?: ReactNode;
	className?: string;
}) {
	return (
		<div className={cn("flex flex-col items-center px-6 py-12 text-center", className)}>
			<span className="mb-4 flex h-11 w-11 items-center justify-center rounded-full bg-accent text-foreground">
				<Icon className="h-5 w-5" strokeWidth={1.75} aria-hidden="true" />
			</span>
			<p className="text-base font-semibold text-foreground">{title}</p>
			{description ? <p className="mt-1.5 max-w-md text-sm text-muted-foreground">{description}</p> : null}
			{action ? <div className="mt-5">{action}</div> : null}
		</div>
	);
}
