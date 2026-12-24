"use client";

import { useState } from "react";
import { CardSection } from "@studio/ui/card";
import { FormField } from "@studio/ui/form-field";
import { Input } from "@studio/ui/input";
import { SelectField } from "@studio/ui/select-field";
import { ConfirmDialog } from "@studio/ui/confirm-dialog";
import { Button } from "@studio/ui/button";
import { LIMITS, type HeroImageSource, type ImagePosition } from "@/lib/merchant-settings/storefront";
import { cn } from "@/lib/utils";
import { saveHeroAction, resetSectionAction } from "../actions";
import { Counter, DeviceSwitch, ImagePicker, ReadOnlyNotice, SaveBar, useVitrineEditor } from "../editor-kit";
import { HeroPreview } from "../previews";

export type HeroDraft = {
	heading: string;
	subheading: string;
	ctaLabel: string;
	destination: { type: "collection"; collectionId: string } | { type: "all" };
	imageSource: HeroImageSource;
	/** The custom photograph — kept while another source is selected. */
	image: { url: string; token?: string; alt: string; position: ImagePosition } | null;
};

type CollectionOption = {
	id: string;
	name: string;
	available: boolean;
	cover: { url: string; alt: string } | null;
};

const SOURCES: { value: HeroImageSource; title: string; text: string }[] = [
	{
		value: "collection",
		title: "Image de la collection sélectionnée",
		text: "La photo de couverture de la collection ouverte par le bouton. Elle suit les changements faits sur la collection.",
	},
	{ value: "custom", title: "Image personnalisée", text: "Une photo que vous ajoutez ici." },
	{
		value: "signature",
		title: "Motif signature MURIDEEN",
		text: "Le motif de la marque sur le fond Bissap.",
	},
];

const POSITIONS: { value: ImagePosition; label: string }[] = [
	{ value: "center", label: "Centre" },
	{ value: "top", label: "Haut" },
	{ value: "bottom", label: "Bas" },
	{ value: "left", label: "Gauche" },
	{ value: "right", label: "Droite" },
];

