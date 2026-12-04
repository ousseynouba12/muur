import type { LucideIcon } from "lucide-react";
import type { HTMLAttributes, ReactNode } from "react";
import { cn } from "@/lib/utils";

/** Plain surface: subtle border, modest radius, no shadow. */
export function Card({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
	return <div className={cn("bg-surface rounded-lg border border-border", className)} {...props} />;
}

export function CardSection({
	title,
	description,
	actions,
	children,
	className,
	icon: Icon,
}: {
	/** Optional section icon (lucide), shown before the title. */
	icon?: LucideIcon;
	title: string;
	description?: string;
	actions?: ReactNode;
	children: ReactNode;
	className?: string;
}) {
	return (
		<Card className={cn("p-5 sm:p-6", className)}>
			<div className="mb-4 flex flex-wrap items-start justify-between gap-3">
				<div>
					<h2 className="flex items-center gap-2 text-base font-semibold text-foreground">
						{Icon ? (
							<Icon className="h-[1.1rem] w-[1.1rem] text-hibiscus" strokeWidth={1.75} aria-hidden="true" />
						) : null}
						{title}
					</h2>
					{description ? <p className="mt-1 text-sm text-muted-foreground">{description}</p> : null}
				</div>
				{actions}
			</div>
			{children}
		</Card>
	);
}
