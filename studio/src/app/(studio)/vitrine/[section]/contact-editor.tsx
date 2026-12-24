"use client";

import { useState } from "react";
import Link from "next/link";
import { AtSign, Instagram, MessageCircle, X } from "lucide-react";
import { Button } from "@studio/ui/button";
import { CardSection } from "@studio/ui/card";
import { FormField } from "@studio/ui/form-field";
import { Input } from "@studio/ui/input";
import {
	Dialog,
	DialogClose,
	DialogContent,
	DialogDescription,
	DialogTitle,
} from "@/ui/components/ui/dialog";
import { TiktokIcon } from "@/ui/atoms/tiktok-icon";
import { saveContactAction } from "../actions";
import { ReadOnlyNotice, SaveBar, useVitrineEditor } from "../editor-kit";

type Draft = { instagram: string; tiktok: string; whatsapp: string; email: string };
type WhatsappChange = { before: string; after: string; token: string };

export function ContactEditor({
	initial,
	fingerprint,
	canEdit,
	whatsappNeedsReauth,
}: {
	initial: Draft;
	fingerprint: string;
	canEdit: boolean;
	/** Owner without a recent sign-in: the WhatsApp number cannot change until they confirm it. */
	whatsappNeedsReauth: boolean;
}) {
	const editor = useVitrineEditor<Draft>(initial, fingerprint);
	const { draft, setDraft, errors } = editor;
	const [change, setChange] = useState<WhatsappChange | null>(null);
	const [confirming, setConfirming] = useState(false);

	/** The server decides whether the WhatsApp number changes and returns previous → proposed. */
	async function save(confirmedWhatsapp?: string) {
		const result = await editor.save((input) =>
			saveContactAction({
				value: input.value,
				fingerprint: input.token,
				requestId: input.requestId,
				...(confirmedWhatsapp !== undefined ? { confirmed: true, confirmedWhatsapp } : {}),
			}),
		);
		if (result && !result.ok && result.whatsappChange) setChange(result.whatsappChange);
		return result;
	}

	async function confirm() {
		if (!change) return;
		setConfirming(true);
		const result = await save(change.token);
		setConfirming(false);
		if (result && (result.ok || !result.whatsappChange)) setChange(null);
	}

	const set = (key: keyof Draft) => (event: React.ChangeEvent<HTMLInputElement>) =>
		setDraft({ ...draft, [key]: event.target.value });

	return (
		<div className="max-w-2xl space-y-6">
			{!canEdit ? (
				<ReadOnlyNotice>
					Cette section est réservée à la propriétaire de la boutique : vous pouvez la consulter seulement.
				</ReadOnlyNotice>
			) : null}
			<fieldset disabled={!canEdit || editor.pending} className="min-w-0 space-y-6">
				<CardSection
					title="Moyens de contact"
					description="Affichés dans le pied de page de la boutique. Un champ vide masque le lien."
				>
					<div className="space-y-5">
						<FormField
							id="contact-instagram"
							label="Instagram"
							hint="Nom du compte (@muriideen) ou adresse du profil. Facultatif."
							error={errors.instagram}
						>
							<Input
								value={draft.instagram}
								onChange={set("instagram")}
								className="h-10"
								autoComplete="off"
							/>
						</FormField>
						<FormField
							id="contact-tiktok"
							label="TikTok"
							hint="Nom du compte (@muriideen) ou adresse du profil (tiktok.com/@muriideen). Facultatif."
							error={errors.tiktok}
						>
							<Input value={draft.tiktok} onChange={set("tiktok")} className="h-10" autoComplete="off" />
						</FormField>
						<FormField
							id="contact-whatsapp"
							label="WhatsApp"
							required
							hint="Un seul numéro pour toute la boutique : contact et envoi des preuves de paiement. Par exemple 77 123 45 67. Le changer demande une confirmation."
							error={errors.whatsapp}
						>
							<Input
								value={draft.whatsapp}
								onChange={set("whatsapp")}
								inputMode="tel"
								className="h-10"
								autoComplete="off"
							/>
						</FormField>
						{canEdit && whatsappNeedsReauth ? (
							<p className="text-sm text-muted-foreground">
								Pour changer le numéro WhatsApp, confirmez d&apos;abord votre mot de passe dans{" "}
								<Link href="/compte" className="font-medium text-foreground underline">
									Mon compte
								</Link>{" "}
								(valable 5 minutes). Les autres champs s&apos;enregistrent sans cette étape.
							</p>
						) : null}
						<FormField
							id="contact-email"
							label="Adresse e-mail de contact"
							hint="Affichée aux clientes et clients. Facultative. Ce n'est pas l'adresse d'envoi des e-mails de commande."
							error={errors.email}
						>
							<Input
								type="email"
								value={draft.email}
								onChange={set("email")}
								className="h-10"
								autoComplete="off"
							/>
						</FormField>
					</div>
				</CardSection>
			</fieldset>
			<CardSection
				title="Sur la boutique"
				description="Ce que verront vos clientes et clients après l'enregistrement."
			>
				<ul className="flex flex-wrap gap-3 text-sm text-foreground">
					{draft.instagram.trim() ? (
						<li className="flex items-center gap-1.5 rounded-full border border-border px-3 py-1.5">
							<Instagram className="h-4 w-4" aria-hidden="true" /> Instagram
						</li>
					) : null}
					{draft.tiktok.trim() ? (
						<li className="flex items-center gap-1.5 rounded-full border border-border px-3 py-1.5">
							<TiktokIcon className="h-4 w-4" strokeWidth={2} /> TikTok
						</li>
					) : null}
					{draft.whatsapp.trim() ? (
						<li className="flex items-center gap-1.5 rounded-full border border-border px-3 py-1.5">
							<MessageCircle className="h-4 w-4" aria-hidden="true" /> WhatsApp
						</li>
					) : null}
					{draft.email.trim() ? (
						<li className="flex items-center gap-1.5 rounded-full border border-border px-3 py-1.5">
							<AtSign className="h-4 w-4" aria-hidden="true" /> E-mail
						</li>
					) : null}
				</ul>
				<p className="mt-3 text-xs text-muted-foreground">
					Les messages WhatsApp restent préparés par la boutique et envoyés par la cliente ou le client : rien
					n&apos;est envoyé automatiquement.
				</p>
			</CardSection>
			<SaveBar editor={editor} onSave={() => void save()} canEdit={canEdit} />

			<Dialog open={change !== null} onOpenChange={(open) => !open && !confirming && setChange(null)}>
				<DialogContent className="bg-surface inset-auto left-1/2 top-1/2 max-h-[90svh] w-[calc(100%-2rem)] max-w-lg -translate-x-1/2 -translate-y-1/2 gap-0 overflow-y-auto rounded-lg border border-border p-6 shadow-lg">
					<div className="flex items-start justify-between gap-4">
						<DialogTitle className="text-base font-semibold text-foreground">
							Confirmer le numéro WhatsApp
						</DialogTitle>
						<DialogClose className="-m-1 rounded-md p-1 text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
							<X className="h-4 w-4" aria-hidden="true" />
							<span className="sr-only">Fermer</span>
						</DialogClose>
					</div>
					<DialogDescription className="mt-2 text-sm text-muted-foreground">
						Vos clientes et clients envoient la preuve de leur paiement Wave ou Orange Money à ce numéro. Il
						s&apos;applique aux prochaines commandes : les commandes déjà passées gardent le numéro reçu au
						moment de la commande.
					</DialogDescription>
					<dl className="mt-4 grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 rounded-md border border-border p-3 text-sm">
						<dt className="text-muted-foreground">Avant</dt>
						<dd
							data-testid="whatsapp-before"
							className="whitespace-nowrap text-muted-foreground line-through decoration-muted-foreground/50"
						>
							{change?.before}
						</dd>
						<dt className="text-muted-foreground">Après</dt>
						<dd data-testid="whatsapp-after" className="whitespace-nowrap font-medium text-foreground">
							{change?.after}
						</dd>
					</dl>
					<div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
						<DialogClose asChild>
							<Button type="button" variant="outline-solid" size="sm" disabled={confirming}>
								Revenir au formulaire
							</Button>
						</DialogClose>
						<Button type="button" size="sm" onClick={() => void confirm()} disabled={confirming}>
							{confirming ? "Enregistrement…" : "Confirmer et enregistrer"}
						</Button>
					</div>
				</DialogContent>
			</Dialog>
		</div>
	);
}