export function HeroEditor({
	initial,
	rev,
	configured,
	eyebrow,
	collections,
	canEdit,
}: {
	initial: HeroDraft;
	rev: string;
	configured: boolean;
	eyebrow: string;
	collections: CollectionOption[];
	canEdit: boolean;
}) {
	const editor = useVitrineEditor<HeroDraft>(initial, rev);
	const { draft, setDraft, errors } = editor;
	const [device, setDevice] = useState<"desktop" | "mobile">("desktop");
	// A new banner follows its destination (collection → its image) until a visual is picked.
	const [sourcePicked, setSourcePicked] = useState(configured);
	const set = <K extends keyof HeroDraft>(key: K, value: HeroDraft[K]) =>
		setDraft({ ...draft, [key]: value });
	const setDestination = (destination: HeroDraft["destination"]) =>
		setDraft({
			...draft,
			destination,
			...(sourcePicked
				? {}
				: { imageSource: destination.type === "collection" ? "collection" : "signature" }),
		});

	const selected =
		draft.destination.type === "collection"
			? collections.find(
					(collection) =>
						draft.destination.type === "collection" && collection.id === draft.destination.collectionId,
				)
			: undefined;
	const destinationValue = draft.destination.type === "collection" ? draft.destination.collectionId : "all";
	const options = [
		{ value: "all", label: "Toutes les créations" },
		...collections
			.filter((collection) => collection.available || collection.id === destinationValue)
			.map((collection) => ({
				value: collection.id,
				label: collection.available ? collection.name : `${collection.name} — non visible sur la boutique`,
			})),
	];

	/** What the storefront will show for the chosen source (same fallbacks as the storefront). */
	const shown =
		draft.imageSource === "custom"
			? draft.image
			: draft.imageSource === "collection" && selected?.available && selected.cover
				? { url: selected.cover.url, alt: selected.cover.alt }
				: null;
	const collectionNote =
		draft.imageSource !== "collection"
			? null
			: draft.destination.type === "all"
				? "Le bouton ouvre « Toutes les créations » : aucune image de collection n'est disponible. La boutique affiche le motif signature MURIDEEN."
				: !selected || !selected.available
					? "Cette collection n'est pas visible sur la boutique : la boutique affiche le motif signature MURIDEEN."
					: !selected.cover
						? `« ${selected.name} » n'a pas d'image de couverture : la boutique affiche le motif signature MURIDEEN. Ajoutez-en une dans Catalogue › Collections, elle apparaîtra ici automatiquement.`
						: `Image de couverture de « ${selected.name} ». Si elle change dans le catalogue, la bannière suit.`;

	const save = () =>
		void editor.save((input) =>
			saveHeroAction({ value: input.value, rev: input.token, requestId: input.requestId }),
		);

	return (
		<div className="grid gap-6 xl:grid-cols-[minmax(0,26rem)_minmax(0,1fr)]">
			<fieldset disabled={!canEdit || editor.pending} className="min-w-0 space-y-6">
				{!canEdit ? (
					<ReadOnlyNotice>Votre compte peut consulter cette section, mais pas la modifier.</ReadOnlyNotice>
				) : null}
				<CardSection title="Textes">
					<div className="space-y-4">
						<FormField id="hero-heading" label="Titre" required error={errors.heading}>
							<Input
								value={draft.heading}
								onChange={(event) => set("heading", event.target.value)}
								maxLength={LIMITS.heroHeading + 20}
								className="h-10"
							/>
						</FormField>
						<Counter value={draft.heading} max={LIMITS.heroHeading} />
						<FormField
							id="hero-subheading"
							label="Texte secondaire"
							hint="Facultatif."
							error={errors.subheading}
						>
							<textarea
								value={draft.subheading}
								onChange={(event) => set("subheading", event.target.value)}
								rows={3}
								className="bg-surface w-full rounded-md border border-input px-3 py-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
							/>
						</FormField>
						<Counter value={draft.subheading} max={LIMITS.heroSubheading} />
					</div>
				</CardSection>
				<CardSection title="Bouton">
					<div className="space-y-4">
						<FormField id="hero-cta" label="Texte du bouton" required error={errors.ctaLabel}>
							<Input
								value={draft.ctaLabel}
								onChange={(event) => set("ctaLabel", event.target.value)}
								maxLength={LIMITS.heroCtaLabel + 10}
								className="h-10"
							/>
						</FormField>
						<Counter value={draft.ctaLabel} max={LIMITS.heroCtaLabel} />
						<FormField
							id="hero-destination"
							label="Le bouton ouvre"
							hint={
								configured
									? "Seules les collections visibles sur la boutique sont proposées."
									: "Aujourd'hui, le bouton ouvre la première collection à la une. Choisissez sa destination."
							}
							error={errors.destination}
						>
							<SelectField
								label="Le bouton ouvre"
								value={destinationValue}
								onValueChange={(value) =>
									setDestination(
										value === "all" ? { type: "all" } : { type: "collection", collectionId: value },
									)
								}
								options={options}
							/>
						</FormField>
						{selected && !selected.available ? (
							<p role="alert" className="text-sm text-destructive">
								Cette collection n&apos;est plus visible sur la boutique : le bouton ouvre la première
								collection à la une, ou toutes les créations. Choisissez une autre destination.
							</p>
						) : null}
					</div>
				</CardSection>
				<CardSection title="Visuel">
					<div className="space-y-4">
						<div role="radiogroup" aria-label="Visuel de la bannière" className="grid gap-3">
							{SOURCES.map(({ value, title, text }) => (
								<label
									key={value}
									className={cn(
										"flex cursor-pointer items-start gap-3 rounded-md border p-4",
										draft.imageSource === value ? "border-primary bg-accent/40" : "border-border",
									)}
								>
									<input
										type="radio"
										name="hero-image-source"
										value={value}
										checked={draft.imageSource === value}
										onChange={() => {
											setSourcePicked(true);
											set("imageSource", value);
										}}
										className="mt-1 h-4 w-4 accent-primary"
									/>
									<span>
										<span className="block text-sm font-medium text-foreground">{title}</span>
										<span className="block text-sm text-muted-foreground">{text}</span>
									</span>
								</label>
							))}
						</div>
						{errors.imageSource ? (
							<p role="alert" className="text-sm text-destructive">
								{errors.imageSource}
							</p>
						) : null}
						{collectionNote ? (
							<p data-testid="hero-collection-note" className="text-sm text-muted-foreground">
								{collectionNote}
							</p>
						) : null}
						{draft.imageSource === "custom" ? (
							<>
								<ImagePicker
									label="Photo de la bannière"
									layout="hero"
									removeLabel="Retirer la photo"
									value={draft.image}
									error={errors.image}
									disabled={!canEdit}
									onChange={(picked) =>
										set(
											"image",
											picked
												? {
														url: picked.url,
														token: picked.token,
														alt: draft.image?.alt ?? "",
														position: draft.image?.position ?? "center",
													}
												: null,
										)
									}
								/>
								{draft.image ? (
									<>
										<FormField
											id="hero-alt"
											label="Description de l'image"
											required
											hint="Pour les personnes malvoyantes : décrivez la photo (tenue, couleurs), pas « image de bannière »."
											error={errors.imageAlt}
										>
											<Input
												value={draft.image.alt}
												onChange={(event) =>
													draft.image && set("image", { ...draft.image, alt: event.target.value })
												}
												maxLength={LIMITS.imageAlt + 20}
												className="h-10"
											/>
										</FormField>
										<FormField
											id="hero-position"
											label="Cadrage"
											hint="La partie de la photo à garder visible quand elle est recadrée."
										>
											<SelectField
												label="Cadrage"
												value={draft.image.position}
												onValueChange={(value) =>
													draft.image && set("image", { ...draft.image, position: value as ImagePosition })
												}
												options={POSITIONS}
											/>
										</FormField>
									</>
								) : null}
							</>
						) : draft.image ? (
							<p className="text-sm text-muted-foreground">
								Votre photo personnalisée reste enregistrée : choisissez « Image personnalisée » pour
								l&apos;afficher de nouveau.
							</p>
						) : null}
						{draft.imageSource === "signature" ? (
							<p className="text-sm text-muted-foreground">
								La boutique affiche le motif signature MURIDEEN.
							</p>
						) : null}
					</div>
				</CardSection>
				{configured && canEdit ? (
					<ConfirmDialog
						trigger={
							<Button type="button" variant="ghost" size="sm">
								Revenir à la bannière d&apos;origine
							</Button>
						}
						title="Revenir à la bannière d'origine ?"
						description="La boutique affichera de nouveau la bannière d'origine (titre, texte, bouton et motif signature). Vos réglages actuels seront effacés."
						confirmLabel="Revenir à l'origine"
						onConfirm={async () => {
							const result = await resetSectionAction({ section: "hero", rev: editor.version });
							if (result.ok) window.location.reload();
						}}
					/>
				) : null}
			</fieldset>
			<div className="min-w-0 space-y-3 xl:sticky xl:top-6 xl:self-start">
				<div className="flex items-center justify-between gap-3">
					<h2 className="text-sm font-semibold text-foreground">Aperçu</h2>
					<DeviceSwitch value={device} onChange={setDevice} />
				</div>
				<div className="rounded-lg border border-border bg-background p-2">
					<HeroPreview
						device={device}
						eyebrow={eyebrow}
						heading={draft.heading}
						subheading={draft.subheading}
						ctaLabel={draft.ctaLabel}
						image={shown}
						position={draft.imageSource === "custom" ? (draft.image?.position ?? "center") : "center"}
					/>
				</div>
				<p className="text-xs text-muted-foreground">
					Aperçu non publié : la boutique change seulement après « Enregistrer ».
				</p>
			</div>
			<div className="xl:col-span-2">
				<SaveBar editor={editor} onSave={save} canEdit={canEdit} />
			</div>
		</div>
	);
}
