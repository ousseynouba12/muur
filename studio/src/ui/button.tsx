import { forwardRef } from "react";
import { Button as BaseButton, buttonClassName, type ButtonProps } from "@/ui/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * The storefront button (same variants and Bissap colours) with back-office proportions:
 * moderate radius instead of the storefront's pill shape.
 */
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(({ className, ...props }, ref) => (
	<BaseButton ref={ref} className={cn("rounded-md", className)} {...props} />
));
Button.displayName = "StudioButton";

export function studioButtonClassName(options: Parameters<typeof buttonClassName>[0] = {}): string {
	return cn(buttonClassName(options), "rounded-md");
}
