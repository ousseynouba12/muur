"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertCircle, Info } from "lucide-react";
import type { CategoryPathOption } from "@studio/lib/categories/rules";
import { Button, studioButtonClassName } from "@studio/ui/button";
import { CardSection } from "@studio/ui/card";
import { ConfirmDialog } from "@studio/ui/confirm-dialog";
import { FormField } from "@studio/ui/form-field";
import { Input } from "@studio/ui/input";
import { SelectField } from "@studio/ui/select-field";
import { useToast } from "@studio/ui/toast";
import { ImageField } from "../image-field";
import {
	createCategoryAction,
	removeCategoryImageAction,
	setCategoryImageAction,
	updateCategoryAction,
} from "./actions";

const newRequestId = () =>
	typeof crypto !== "undefined" && "randomUUID" in crypto
		? crypto.randomUUID()
		: `${Date.now()}-${Math.random().toString(36).slice(2)}-req`;

export const textareaClass =
	"bg-surface flex min-h-28 w-full rounded-md border border-input px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50";

export type EditorCategory = {
	number: number;
	name: string;
	slug: string;
	description: string;
	descriptionSimplified: boolean;
	image: { url: string; alt: string | null } | null;
	parentPath: string[];
};

/**
 * Name, description, image and — at creation only — the parent category. Saleor cannot move
 * a category, so the parent is shown read-only afterwards. The server re-checks everything.
 */
