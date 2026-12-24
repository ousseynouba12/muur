"use client";

import { useState } from "react";
import Link from "next/link";
import { AlertTriangle, X } from "lucide-react";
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
import { paymentBrandSrc } from "@/config/payment-brand-assets";
import { previewSettlementAction, saveSettlementAction } from "../actions";
import { ReadOnlyNotice, SaveBar, useVitrineEditor } from "../editor-kit";

type Method = { enabled: boolean; phone: string; holderName: string };
type Draft = { wave: Method; orangeMoney: Method };
type Change = { field: string; label: string; before: string; after: string };

const METHODS = [
	{ key: "wave", label: "Wave", logo: paymentBrandSrc("wave") },
	{ key: "orangeMoney", label: "Orange Money", logo: paymentBrandSrc("orange_money") },
] as const;

export function SettlementEditor({
	initial,
	fingerprint,
	canEdit,
	needsReauth,
}: {
	initial: Draft;
	fingerprint: string;
	canEdit: boolean;
	needsReauth: boolean;
}) {
	const editor = useVitrineEditor<Draft>(initial, fingerprint);
	const { draft, setDraft, errors } = editor;
	const [changes, setChanges] = useState<Change[] | null>(null);
	const [problem, setProblem] = useState<string | null>(null);
	const [confirming, setConfirming] = useState(false);
	const set = (method: keyof Draft, field: keyof Method, value: string | boolean) =>
		setDraft({ ...draft, [method]: { ...draft[method], [field]: value } });

	/** Step 1: the server validates and lists exactly what changes (previous → proposed). */
	async function review() {
		setProblem(null);
		const result = await previewSettlementAction({ value: draft }).catch(() => null);
		if (!result) return setProblem("La connexion a été interrompue. Réessayez.");
		if (!("changes" in result)) {
			if (!result.ok) editor.fail(result);
			return;
		}
		if (result.changes.length === 0) return setProblem("Aucun changement à enregistrer.");
		setChanges(result.changes);
	}

	/** Step 2: explicit confirmation of those exact changes, then the save. */
	async function confirm() {
		if (!changes) return;
		setConfirming(true);
		const fields = changes.map((change) => change.field);
		const result = await editor.save((input) =>
			saveSettlementAction({
				value: input.value,
				fingerprint: input.token,
				requestId: input.requestId,
				confirmed: true,
				confirmedFields: fields,
			}),
		);
		setConfirming(false);
		if (result) setChanges(null);
	}

	return (
		<div className="max-w-3xl space-y-6">
			{!canEdit ? (
				<ReadOnlyNotice>
					{needsReauth ? (
						<>
							Par sécurité, confirmez votre mot de passe dans{" "}
							<Link href="/compte" className="font-medium underline">
								Mon compte
							</Link>{" "}
							(valable 5 minutes) pour modifier les moyens de règlement.
						</>
					) : (
						"Votre compte peut consulter les moyens de règlement, mais pas les modifier."
					)}
				</ReadOnlyNotice>
			) : null}
			<p className="flex items-start gap-2 rounded-md border border-warning/40 bg-warning/10 p-3 text-sm text-foreground">
				<AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
				Ces numéros s&apos;affichent dans le paiement et les e-mails des prochaines commandes. Les commandes
				déjà passées gardent les instructions reçues au moment de la commande.
			</p>
			<fieldset disabled={!canEdit || editor.pending} className="min-w-0 space-y-6">
				{METHODS.map(({ key, label, logo }) => (
					<CardSection key={key} title={label}>
						<div className="space-y-4">
							<label className="flex items-center justify-between gap-4 rounded-md border border-border p-3">
								<span className="flex items-center gap-3">
									{logo ? (
										// eslint-disable-next-line @next/next/no-img-element -- supplied brand logo, used as is
										<img src={logo} alt="" className="h-8 w-8 rounded-md object-contain" />
									) : null}
									<span className="text-sm font-medium text-foreground">Proposer {label}</span>
								</span>
								<input
									type="checkbox"
									role="switch"
									aria-checked={draft[key].enabled}
									aria-label={`Proposer ${label}`}
									checked={draft[key].enabled}
									onChange={(event) => set(key, "enabled", event.target.checked)}
									className="h-5 w-5 accent-primary"
								/>
							</label>
							<div className="grid gap-4 sm:grid-cols-2">
								<FormField
									id={`${key}-phone`}
									label={`Numéro ${label}`}
									required={draft[key].enabled}
									hint="Mobile sénégalais, par exemple 77 123 45 67."
									error={errors[`${key}.phone`]}
								>
									<Input
										value={draft[key].phone}
										onChange={(event) => set(key, "phone", event.target.value)}
										inputMode="tel"
										autoComplete="off"
										className="h-10"
									/>
								</FormField>
								<FormField
									id={`${key}-holder`}
									label="Titulaire du compte"
									required={draft[key].enabled}
									hint="Le nom que la cliente ou le client voit au moment du transfert."
									error={errors[`${key}.holderName`]}
								>
									<Input
										value={draft[key].holderName}
										onChange={(event) => set(key, "holderName", event.target.value)}
										autoComplete="off"
										className="h-10"
									/>
								</FormField>
							</div>
						</div>
					</CardSection>
				))}
			</fieldset>
			{problem ? (
				<p role="alert" className="text-sm text-destructive">
					{problem}
				</p>
			) : null}
			<SaveBar
				editor={editor}
				onSave={() => void review()}
				canEdit={canEdit}
				saveLabel="Vérifier et enregistrer"
			/>

			<Dialog open={changes !== null} onOpenChange={(open) => !open && !confirming && setChanges(null)}>
				<DialogContent className="bg-surface inset-auto left-1/2 top-1/2 max-h-[90svh] w-[calc(100%-2rem)] max-w-lg -translate-x-1/2 -translate-y-1/2 gap-0 overflow-y-auto rounded-lg border border-border p-6 shadow-lg">
					<div className="flex items-start justify-between gap-4">
						<DialogTitle className="text-base font-semibold text-foreground">
							Confirmer les moyens de règlement
						</DialogTitle>
						<DialogClose className="-m-1 rounded-md p-1 text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
							<X className="h-4 w-4" aria-hidden="true" />
							<span className="sr-only">Fermer</span>
						</DialogClose>
					</div>
					<DialogDescription className="mt-2 text-sm text-muted-foreground">
						Ces changements s&apos;appliquent aux prochaines commandes : paiement, page de confirmation et
						e-mails. Les commandes déjà passées gardent leurs instructions d&apos;origine.
					</DialogDescription>
					<table className="mt-4 w-full text-sm">
						<thead>
							<tr className="text-left text-xs text-muted-foreground">
								<th className="pb-2 font-medium">Réglage</th>
								<th className="pb-2 font-medium">Avant</th>
								<th className="pb-2 font-medium">Après</th>
							</tr>
						</thead>
						<tbody className="divide-y divide-border">
							{changes?.map((change) => (
								<tr key={change.field}>
									<td className="py-2 pr-3 text-foreground">{change.label}</td>
									<td className="py-2 pr-3 text-muted-foreground line-through decoration-muted-foreground/50">
										{change.before}
									</td>
									<td className="py-2 font-medium text-foreground">{change.after}</td>
								</tr>
							))}
						</tbody>
					</table>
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
