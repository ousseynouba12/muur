"use client";

import { useCallback, useState } from "react";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectItemText,
	SelectTrigger,
	SelectValue,
} from "@/ui/components/ui/select";
import { cn } from "@/lib/utils";

const ALL = "__tous";

/**
 * Bissap dropdown (Radix Select: keyboard, typeahead, focus management, screen readers).
 * In a GET form it submits `name=value`; the "all" choice submits nothing, so the URL stays
 * clean. Controlled use: pass `value` + `onValueChange` (no `name`).
 */
export function SelectField({
	id,
	name,
	label,
	options,
	defaultValue,
	value,
	onValueChange,
	allLabel,
	placeholder,
	className,
	invalid,
	describedBy,
}: {
	id?: string;
	name?: string;
	/** Accessible name (also shown as "<label> : tous" for the "all" choice). */
	label: string;
	options: readonly { value: string; label: string }[];
	defaultValue?: string;
	value?: string;
	onValueChange?: (value: string) => void;
	/** Offer an "all" choice (filters). */
	allLabel?: string;
	placeholder?: string;
	className?: string;
	invalid?: boolean;
	describedBy?: string;
}) {
	const [inner, setInner] = useState(defaultValue || (allLabel ? ALL : ""));
	// In a dialog, the options are rendered inside it: otherwise the dialog's focus trap keeps
	// the keyboard on the trigger and the options cannot be reached without a mouse.
	const [container, setContainer] = useState<HTMLElement | null>(null);
	const trigger = useCallback((node: HTMLButtonElement | null) => {
		setContainer(node?.closest<HTMLElement>('[role="dialog"]') ?? null);
	}, []);
	const current = value !== undefined ? value || (allLabel ? ALL : "") : inner;
	return (
		<Select
			name={name && current !== ALL && current !== "" ? name : undefined}
			value={current || undefined}
			onValueChange={(next) => {
				setInner(next);
				onValueChange?.(next === ALL ? "" : next);
			}}
		>
			<SelectTrigger
				ref={trigger}
				id={id}
				aria-label={label}
				aria-invalid={invalid ? true : undefined}
				aria-describedby={describedBy}
				className={cn(
					"bg-surface h-10 rounded-md border-input text-left font-normal text-foreground focus:ring-ring focus:ring-offset-1 [&>span]:flex-1 [&>span]:text-left",
					className,
				)}
			>
				<SelectValue placeholder={placeholder ?? label} />
			</SelectTrigger>
			<SelectContent className="bg-surface rounded-md border-border" container={container}>
				{allLabel ? (
					<SelectItem value={ALL}>
						<SelectItemText>{allLabel}</SelectItemText>
					</SelectItem>
				) : null}
				{options.map((option) => (
					<SelectItem key={option.value} value={option.value}>
						{/* ItemText: shown in the trigger and registered in the native <select> (forms). */}
						<SelectItemText>{option.label}</SelectItemText>
					</SelectItem>
				))}
			</SelectContent>
		</Select>
	);
}
