"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Gift } from "lucide-react";
import { Button } from "@studio/ui/button";
import { CardSection } from "@studio/ui/card";
import { FormField } from "@studio/ui/form-field";
import { Input } from "@studio/ui/input";
import { useToast } from "@studio/ui/toast";
import { createGiftCardAction } from "../actions";

/**
 * Owner: a card with a custom amount, sent by e-mail on creation. `request` identifies this form:
 * a repeated or interrupted submission finds the card already created instead of a second one.
 */
export function CreateGiftCardForm({ request, currencyLabel }: { request: string; currencyLabel: string }) {
	const router = useRouter();
	const toast = useToast();
	const [amount, setAmount] = useState("");
	const [email, setEmail] = useState("");
	const [note, setNote] = useState("");
	const [pending, setPending] = useState(false);
	const [errors, setErrors] = useState<Record<string, string>>({});
	const [error, setError] = useState<string | null>(null);

	async function submit(event: FormEvent) {
		event.preventDefault();
		if (pending) return;
		setPending(true);
		setError(null);
		try {
			const result = await createGiftCardAction({ amount, email, note, request });
			if (result.ok) {
				toast(result.message, "success");
				const target = result.id ? (atob(result.id).split(":")[1] ?? null) : null;
				router.push(target ? `/cartes-cadeaux/${target}` : "/cartes-cadeaux");
				router.refresh();
			} else {
				setErrors(result.fieldErrors ?? {});
				setError(result.message);
			}
		} catch {
			setError(
				"La connexion a été interrompue. Vérifiez la liste des cartes avant de recommencer : la même demande ne crée jamais deux cartes.",
			);
		} finally {
			setPending(false);
		}
	}

	return (
		<form onSubmit={submit} noValidate>
			<CardSection title="Nouvelle carte cadeau" icon={Gift}>
				<div className="grid gap-4 sm:max-w-md">
					<FormField
						id="gift-card-amount"
						label={`Montant (${currencyLabel})`}
						hint="Entre 1 000 et 1 000 000, sans décimales."
						error={errors.amount}
						required
					>
						<Input
							inputMode="numeric"
							autoComplete="off"
							value={amount}
							disabled={pending}
							onChange={(event) => setAmount(event.target.value)}
						/>
					</FormField>
					<FormField
						id="gift-card-email"
						label="Adresse e-mail de la destinataire"
						hint="La carte et son code lui sont envoyés dès la création."
						error={errors.email}
						required
					>
						<Input
							type="email"
							autoComplete="off"
							value={email}
							disabled={pending}
							onChange={(event) => setEmail(event.target.value)}
						/>
					</FormField>
					<FormField
						id="gift-card-note"
						label="Note interne (facultatif)"
						hint="Visible dans l'historique de la carte, jamais par la cliente."
					>
						<Input
							value={note}
							maxLength={500}
							disabled={pending}
							onChange={(event) => setNote(event.target.value)}
						/>
					</FormField>
				</div>
				{error ? (
					<p role="alert" className="mt-4 text-sm text-destructive">
						{error}
					</p>
				) : null}
				<div className="mt-5 flex flex-wrap items-center gap-3">
					<Button type="submit" disabled={pending}>
						{pending ? "Création…" : "Créer et envoyer la carte"}
					</Button>
					<p className="text-xs text-muted-foreground">
						Aucun paiement n&apos;est enregistré : cette carte n&apos;est pas une vente.
					</p>
				</div>
			</CardSection>
		</form>
	);
}
