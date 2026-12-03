import type { ReactElement } from "react";
import { cloneElement } from "react";
import { Label } from "@/ui/components/ui/label";

/**
 * Label + control + hint + error, wired for assistive technology: the control receives
 * `id`, `aria-describedby` and `aria-invalid`.
 */
export function FormField({
	id,
	label,
	hint,
	error,
	required,
	children,
}: {
	id: string;
	label: string;
	hint?: string;
	error?: string;
	required?: boolean;
	children: ReactElement<Record<string, unknown>>;
}) {
	const hintId = hint ? `${id}-hint` : undefined;
	const errorId = error ? `${id}-error` : undefined;
	const describedBy = [hintId, errorId].filter(Boolean).join(" ") || undefined;

	return (
		<div className="space-y-1.5">
			<Label htmlFor={id}>
				{label}
				{required ? <span className="text-muted-foreground"> (obligatoire)</span> : null}
			</Label>
			{cloneElement(children, {
				id,
				required,
				"aria-describedby": describedBy,
				"aria-invalid": error ? true : undefined,
			})}
			{hint ? (
				<p id={hintId} className="text-xs text-muted-foreground">
					{hint}
				</p>
			) : null}
			{error ? (
				<p id={errorId} className="text-xs text-destructive">
					{error}
				</p>
			) : null}
		</div>
	);
}
