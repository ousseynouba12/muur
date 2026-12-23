"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, ArrowRight, ImagePlus, Star, Trash2 } from "lucide-react";
import { cn } from "@/lib/utils";
import type { MediaAssociation } from "@studio/lib/products/rules";
import { Button } from "@studio/ui/button";
import { ConfirmDialog } from "@studio/ui/confirm-dialog";
import { SelectField } from "@studio/ui/select-field";
import { useToast } from "@studio/ui/toast";
import { deletePhotoAction, reorderPhotosAction, setPhotoColourAction, uploadPhotoAction } from "./actions";

export const PHOTO_TYPES = "image/jpeg,image/png,image/webp";
export const MAX_PHOTO_MB = 8;

export type PhotoItem = { key: string; url: string; colour: string; mixed?: boolean };
export type ColourChoice = { id: string; name: string };

/** Checked again on the server (real format from the file's bytes, size, count). */
export function photoProblem(file: File): string | null {
	if (!PHOTO_TYPES.split(",").includes(file.type))
		return `« ${file.name} » : format non accepté (JPEG, PNG ou WebP).`;
	if (file.size > MAX_PHOTO_MB * 1024 * 1024)
		return `« ${file.name} » : photo trop lourde (${MAX_PHOTO_MB} Mo au maximum).`;
	return null;
}

/**
 * Photo grid: previews, order (the first photo is the main one), removal and the colour a
 * photo belongs to. Presentational: the caller decides whether changes are saved at once
 * (existing product) or kept until the product is created.
 */
export function PhotoGrid({
	items,
	colours,
	busy,
	onMove,
	onRemove,
	onColour,
	removeNeedsConfirm,
}: {
	items: readonly PhotoItem[];
	colours: readonly ColourChoice[];
	busy: boolean;
	onMove: (index: number, to: number) => void;
	onRemove: (index: number) => void | Promise<void>;
	onColour?: (index: number, valueId: string) => void;
	removeNeedsConfirm: boolean;
}) {
	return (
		<ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
			{items.map((item, index) => {
				const position = `Photo ${index + 1}`;
				const removeButton = (onClick?: () => void) => (
					<Button
						type="button"
						variant="ghost"
						size="sm"
						disabled={busy}
						aria-label={`Retirer la ${position.toLowerCase()}`}
						className="h-8 px-2"
						onClick={onClick}
					>
						<Trash2 className="h-4 w-4" aria-hidden="true" />
					</Button>
				);
				return (
					<li
						key={item.key}
						className="bg-surface flex flex-col overflow-hidden rounded-lg border border-border"
					>
						<div className="relative aspect-square bg-accent/40">
							{/* Previews come from Saleor's thumbnails or from the merchant's own file. */}
							{/* eslint-disable-next-line @next/next/no-img-element */}
							<img src={item.url} alt={position} className="h-full w-full object-cover" />
							{index === 0 ? (
								<span className="absolute left-2 top-2 inline-flex items-center gap-1 rounded-md bg-primary px-2 py-0.5 text-xs font-medium text-primary-foreground">
									<Star className="h-3 w-3" aria-hidden="true" />
									Photo principale
								</span>
							) : null}
						</div>
						<div className="space-y-2 p-2">
							<div className="flex items-center justify-between gap-1">
								<div className="flex items-center gap-1">
									<Button
										type="button"
										variant="ghost"
										size="sm"
										className="h-8 px-2"
										disabled={busy || index === 0}
										onClick={() => onMove(index, index - 1)}
										aria-label={`Avancer la ${position.toLowerCase()}`}
									>
										<ArrowLeft className="h-4 w-4" aria-hidden="true" />
									</Button>
									<Button
										type="button"
										variant="ghost"
										size="sm"
										className="h-8 px-2"
										disabled={busy || index === items.length - 1}
										onClick={() => onMove(index, index + 1)}
										aria-label={`Reculer la ${position.toLowerCase()}`}
									>
										<ArrowRight className="h-4 w-4" aria-hidden="true" />
									</Button>
								</div>
								{index > 0 ? (
									<Button
										type="button"
										variant="ghost"
										size="sm"
										className="h-8 px-2 text-xs"
										disabled={busy}
										onClick={() => onMove(index, 0)}
									>
										Principale
									</Button>
								) : null}
								{removeNeedsConfirm ? (
									<ConfirmDialog
										trigger={removeButton()}
										title="Retirer cette photo ?"
										description="La photo sera supprimée du produit et de la boutique."
										confirmLabel="Retirer"
										destructive
										onConfirm={() => onRemove(index)}
									/>
								) : (
									removeButton(() => void onRemove(index))
								)}
							</div>
							{colours.length > 0 && onColour ? (
								<SelectField
									label={`Couleur de la ${position.toLowerCase()}`}
									value={item.colour}
									onValueChange={(value) => onColour(index, value)}
									allLabel={item.mixed ? "Plusieurs déclinaisons" : "Toutes les couleurs"}
									options={colours.map((colour) => ({ value: colour.id, label: colour.name }))}
									className={cn("h-9 text-xs", busy && "pointer-events-none opacity-60")}
								/>
							) : null}
						</div>
					</li>
				);
			})}
		</ul>
	);
}

