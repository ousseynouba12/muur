"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ImageOff, ImagePlus, RefreshCw, Trash2 } from "lucide-react";
import { Button } from "@studio/ui/button";
import { ConfirmDialog } from "@studio/ui/confirm-dialog";
import { useToast } from "@studio/ui/toast";
import { MAX_PHOTO_MB, PHOTO_TYPES, photoProblem } from "./produits/photo-manager";

type ActionResult = { ok: boolean; message: string };

/**
 * Category or collection image. Before creation the file is kept here and sent with the
 * creation; on an existing entity « Remplacer » and « Retirer » are saved at once. The
 * server checks the real format from the file's bytes (JPEG, PNG, WebP; 8 MB).
 */
export function ImageField({
	label,
	hint,
	image,
	queued,
	onQueue,
	onUpload,
	onRemove,
	error,
}: {
	label: string;
	hint: string;
	/** Saved image (existing entity). */
	image?: { url: string; alt: string | null } | null;
	/** Creation: the file chosen so far. */
	queued?: File | null;
	onQueue?: (file: File | null) => void;
	/** Existing entity: saved immediately. */
	onUpload?: (form: FormData) => Promise<ActionResult>;
	onRemove?: () => Promise<ActionResult>;
	error?: string;
}) {
	const router = useRouter();
	const toast = useToast();
	const input = useRef<HTMLInputElement>(null);
	const [busy, setBusy] = useState(false);
	const [problem, setProblem] = useState<string | null>(null);
	const [preview, setPreview] = useState<string | null>(null);

	useEffect(() => {
		if (!queued) {
			setPreview(null);
			return;
		}
		const url = URL.createObjectURL(queued);
		setPreview(url);
		return () => URL.revokeObjectURL(url);
	}, [queued]);

	async function choose(file: File | undefined) {
		if (input.current) input.current.value = "";
		if (!file) return;
		const issue = photoProblem(file);
		setProblem(issue);
		if (issue) return;
		if (onQueue) {
			onQueue(file);
			return;
		}
		if (!onUpload) return;
		setBusy(true);
		try {
			const form = new FormData();
			form.append("image", file);
			const result = await onUpload(form);
			toast(result.message, result.ok ? "success" : "error");
			if (result.ok) router.refresh();
		} catch {
			toast("L'envoi a été interrompu. Rechargez la page pour vérifier.", "error");
		} finally {
			setBusy(false);
		}
	}

	async function remove() {
		if (!onRemove) return;
		setBusy(true);
		try {
			const result = await onRemove();
			toast(result.message, result.ok ? "success" : "error");
			if (result.ok) router.refresh();
		} catch {
			toast("La connexion a été interrompue. Rechargez la page pour vérifier.", "error");
		} finally {
			setBusy(false);
		}
	}

	const shown = preview ?? image?.url ?? null;
	const id = `image-${label.toLowerCase().replace(/\W+/g, "-")}`;
	return (
		<div className="space-y-3">
			<p className="text-sm font-medium text-foreground" id={`${id}-label`}>
				{label}
			</p>
			<div className="flex flex-col gap-4 sm:flex-row sm:items-start">
				<div className="flex aspect-[4/3] w-full max-w-[16rem] shrink-0 items-center justify-center overflow-hidden rounded-lg border border-border bg-accent/40">
					{shown ? (
						// Saleor thumbnail or the merchant's own file: no further optimisation.
						// eslint-disable-next-line @next/next/no-img-element
						<img src={shown} alt={image?.alt || label} className="h-full w-full object-cover" />
					) : (
						<span className="flex flex-col items-center gap-2 text-xs text-muted-foreground">
							<ImageOff className="h-5 w-5" aria-hidden="true" />
							Aucune image
						</span>
					)}
				</div>
				<div className="space-y-2">
					<input
						ref={input}
						type="file"
						accept={PHOTO_TYPES}
						className="sr-only"
						aria-labelledby={`${id}-label`}
						tabIndex={-1}
						onChange={(event) => choose(event.target.files?.[0])}
					/>
					<div className="flex flex-wrap gap-2">
						<Button
							type="button"
							variant="outline-solid"
							size="sm"
							disabled={busy}
							onClick={() => input.current?.click()}
						>
							{shown ? (
								<RefreshCw className="h-4 w-4" aria-hidden="true" />
							) : (
								<ImagePlus className="h-4 w-4" aria-hidden="true" />
							)}
							{busy ? "Envoi…" : shown ? "Remplacer l'image" : "Ajouter une image"}
						</Button>
						{queued && onQueue ? (
							<Button type="button" variant="ghost" size="sm" onClick={() => onQueue(null)}>
								<Trash2 className="h-4 w-4" aria-hidden="true" />
								Retirer
							</Button>
						) : null}
						{!queued && image && onRemove ? (
							<ConfirmDialog
								trigger={
									<Button type="button" variant="ghost" size="sm" disabled={busy}>
										<Trash2 className="h-4 w-4" aria-hidden="true" />
										Retirer l&apos;image
									</Button>
								}
								title="Retirer l'image ?"
								description="L'image sera supprimée de Saleor. Vous pourrez en ajouter une autre à tout moment."
								confirmLabel="Retirer l'image"
								destructive
								onConfirm={remove}
							/>
						) : null}
					</div>
					<p className="text-xs text-muted-foreground">
						{hint} JPEG, PNG ou WebP, {MAX_PHOTO_MB} Mo au maximum.
					</p>
					{problem || error ? (
						<p role="alert" className="text-xs text-destructive">
							{problem ?? error}
						</p>
					) : null}
				</div>
			</div>
		</div>
	);
}
