"use client";

import { useState } from "react";
import { Info, Plus, Search } from "lucide-react";
import { Button } from "@studio/ui/button";
import { CardSection } from "@studio/ui/card";
import { ConfirmDialog } from "@studio/ui/confirm-dialog";
import { Input } from "@studio/ui/input";
import { LIMITS } from "@/lib/merchant-settings/storefront";
import { resetSectionAction, saveFeaturedCollectionsAction } from "../actions";
import { ReadOnlyNotice, SaveBar, useVitrineEditor } from "../editor-kit";
import { RailPreview } from "../previews";
import { SelectionList, Thumb, type SelectionItem } from "./selection";

export type CollectionChoice = { id: string; name: string; image: string | null; problem: string | null };

const fold = (text: string) => text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

export function CollectionsEditor({
	initial,
	rev,
	configured,
	catalogue,
	heading,
	canEdit,
}: {
	initial: string[];
	rev: string;
	configured: boolean;
	catalogue: CollectionChoice[];
	heading: string;
	canEdit: boolean;
}) {
	// `automatic`: nothing saved yet (the shop picks). Any change makes it the merchant's selection,
	// so an intentionally empty selection can be saved too.
	const editor = useVitrineEditor<{ collectionIds: string[]; automatic: boolean }>(
		{ collectionIds: initial, automatic: !configured },
		rev,
	);
	const { draft, setDraft, errors } = editor;
	const [query, setQuery] = useState("");
	const byId = new Map(catalogue.map((collection) => [collection.id, collection]));
	const selected: SelectionItem[] = draft.collectionIds.map(
		(id) => byId.get(id) ?? { id, name: "Collection supprimée", image: null, problem: "Introuvable" },
	);
	const full = draft.collectionIds.length >= LIMITS.featuredCollections;
	const candidates = catalogue
		.filter((collection) => !collection.problem && !draft.collectionIds.includes(collection.id))
		.filter((collection) => !query.trim() || fold(collection.name).includes(fold(query.trim())));
	const save = () =>
		void editor.save((input) =>
			saveFeaturedCollectionsAction({
				value: { collectionIds: input.value.collectionIds },
				rev: input.token,
				requestId: input.requestId,
			}),
		);

	return (
		<div className="space-y-6">
			{!canEdit ? (
				<ReadOnlyNotice>Votre compte peut consulter cette section, mais pas la modifier.</ReadOnlyNotice>
			) : null}
			{!configured ? (
				<p className="flex items-start gap-2 rounded-md border border-border bg-accent/40 p-3 text-sm text-foreground">
					<Info className="mt-0.5 h-4 w-4 shrink-0 text-hibiscus" aria-hidden="true" />
					Sélection automatique : la boutique affiche aujourd&apos;hui les premières collections publiées qui
					contiennent des créations. Choisissez vos collections ci-dessous pour décider vous-même.
				</p>
			) : null}
			<div className="grid gap-6 lg:grid-cols-2 [&>*]:min-w-0">
				<CardSection
					title="Votre sélection"
					description={`${draft.collectionIds.length} collection${draft.collectionIds.length > 1 ? "s" : ""} sur ${LIMITS.featuredCollections} · dans l'ordre d'affichage`}
				>
					<fieldset disabled={!canEdit || editor.pending} className="min-w-0 space-y-3">
						{selected.length > 0 ? (
							<SelectionList
								items={selected}
								noun="collection"
								onChange={(collectionIds) => setDraft({ collectionIds, automatic: false })}
							/>
						) : (
							<p className="rounded-md border border-dashed border-border p-4 text-sm text-muted-foreground">
								{draft.automatic
									? "Aucune collection choisie pour l'instant."
									: "Aucune collection : la section « Nos collections » sera masquée sur la boutique."}
							</p>
						)}
						{errors.selection ? (
							<p role="alert" className="text-sm text-destructive">
								{errors.selection}
							</p>
						) : null}
						{draft.automatic && canEdit ? (
							<Button
								type="button"
								variant="ghost"
								size="sm"
								onClick={() => setDraft({ collectionIds: [], automatic: false })}
							>
								Masquer la section sur la boutique
							</Button>
						) : null}
						{selected.some((item) => item.problem) ? (
							<p className="text-sm text-muted-foreground">
								Les collections signalées ne s&apos;affichent pas sur la boutique. Retirez-les ou
								remplacez-les.
							</p>
						) : null}
					</fieldset>
				</CardSection>
				<CardSection
					title="Ajouter une collection"
					description="Seules les collections publiées sur la boutique sont proposées."
				>
					<fieldset disabled={!canEdit || editor.pending} className="min-w-0 space-y-3">
						<div className="relative">
							<Search
								className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
								aria-hidden="true"
							/>
							<Input
								type="search"
								aria-label="Rechercher une collection"
								placeholder="Rechercher une collection"
								value={query}
								onChange={(event) => setQuery(event.target.value)}
								className="h-10 pl-9"
							/>
						</div>
						{full ? (
							<p className="text-sm text-muted-foreground">
								4 collections au maximum : retirez-en une pour en ajouter une autre.
							</p>
						) : null}
						<ul className="max-h-[26rem] divide-y divide-border overflow-y-auto rounded-md border border-border">
							{candidates.length === 0 ? (
								<li className="p-4 text-sm text-muted-foreground">Aucune autre collection publiée.</li>
							) : (
								candidates.map((collection) => (
									<li key={collection.id} className="flex items-center gap-3 p-3">
										<Thumb src={collection.image} />
										<span className="min-w-0 flex-1 truncate text-sm text-foreground">{collection.name}</span>
										<Button
											type="button"
											variant="outline-solid"
											size="sm"
											disabled={full}
											onClick={() =>
												setDraft({ collectionIds: [...draft.collectionIds, collection.id], automatic: false })
											}
											aria-label={`Ajouter « ${collection.name} »`}
										>
											<Plus className="h-4 w-4" aria-hidden="true" />
											Ajouter
										</Button>
									</li>
								))
							)}
						</ul>
					</fieldset>
				</CardSection>
			</div>
			<CardSection
				title="Aperçu"
				description="Non publié : la boutique change seulement après « Enregistrer »."
			>
				<RailPreview heading={heading} aspect="collection" cards={selected.filter((item) => !item.problem)} />
			</CardSection>
			{configured && canEdit ? (
				<ConfirmDialog
					trigger={
						<Button type="button" variant="ghost" size="sm">
							Revenir à la sélection automatique
						</Button>
					}
					title="Revenir à la sélection automatique ?"
					description="La boutique affichera de nouveau automatiquement les premières collections publiées. Votre sélection sera effacée."
					confirmLabel="Revenir à l'automatique"
					onConfirm={async () => {
						const result = await resetSectionAction({ section: "featuredCollections", rev: editor.version });
						if (result.ok) window.location.reload();
					}}
				/>
			) : null}
			<SaveBar editor={editor} onSave={save} canEdit={canEdit} />
		</div>
	);
}