export function PhotoPicker({
	disabled,
	onFiles,
	label = "Ajouter des photos",
}: {
	disabled: boolean;
	onFiles: (files: File[]) => void;
	label?: string;
}) {
	const input = useRef<HTMLInputElement>(null);
	return (
		<>
			<input
				ref={input}
				type="file"
				accept={PHOTO_TYPES}
				multiple
				className="sr-only"
				tabIndex={-1}
				aria-hidden="true"
				onChange={(event) => {
					// Photos are handled on their own: not an unsaved change of the surrounding form.
					event.stopPropagation();
					onFiles(Array.from(event.target.files ?? []));
					event.target.value = "";
				}}
			/>
			<Button
				type="button"
				variant="outline-solid"
				size="sm"
				disabled={disabled}
				onClick={() => input.current?.click()}
			>
				<ImagePlus className="h-4 w-4" aria-hidden="true" />
				{label}
			</Button>
		</>
	);
}

/** Photos of an existing product: every change is saved in Saleor right away. */
export function PhotoManager({
	number,
	media,
	associations,
	colours,
	maxPhotos,
}: {
	number: number;
	media: readonly { id: string; url: string }[];
	associations: Record<string, MediaAssociation>;
	colours: readonly ColourChoice[];
	maxPhotos: number;
}) {
	const router = useRouter();
	const toast = useToast();
	const [busy, setBusy] = useState(false);
	const [progress, setProgress] = useState<string | null>(null);
	const [problems, setProblems] = useState<string[]>([]);

	const items: PhotoItem[] = media.map((entry) => {
		const association = associations[entry.id];
		return {
			key: entry.id,
			url: entry.url,
			colour: association?.kind === "colour" ? association.valueId : "",
			mixed: association?.kind === "mixed",
		};
	});

	async function run(task: () => Promise<{ ok: boolean; message: string }>) {
		if (busy) return;
		setBusy(true);
		try {
			const result = await task();
			toast(result.message, result.ok ? "success" : "error");
		} catch {
			toast("La connexion a été interrompue. Rechargez la page pour vérifier.", "error");
		} finally {
			setBusy(false);
			router.refresh();
		}
	}

	async function upload(files: File[]) {
		if (busy || files.length === 0) return;
		const room = maxPhotos - media.length;
		const accepted = files.filter((file) => !photoProblem(file)).slice(0, Math.max(0, room));
		const issues = files.map(photoProblem).filter((issue): issue is string => Boolean(issue));
		if (files.length - issues.length > room)
			issues.push(`${maxPhotos} photos au maximum par produit : les dernières n'ont pas été ajoutées.`);
		setBusy(true);
		let sent = 0;
		for (const [index, file] of accepted.entries()) {
			setProgress(`Envoi de la photo ${index + 1} sur ${accepted.length}…`);
			const form = new FormData();
			form.append("photo", file);
			try {
				const result = await uploadPhotoAction(String(number), form);
				if (result.ok) sent++;
				else issues.push(`« ${file.name} » : ${result.message}`);
			} catch {
				issues.push(`« ${file.name} » : l'envoi a été interrompu.`);
			}
		}
		setProgress(null);
		setProblems(issues);
		setBusy(false);
		if (sent > 0) toast(sent > 1 ? `${sent} photos ajoutées.` : "Photo ajoutée.", "success");
		router.refresh();
	}

	return (
		<div className="space-y-4">
			<div className="flex flex-wrap items-center gap-3">
				<PhotoPicker disabled={busy || media.length >= maxPhotos} onFiles={upload} />
				<p className="text-xs text-muted-foreground" aria-live="polite">
					{progress ??
						`JPEG, PNG ou WebP, ${MAX_PHOTO_MB} Mo au maximum. La première photo est la photo principale.`}
				</p>
			</div>
			{problems.length > 0 ? (
				<ul
					role="alert"
					className="space-y-1 rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive"
				>
					{problems.map((problem) => (
						<li key={problem}>{problem}</li>
					))}
				</ul>
			) : null}
			{items.length === 0 ? (
				<p className="rounded-lg border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
					Aucune photo. Ajoutez au moins une photo avant de publier le produit.
				</p>
			) : (
				<PhotoGrid
					items={items}
					colours={colours}
					busy={busy}
					removeNeedsConfirm
					onMove={(index, to) => {
						const order = media.map((entry) => entry.id);
						const [moved] = order.splice(index, 1);
						order.splice(to, 0, moved!);
						void run(() => reorderPhotosAction(String(number), order));
					}}
					onRemove={(index) => run(() => deletePhotoAction(String(number), media[index]!.id))}
					onColour={(index, valueId) =>
						void run(() => setPhotoColourAction(String(number), media[index]!.id, valueId))
					}
				/>
			)}
		</div>
	);
}
