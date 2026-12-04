"use client";

import { useRef, useState, type FormEvent, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { AlertCircle, X } from "lucide-react";
import {
	Dialog,
	DialogClose,
	DialogContent,
	DialogDescription,
	DialogTitle,
	DialogTrigger,
} from "@/ui/components/ui/dialog";
import { Button } from "./button";
import { useToast } from "./toast";

export type FormResult =
	| { ok: true; message: string }
	| { ok: false; message: string; fieldErrors?: Record<string, string> };

/**
 * Dialog hosting a form whose submission runs a server action. Pending state locks the
 * dialog (no second submission, no closing mid-request); errors stay in the dialog;
 * success closes it, shows a toast and refreshes the page data from the server.
 */
export function FormDialog({
	trigger,
	title,
	description,
	submitLabel,
	submitIcon,
	destructive = false,
	submitDisabled = false,
	wide = false,
	onOpen,
	onSubmit,
	children,
}: {
	trigger: ReactNode;
	title: string;
	description?: ReactNode;
	submitLabel: string;
	submitIcon?: ReactNode;
	destructive?: boolean;
	submitDisabled?: boolean;
	wide?: boolean;
	onOpen?: () => void;
	onSubmit: () => Promise<FormResult>;
	children: (state: { errors: Record<string, string>; pending: boolean }) => ReactNode;
}) {
	const router = useRouter();
	const toast = useToast();
	const [open, setOpen] = useState(false);
	const [pending, setPending] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [errors, setErrors] = useState<Record<string, string>>({});
	const inFlight = useRef(false);

	async function submit(event: FormEvent) {
		event.preventDefault();
		if (inFlight.current) return;
		inFlight.current = true;
		setPending(true);
		setError(null);
		try {
			const result = await onSubmit();
			if (result.ok) {
				setOpen(false);
				setErrors({});
				toast(result.message, "success");
				router.refresh();
			} else {
				setError(result.message);
				setErrors(result.fieldErrors ?? {});
			}
		} catch {
			setError("La connexion a été interrompue. Rechargez la commande pour vérifier avant de réessayer.");
		} finally {
			inFlight.current = false;
			setPending(false);
		}
	}

	return (
		<Dialog
			open={open}
			onOpenChange={(next) => {
				if (pending) return;
				if (next) {
					setError(null);
					setErrors({});
					onOpen?.();
				}
				setOpen(next);
			}}
		>
			<DialogTrigger asChild>{trigger}</DialogTrigger>
			<DialogContent
				className={`bg-surface inset-auto left-1/2 top-1/2 max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] -translate-x-1/2 -translate-y-1/2 gap-0 overflow-y-auto rounded-lg border border-border p-0 shadow-lg ${wide ? "max-w-xl" : "max-w-md"}`}
			>
				<form onSubmit={submit} noValidate>
					<div className="flex items-start justify-between gap-4 px-6 pt-6">
						<DialogTitle className="font-display text-xl font-normal text-foreground">{title}</DialogTitle>
						<DialogClose
							disabled={pending}
							className="-m-1 rounded-md p-1 text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
						>
							<X className="h-4 w-4" aria-hidden="true" />
							<span className="sr-only">Fermer</span>
						</DialogClose>
					</div>
					{description ? (
						<DialogDescription className="mt-1 px-6 text-sm text-muted-foreground">
							{description}
						</DialogDescription>
					) : (
						<DialogDescription className="sr-only">{title}</DialogDescription>
					)}
					<fieldset disabled={pending} className="mt-5 space-y-4 px-6">
						{children({ errors, pending })}
					</fieldset>
					{error ? (
						<p
							role="alert"
							className="mx-6 mt-4 flex items-start gap-2 rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive"
						>
							<AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
							{error}
						</p>
					) : null}
					<div className="mt-6 flex flex-col-reverse gap-2 border-t border-border px-6 py-4 sm:flex-row sm:justify-end">
						<DialogClose asChild>
							<Button type="button" variant="outline-solid" size="sm" disabled={pending}>
								Annuler
							</Button>
						</DialogClose>
						<Button
							type="submit"
							size="sm"
							variant={destructive ? "destructive" : "default"}
							disabled={pending || submitDisabled}
						>
							{pending ? (
								"Enregistrement…"
							) : (
								<>
									{submitIcon}
									{submitLabel}
								</>
							)}
						</Button>
					</div>
				</form>
			</DialogContent>
		</Dialog>
	);
}
