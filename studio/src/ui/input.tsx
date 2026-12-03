import { forwardRef } from "react";
import { Input as BaseInput, type InputProps } from "@/ui/components/ui/input";
import { cn } from "@/lib/utils";

/** The storefront input on a white surface with back-office proportions. */
export const Input = forwardRef<HTMLInputElement, InputProps>(({ className, ...props }, ref) => (
	<BaseInput ref={ref} className={cn("bg-surface rounded-md", className)} {...props} />
));
Input.displayName = "StudioInput";
