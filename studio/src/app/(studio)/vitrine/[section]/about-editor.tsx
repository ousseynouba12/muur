"use client";

import { useState } from "react";
import { Button } from "@studio/ui/button";
import { CardSection } from "@studio/ui/card";
import { ConfirmDialog } from "@studio/ui/confirm-dialog";
import { FormField } from "@studio/ui/form-field";
import { Input } from "@studio/ui/input";
import { LIMITS } from "@/lib/merchant-settings/storefront";
import { resetSectionAction, saveAboutAction } from "../actions";
import { Counter, DeviceSwitch, ImagePicker, ReadOnlyNotice, SaveBar, useVitrineEditor } from "../editor-kit";
import { AboutPreview } from "../previews";

type Draft = {
	title: string;
	intro: string;
	body: string;
	image: { url: string; token?: string; alt: string } | null;
};

const TEXTAREA =
	"bg-surface w-full rounded-md border border-input px-3 py-2 text-sm leading-relaxed text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

export function AboutEditor({
	initial,
	rev,
	configured,
	eyebrow,
	pageUrl,
	canEdit,
}: {
	initial: Draft;
	rev: string;
	configured: boolean;
	eyebrow: string;
	pageUrl: string | null;
	canEdit: boolean;
}) {
	const editor = useVitrineEditor<Draft>(initial, rev);
	const { draft, setDraft, errors } = editor;
	const [device, setDevice] = useState<"desktop" | "mobile">("desktop");
	const save = () =>
		void editor.save((input) =>
			saveAboutAction({ value: input.value, rev: input.token, requestId: input.requestId }),
		);

	return (
		<div className="grid gap-6 xl:grid-cols-[minmax(0,30rem)_minmax(0,1fr)]">
			<fieldset disabled={!canEdit || editor.pending} className="min-w-0 space-y-6">
				{!canEdit ? (
					<ReadOnlyNotice>Votre compte peut consulter cette section, mais pas la modifier.</ReadOnlyNotice>
				) : null}
				<CardSection
					title="Texte"
					description={
						pageUrl
							? "Page indépendante, à son adresse habituelle (/a-propos)."
							: "Page indépendante (/a-propos)."
					}
				>
					<div className="space-y-4">
						<FormField id="about-title" label="Titre de la page" required error={errors.title}>
							<Input
								value={draft.title}
								onChange={(event) => setDraft({ ...draft, title: event.target.value })}
								className="h-10"
							/>
						</FormField>
						<Counter value={draft.title} max={LIMITS.aboutTitle} />
						<FormField
							id="about-intro"
							label="Phrase d'introduction"
							hint="Facultative, sous le titre."
							error={errors.intro}
						>
							<textarea
								value={draft.intro}
								rows={2}
								onChange={(event) => setDraft({ ...draft, intro: event.target.value })}
								className={TEXTAREA}
							/>
						</FormField>
						<Counter value={draft.intro} max={LIMITS.aboutIntro} />
						<FormField
							id="about-body"
							label="Présentation de la marque"
							required
							hint="Laissez une ligne vide entre deux paragraphes. Mise en forme : **gras** et *italique*. Pas de HTML ni de lien."
							error={errors.body}
						>
							<textarea
								value={draft.body}
								rows={14}
								onChange={(event) => setDraft({ ...draft, body: event.target.value })}
								className={TEXTAREA}
							/>
						</FormField>
						<Counter value={draft.body} max={LIMITS.aboutBody} />
					</div>
				</CardSection>
				<CardSection title="Image" description="Facultative. Sans image, la page affiche le motif signature.">
					<div className="space-y-4">
						<ImagePicker
							layout="about"
							label="Photo de présentation"
							value={draft.image}
							error={errors.image}
							disabled={!canEdit}
							onChange={(picked) =>
								setDraft({
									...draft,
									image: picked
										? { url: picked.url, token: picked.token, alt: draft.image?.alt ?? "" }
										: null,
								})
							}
						/>
						{draft.image ? (
							<FormField id="about-alt" label="Description de l'image" required error={errors.imageAlt}>
								<Input
									value={draft.image.alt}
									onChange={(event) =>
										draft.image && setDraft({ ...draft, image: { ...draft.image, alt: event.target.value } })
									}
									className="h-10"
								/>
							</FormField>
						) : null}
					</div>
				</CardSection>
				{configured && canEdit ? (
					<ConfirmDialog
						trigger={
							<Button type="button" variant="ghost" size="sm">
								Revenir au texte d&apos;origine
							</Button>
						}
						title="Revenir au texte d'origine ?"
						description="La page À propos affichera de nouveau son texte d'origine. Votre texte actuel sera effacé."
						confirmLabel="Revenir à l'origine"
						onConfirm={async () => {
							const result = await resetSectionAction({ section: "about", rev: editor.version });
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
				<div className="max-h-[48rem] overflow-y-auto rounded-lg border border-border bg-background p-2">
					<AboutPreview
						device={device}
						eyebrow={eyebrow}
						title={draft.title}
						intro={draft.intro}
						body={draft.body}
						image={draft.image?.url ?? null}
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
