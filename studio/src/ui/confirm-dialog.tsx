"use client";

import { useState, type ReactNode } from "react";
import { X } from "lucide-react";
import {
	Dialog,
	DialogClose,
	DialogContent,
	DialogDescription,
	DialogTitle,
	DialogTrigger,
} from "@/ui/components/ui/dialog";
import { Button } from "./button";

/**
 * Explicit confirmation before a sensitive operation. Focus is trapped while open, Escape
 * cancels, and focus returns to the trigger. `onConfirm` runs only on the confirm button.
 */
export function ConfirmDialog({
	trigger,
	title,
	description,
	confirmLabel,
	cancelLabel = "Annuler",
	destructive = false,
	onConfirm,
}: {
	trigger: ReactNode;
	title: string;
	description: ReactNode;
	confirmLabel: string;
	cancelLabel?: string;
	destructive?: boolean;
	onConfirm: () => void | Promise<void>;
}) {
	const [open, setOpen] = useState(false);
	const [pending, setPending] = useState(false);

	async function confirm() {
		setPending(true);
		try {
			await onConfirm();
			setOpen(false);
		} finally {
			setPending(false);
		}
	}

	return (
		<Dialog open={open} onOpenChange={(next) => !pending && setOpen(next)}>
			<DialogTrigger asChild>{trigger}</DialogTrigger>
			<DialogContent className="bg-surface inset-auto left-1/2 top-1/2 w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 gap-0 rounded-lg border border-border p-6 shadow-lg">
				<div className="flex items-start justify-between gap-4">
					<DialogTitle className="text-base font-semibold text-foreground">{title}</DialogTitle>
					<DialogClose className="-m-1 rounded-md p-1 text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
						<X className="h-4 w-4" aria-hidden="true" />
						<span className="sr-only">Fermer</span>
					</DialogClose>
				</div>
				<DialogDescription className="mt-2 text-sm text-muted-foreground">{description}</DialogDescription>
				<div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
					<DialogClose asChild>
						<Button type="button" variant="outline-solid" size="sm" disabled={pending}>
							{cancelLabel}
						</Button>
					</DialogClose>
					<Button
						type="button"
						size="sm"
						variant={destructive ? "destructive" : "default"}
						onClick={confirm}
						disabled={pending}
					>
						{pending ? "Veuillez patienter…" : confirmLabel}
					</Button>
				</div>
			</DialogContent>
		</Dialog>
	);
}
