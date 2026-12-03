import { cva, type VariantProps } from "class-variance-authority";
import { forwardRef, type ButtonHTMLAttributes } from "react";
import { cn } from "@/lib/utils";

/**
 * Visual variant + size matrix for buttons and token-backed link CTAs.
 * Disabled styling is handled separately in `buttonClassName` because it differs
 * for links (`aria-disabled`) vs native `<button disabled>` and per variant.
 */
export const buttonVariants = cva(
	cn(
		"inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-button font-semibold tracking-[0.01em]",
		"transition-colors duration-base ease-standard motion-reduce:transition-none",
		"focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
	),
	{
		variants: {
			variant: {
				default: "bg-primary text-primary-foreground hover:bg-hibiscus",
				secondary: "bg-card text-card-foreground hover:bg-accent",
				"outline-solid":
					"border border-primary/25 bg-transparent text-foreground hover:border-primary hover:bg-card",
				ghost: "hover:bg-accent hover:text-accent-foreground",
				destructive: "bg-destructive text-destructive-foreground hover:bg-destructive/90",
				/** On Deep Bissap bands (hero, footer). */
				inverse: "bg-warm-white text-primary hover:bg-petal",
			},
			size: {
				default: "h-11 px-6 text-sm",
				sm: "h-9 px-4 text-sm",
				lg: "h-13 px-8 text-[0.9375rem]",
				icon: "h-11 w-11 p-0",
			},
		},
		defaultVariants: {
			variant: "default",
			size: "default",
		},
	},
);

export type ButtonVariant = NonNullable<VariantProps<typeof buttonVariants>["variant"]>;
export type ButtonSize = NonNullable<VariantProps<typeof buttonVariants>["size"]>;

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
	variant?: ButtonVariant;
	size?: ButtonSize;
}

type ButtonClassNameOptions = {
	variant?: ButtonVariant;
	size?: ButtonSize;
	/** Use on `<a>` / `<Link>` with `aria-disabled` instead of native `disabled`. */
	asLink?: boolean;
	className?: string;
};

/** Disabled styles for links that use `aria-disabled` instead of the `disabled` attribute. */
export const ariaDisabledClassName = "aria-disabled:pointer-events-none aria-disabled:cursor-not-allowed";

/** Shared button styles for `<button>` and token-backed link CTAs. */
export function buttonClassName({
	variant = "default",
	size = "default",
	asLink = false,
	className,
}: ButtonClassNameOptions = {}) {
	const disabledClassName =
		variant === "default"
			? asLink
				? cn(
						ariaDisabledClassName,
						"aria-disabled:bg-muted aria-disabled:text-muted-foreground aria-disabled:shadow-none hover:aria-disabled:bg-muted",
					)
				: "disabled:pointer-events-none disabled:cursor-not-allowed disabled:bg-muted disabled:text-muted-foreground disabled:shadow-none hover:disabled:bg-muted"
			: asLink
				? cn(ariaDisabledClassName, "aria-disabled:opacity-50")
				: "disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50";

	return cn(buttonVariants({ variant, size }), disabledClassName, className);
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
	({ className, variant = "default", size = "default", ...props }, ref) => {
		return <button ref={ref} className={buttonClassName({ variant, size, className })} {...props} />;
	},
);

Button.displayName = "Button";