export function CategoryEditor({
	category,
	parents,
	initialParentId,
}: {
	/** Absent when creating. */
	category?: EditorCategory;
	/** Creation: every category with its full path. */
	parents?: CategoryPathOption[];
	initialParentId?: string;
}) {
	const router = useRouter();
	const toast = useToast();
	const creating = !category;
	const [name, setName] = useState(category?.name ?? "");
	const [description, setDescription] = useState(category?.description ?? "");
	const [descriptionChanged, setDescriptionChanged] = useState(false);
	const [parentId, setParentId] = useState(initialParentId ?? "");
	const [image, setImage] = useState<File | null>(null);
	const [errors, setErrors] = useState<Record<string, string>>({});
	const [message, setMessage] = useState<string | null>(null);
	const [pending, setPending] = useState(false);
	const [dirty, setDirty] = useState(false);
	const inFlight = useRef(false);
	const requestId = useRef(newRequestId());

	useEffect(() => {
		if (!dirty) return;
		const warn = (event: BeforeUnloadEvent) => event.preventDefault();
		window.addEventListener("beforeunload", warn);
		return () => window.removeEventListener("beforeunload", warn);
	}, [dirty]);

	async function submit(event: React.FormEvent) {
		event.preventDefault();
		if (inFlight.current) return;
		inFlight.current = true;
		setPending(true);
		setMessage(null);
		try {
			const input = { requestId: requestId.current, name, description, descriptionChanged, parentId };
			let result;
			if (creating) {
				const form = new FormData();
				if (image) form.append("image", image);
				result = await createCategoryAction(input, form);
			} else {
				result = await updateCategoryAction(String(category.number), input);
			}
			if (!result.ok) {
				setErrors(result.fieldErrors ?? {});
				setMessage(result.message);
				return;
			}
			requestId.current = newRequestId();
			setErrors({});
			setDirty(false);
			setDescriptionChanged(false);
			toast(result.message, "success");
			if (creating && result.number) router.push(`/catalogue/categories/${result.number}`);
			else router.refresh();
		} catch {
			setMessage(
				creating
					? "La connexion a été interrompue. Vérifiez la liste des catégories avant de réessayer."
					: "La connexion a été interrompue. Rechargez la page pour vérifier avant de réessayer.",
			);
		} finally {
			inFlight.current = false;
			setPending(false);
		}
	}

	const parentLabel = category?.parentPath.length ? category.parentPath.join(" › ") : null;
	return (
		<form onSubmit={submit} noValidate onChange={() => setDirty(true)} className="space-y-6">
			<fieldset disabled={pending} className="min-w-0 space-y-6">
				<CardSection
					title="Informations"
					description="Ce que vos clientes voient sur la page de la catégorie."
				>
					<div className="grid gap-5 md:grid-cols-2">
						<FormField id="name" label="Nom de la catégorie" required error={errors.name}>
							<Input
								value={name}
								maxLength={250}
								onChange={(event) => setName(event.target.value)}
								className="h-10"
							/>
						</FormField>
						{creating ? (
							<FormField
								id="parent"
								label="Catégorie parente"
								hint="Facultatif. Ce choix est définitif : Saleor ne permet pas de déplacer une catégorie ensuite."
								error={errors.parentId}
							>
								<SelectField
									label="Catégorie parente"
									value={parentId}
									onValueChange={(value) => {
										setParentId(value);
										setDirty(true);
									}}
									allLabel="Aucune (catégorie principale)"
									options={(parents ?? []).map((option) => ({ value: option.id, label: option.label }))}
								/>
							</FormField>
						) : (
							<div className="space-y-1.5">
								<p className="text-sm font-medium text-foreground">Catégorie parente</p>
								<p className="flex h-10 items-center rounded-md border border-border bg-accent/30 px-3 text-sm text-foreground">
									{parentLabel ?? "Aucune (catégorie principale)"}
								</p>
								<p className="text-xs text-muted-foreground">
									Non modifiable : Saleor ne permet pas de déplacer une catégorie.
								</p>
							</div>
						)}
						<div className="md:col-span-2">
							<FormField
								id="description"
								label="Description"
								hint={
									category?.descriptionSimplified
										? "La mise en forme existante (titres, listes) est conservée tant que vous ne modifiez pas ce texte."
										: "Laissez une ligne vide entre deux paragraphes."
								}
								error={errors.description}
							>
								<textarea
									value={description}
									maxLength={5000}
									onChange={(event) => {
										setDescription(event.target.value);
										setDescriptionChanged(true);
									}}
									className={textareaClass}
								/>
							</FormField>
						</div>
						<div className="space-y-1.5 md:col-span-2">
							<p className="text-sm font-medium text-foreground">Adresse sur la boutique</p>
							<p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">
								{category
									? `…/categories/${category.slug} — conservée quand vous renommez la catégorie.`
									: "Générée automatiquement à partir du nom (unique dans la boutique)."}
							</p>
						</div>
					</div>
				</CardSection>

				<CardSection title="Image" description="Affichée en tête de la page de la catégorie.">
					{creating ? (
						<ImageField
							label="Image de la catégorie"
							hint="Envoyée avec la création."
							queued={image}
							onQueue={(file) => {
								setImage(file);
								setDirty(true);
							}}
							error={errors.image}
						/>
					) : (
						<ImageField
							label="Image de la catégorie"
							hint="Enregistrée dès l'envoi."
							image={category.image}
							onUpload={(form) => setCategoryImageAction(String(category.number), form)}
							onRemove={() => removeCategoryImageAction(String(category.number))}
						/>
					)}
				</CardSection>
			</fieldset>

			<div className="bg-surface sticky bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-10 rounded-lg border border-border px-4 py-3 shadow-sm sm:px-5 lg:bottom-3">
				{message ? (
					<p
						role="alert"
						className="mb-3 flex items-start gap-2 rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive"
					>
						<AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
						{message}
					</p>
				) : null}
				<div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-end">
					<p className="flex items-start gap-1.5 text-xs text-muted-foreground sm:mr-auto" aria-live="polite">
						{dirty ? (
							"Modifications non enregistrées."
						) : (
							<>
								<Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
								Une catégorie est commune à tous les canaux de la boutique.
							</>
						)}
					</p>
					<CancelButton
						dirty={dirty}
						href={category ? `/catalogue/categories/${category.number}` : "/catalogue/categories"}
						onDiscard={() => setDirty(false)}
					/>
					<Button type="submit" disabled={pending}>
						{pending ? "Enregistrement…" : creating ? "Créer la catégorie" : "Enregistrer les modifications"}
					</Button>
				</div>
			</div>
		</form>
	);
}

/** « Annuler »: leaves at once, or asks first when there are unsaved changes. */
export function CancelButton({
	dirty,
	href,
	onDiscard,
}: {
	dirty: boolean;
	href: string;
	onDiscard: () => void;
}) {
	const router = useRouter();
	if (!dirty)
		return (
			<Link href={href} className={studioButtonClassName({ variant: "outline-solid" })}>
				Annuler
			</Link>
		);
	return (
		<ConfirmDialog
			trigger={
				<Button type="button" variant="outline-solid">
					Annuler
				</Button>
			}
			title="Abandonner les modifications ?"
			description="Les changements non enregistrés seront perdus."
			confirmLabel="Abandonner"
			cancelLabel="Continuer la saisie"
			onConfirm={() => {
				onDiscard();
				// Saved data is reloaded from Saleor.
				if (window.location.pathname === href) window.location.reload();
				else router.push(href);
			}}
		/>
	);
}
