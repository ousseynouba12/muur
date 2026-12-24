"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertCircle } from "lucide-react";
import { Button } from "@studio/ui/button";
import { CardSection } from "@studio/ui/card";
import { FormField } from "@studio/ui/form-field";
import { Input } from "@studio/ui/input";
import { useToast } from "@studio/ui/toast";
import { CancelButton, textareaClass } from "../categories/category-editor";
import { ImageField } from "../image-field";
import {
	createCollectionAction,
	removeCollectionImageAction,
	setCollectionImageAction,
	updateCollectionAction,
} from "./actions";

const newRequestId = () =>
	typeof crypto !== "undefined" && "randomUUID" in crypto
		? crypto.randomUUID()
		: `${Date.now()}-${Math.random().toString(36).slice(2)}-req`;

export type EditorCollection = {
	number: number;
	name: string;
	slug: string;
	description: string;
	descriptionSimplified: boolean;
	image: { url: string; alt: string | null } | null;
};

/** Name, description and cover image. Publication and products are managed on the page. */
export function CollectionEditor({ collection }: { collection?: EditorCollection }) {
	const router = useRouter();
	const toast = useToast();
	const creating = !collection;
	const [name, setName] = useState(collection?.name ?? "");
	const [description, setDescription] = useState(collection?.description ?? "");
	const [descriptionChanged, setDescriptionChanged] = useState(false);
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
			const input = { requestId: requestId.current, name, description, descriptionChanged };
			let result;
			if (creating) {
				const form = new FormData();
				if (image) form.append("image", image);
				result = await createCollectionAction(input, form);
			} else {
				result = await updateCollectionAction(String(collection.number), input);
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
			if (creating && result.number) router.push(`/catalogue/collections/${result.number}`);
			else router.refresh();
		} catch {
			setMessage(
				creating
					? "La connexion a été interrompue. Vérifiez la liste des collections avant de réessayer."
					: "La connexion a été interrompue. Rechargez la page pour vérifier avant de réessayer.",
			);
		} finally {
			inFlight.current = false;
			setPending(false);
		}
	}

	return (
		<form onSubmit={submit} noValidate onChange={() => setDirty(true)} className="space-y-6">
			<fieldset disabled={pending} className="min-w-0 space-y-6">
				<CardSection
					title="Informations"
					description="Ce que vos clientes voient sur la page de la collection."
				>
					<div className="grid gap-5">
						<FormField id="name" label="Nom de la collection" required error={errors.name}>
							<Input
								value={name}
								maxLength={250}
								onChange={(event) => setName(event.target.value)}
								className="h-10"
							/>
						</FormField>
						<FormField
							id="description"
							label="Description"
							hint={
								collection?.descriptionSimplified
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
						<div className="space-y-1.5">
							<p className="text-sm font-medium text-foreground">Adresse sur la boutique</p>
							<p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">
								{collection
									? `…/collections/${collection.slug} — conservée quand vous renommez la collection.`
									: "Générée automatiquement à partir du nom (unique dans la boutique)."}
							</p>
						</div>
					</div>
				</CardSection>

				<CardSection
					title="Image de couverture"
					description="Affichée sur la page de la collection et sur sa carte."
				>
					{creating ? (
						<ImageField
							label="Image de couverture"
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
							label="Image de couverture"
							hint="Enregistrée dès l'envoi."
							image={collection.image}
							onUpload={(form) => setCollectionImageAction(String(collection.number), form)}
							onRemove={() => removeCollectionImageAction(String(collection.number))}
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
					<p className="text-xs text-muted-foreground sm:mr-auto" aria-live="polite">
						{dirty
							? "Modifications non enregistrées."
							: creating
								? "La collection sera créée en brouillon : elle ne sera visible qu'après publication."
								: ""}
					</p>
					<CancelButton
						dirty={dirty}
						href={collection ? `/catalogue/collections/${collection.number}` : "/catalogue/collections"}
						onDiscard={() => setDirty(false)}
					/>
					<Button type="submit" disabled={pending}>
						{pending ? "Enregistrement…" : creating ? "Créer la collection" : "Enregistrer les modifications"}
					</Button>
				</div>
			</div>
		</form>
	);
}
