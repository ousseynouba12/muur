"use client";

import { ArrowDown, ArrowUp, ImageOff, X } from "lucide-react";
import { Button } from "@studio/ui/button";
import { StatusBadge } from "@studio/ui/status-badge";

export type SelectionItem = {
	id: string;
	name: string;
	image: string | null;
	detail?: string | null;
	/** `null` = visible on the shop; otherwise why it is not shown. */
	problem: string | null;
};

export function Thumb({ src }: { src: string | null }) {
	return (
		<span className="relative flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-md bg-muted">
			{src ? (
				// eslint-disable-next-line @next/next/no-img-element -- Saleor thumbnail
				<img src={src} alt="" className="h-full w-full object-cover" />
			) : (
				<ImageOff className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
			)}
		</span>
	);
}

/** The merchant's ordered selection: move up / down, remove. Unavailable entries are flagged. */
export function SelectionList({
	items,
	onChange,
	disabled,
	noun,
}: {
	items: SelectionItem[];
	onChange: (ids: string[]) => void;
	disabled?: boolean;
	noun: string;
}) {
	const ids = items.map((item) => item.id);
	const move = (index: number, delta: number) => {
		const next = [...ids];
		const [moved] = next.splice(index, 1);
		next.splice(index + delta, 0, moved!);
		onChange(next);
	};
	if (items.length === 0) return null;
	return (
		<ol
			className="divide-y divide-border rounded-md border border-border"
			aria-label={`Ordre d'affichage des ${noun}s`}
		>
			{items.map((item, index) => (
				<li key={item.id} className="flex items-center gap-3 p-3">
					<span className="w-5 shrink-0 text-center text-sm tabular-nums text-muted-foreground">
						{index + 1}
					</span>
					<Thumb src={item.image} />
					<span className="min-w-0 flex-1">
						<span className="block truncate text-sm font-medium text-foreground">{item.name}</span>
						{item.problem ? (
							<span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
								<StatusBadge tone="danger">{item.problem}</StatusBadge>
								<span className="text-xs text-muted-foreground">N&apos;apparaît pas sur la boutique</span>
							</span>
						) : item.detail ? (
							<span className="block text-xs text-muted-foreground">{item.detail}</span>
						) : null}
					</span>
					<span className="flex shrink-0 items-center gap-1">
						<Button
							type="button"
							variant="ghost"
							size="icon"
							className="h-9 w-9"
							disabled={disabled || index === 0}
							onClick={() => move(index, -1)}
							aria-label={`Monter « ${item.name} »`}
						>
							<ArrowUp className="h-4 w-4" aria-hidden="true" />
						</Button>
						<Button
							type="button"
							variant="ghost"
							size="icon"
							className="h-9 w-9"
							disabled={disabled || index === items.length - 1}
							onClick={() => move(index, 1)}
							aria-label={`Descendre « ${item.name} »`}
						>
							<ArrowDown className="h-4 w-4" aria-hidden="true" />
						</Button>
						<Button
							type="button"
							variant="ghost"
							size="icon"
							className="h-9 w-9"
							disabled={disabled}
							onClick={() => onChange(ids.filter((id) => id !== item.id))}
							aria-label={`Retirer « ${item.name} »`}
						>
							<X className="h-4 w-4" aria-hidden="true" />
						</Button>
					</span>
				</li>
			))}
		</ol>
	);
}
