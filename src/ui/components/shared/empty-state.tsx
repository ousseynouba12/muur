import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { BrandSignature } from "@/ui/components/brand/brand-signature";

export interface EmptyStateProps {
	title: string;
	body?: string;
	/** CTA(s) — usually one link/button to recover (catalogue, retry, reset). */
	action?: ReactNode;
	/** Show the brand signature above the message (default true). */
	signature?: boolean;
	/** Heading level for the title (default h2). */
	as?: "h1" | "h2" | "h3";
	className?: string;
}

/**
 * Bissap empty / error state: faint signature, Fraunces title, short French guidance
 * and one recovery action. Never shows raw technical errors. Server-safe.
 */
export function EmptyState({
	title,
	body,
	action,
	signature = true,
	as: Heading = "h2",
	className,
}: EmptyStateProps) {
	return (
		<div className={cn("mx-auto flex max-w-md flex-col items-center px-6 py-16 text-center", className)}>
			{signature ? <BrandSignature className="mb-6 w-20 opacity-80" /> : null}
			<Heading className="text-balance font-display text-2xl font-medium text-foreground">{title}</Heading>
			{body ? <p className="mt-3 text-pretty text-sm text-muted-foreground">{body}</p> : null}
			{action ? <div className="mt-7 flex flex-wrap justify-center gap-3">{action}</div> : null}
		</div>
	);
}
