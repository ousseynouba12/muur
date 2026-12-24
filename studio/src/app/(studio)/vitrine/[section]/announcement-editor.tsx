"use client";

import { useState } from "react";
import { CardSection } from "@studio/ui/card";
import { FormField } from "@studio/ui/form-field";
import { Input } from "@studio/ui/input";
import { LIMITS } from "@/lib/merchant-settings/storefront";
import { saveAnnouncementAction } from "../actions";
import { Counter, DeviceSwitch, ReadOnlyNotice, SaveBar, useVitrineEditor } from "../editor-kit";
import { AnnouncementPreview } from "../previews";

type Draft = { enabled: boolean; message: string };

export function AnnouncementEditor({
	initial,
	rev,
	canEdit,
}: {
	initial: Draft;
	rev: string;
	canEdit: boolean;
}) {
	const editor = useVitrineEditor<Draft>(initial, rev);
	const { draft, setDraft, errors } = editor;
	const [device, setDevice] = useState<"desktop" | "mobile">("mobile");
	const save = () =>
		void editor.save((input) =>
			saveAnnouncementAction({ value: input.value, rev: input.token, requestId: input.requestId }),
		);

	return (
		<div className="grid gap-6 xl:grid-cols-[minmax(0,26rem)_minmax(0,1fr)]">
			<fieldset disabled={!canEdit || editor.pending} className="min-w-0 space-y-6">
				{!canEdit ? (
					<ReadOnlyNotice>Votre compte peut consulter cette section, mais pas la modifier.</ReadOnlyNotice>
				) : null}
				<CardSection title="Bandeau">
					<div className="space-y-4">
						<label className="flex items-center justify-between gap-4 rounded-md border border-border p-3">
							<span>
								<span className="block text-sm font-medium text-foreground">Afficher le bandeau</span>
								<span className="block text-xs text-muted-foreground">
									Désactivé, il disparaît sans laisser d&apos;espace en haut de la boutique.
								</span>
							</span>
							<input
								type="checkbox"
								role="switch"
								aria-checked={draft.enabled}
								checked={draft.enabled}
								onChange={(event) => setDraft({ ...draft, enabled: event.target.checked })}
								className="h-5 w-5 accent-primary"
							/>
						</label>
						<FormField
							id="announcement-message"
							label="Message"
							hint={`Une seule ligne : ${LIMITS.announcement} caractères au maximum pour rester lisible sur mobile. Texte simple, sans lien.`}
							error={errors.message}
						>
							<Input
								value={draft.message}
								onChange={(event) => setDraft({ ...draft, message: event.target.value })}
								maxLength={LIMITS.announcement + 20}
								className="h-10"
							/>
						</FormField>
						<Counter value={draft.message} max={LIMITS.announcement} />
					</div>
				</CardSection>
			</fieldset>
			<div className="min-w-0 space-y-3">
				<div className="flex items-center justify-between gap-3">
					<h2 className="text-sm font-semibold text-foreground">Aperçu</h2>
					<DeviceSwitch value={device} onChange={setDevice} />
				</div>
				<div className="rounded-lg border border-border bg-background p-2">
					{draft.enabled && draft.message.trim() ? (
						<AnnouncementPreview message={draft.message.trim()} device={device} />
					) : (
						<p className="p-6 text-center text-sm text-muted-foreground">
							Bandeau désactivé : rien ne s&apos;affiche au-dessus du menu.
						</p>
					)}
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
