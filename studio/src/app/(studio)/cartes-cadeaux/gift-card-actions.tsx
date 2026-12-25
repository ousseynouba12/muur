"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Eye, EyeOff, Mail, Power, RotateCw } from "lucide-react";
import { Button } from "@studio/ui/button";
import { ConfirmDialog } from "@studio/ui/confirm-dialog";
import { FormDialog } from "@studio/ui/form-dialog";
import { FormField } from "@studio/ui/form-field";
import { Input } from "@studio/ui/input";
import { useToast } from "@studio/ui/toast";
import {
	resendGiftCardAction,
	resendGiftCardElsewhereAction,
	revealGiftCardCodeAction,
	setGiftCardActiveAction,
} from "./actions";

const INTERRUPTED = "La connexion a été interrompue. Rechargez la page pour vérifier l'état de la carte.";

/** Payment staff and owner: the same card, to the address it was sent to. */
export function ResendGiftCardButton({ card, recipient }: { card: string; recipient: string | null }) {
	const router = useRouter();
	const toast = useToast();
	const [pending, setPending] = useState(false);
	return (
		<ConfirmDialog
			trigger={
				<Button size="sm" variant="outline-solid" disabled={pending || !recipient}>
					<RotateCw className="mr-1.5 h-4 w-4" aria-hidden="true" />
					Renvoyer l&apos;e-mail
				</Button>
			}
			title="Renvoyer la carte cadeau ?"
			description={
				recipient
					? `La carte est envoyée à nouveau à ${recipient}, avec son solde actuel. Rien d'autre ne change.`
					: "Aucune adresse e-mail n'est connue pour cette carte."
			}
			confirmLabel="Renvoyer"
			onConfirm={async () => {
				setPending(true);
				try {
					const result = await resendGiftCardAction(card);
					toast(result.message, result.ok ? "success" : "error");
					router.refresh();
				} catch {
					toast(INTERRUPTED, "error");
				} finally {
					setPending(false);
				}
			}}
		/>
	);
}

/** Owner: send the card to another address (recent sign-in). */
export function ResendElsewhereButton({ card }: { card: string }) {
	const [email, setEmail] = useState("");
	return (
		<FormDialog
			trigger={
				<Button size="sm" variant="ghost">
					<Mail className="mr-1.5 h-4 w-4" aria-hidden="true" />
					Envoyer à une autre adresse
				</Button>
			}
			title="Envoyer la carte à une autre adresse"
			description="La carte et son code sont envoyés à cette adresse. Elle reste utilisable par toute personne qui connaît le code."
			submitLabel="Envoyer"
			onOpen={() => setEmail("")}
			onSubmit={async () => {
				try {
					return await resendGiftCardElsewhereAction(card, email);
				} catch {
					return { ok: false, message: INTERRUPTED };
				}
			}}
		>
			{({ pending }) => (
				<FormField id="gift-card-other-email" label="Adresse e-mail" required>
					<Input
						type="email"
						autoComplete="off"
						value={email}
						disabled={pending}
						onChange={(event) => setEmail(event.target.value)}
					/>
				</FormField>
			)}
		</FormDialog>
	);
}

/** Owner: deactivate (no new use) or reactivate (recent sign-in). */
export function ToggleGiftCardButton({ card, active }: { card: string; active: boolean }) {
	const router = useRouter();
	const toast = useToast();
	const [pending, setPending] = useState(false);
	return (
		<ConfirmDialog
			trigger={
				<Button size="sm" variant={active ? "outline-solid" : "default"} disabled={pending}>
					<Power className="mr-1.5 h-4 w-4" aria-hidden="true" />
					{active ? "Désactiver" : "Réactiver"}
				</Button>
			}
			title={active ? "Désactiver la carte cadeau ?" : "Réactiver la carte cadeau ?"}
			description={
				active
					? "La carte ne pourra plus être utilisée, ni sur une nouvelle commande ni sur un panier en cours. Son solde est conservé : vous pourrez la réactiver."
					: "La carte pourra de nouveau être utilisée, pour le solde qui lui reste."
			}
			destructive={active}
			confirmLabel={active ? "Désactiver" : "Réactiver"}
			onConfirm={async () => {
				setPending(true);
				try {
					const result = await setGiftCardActiveAction(card, !active);
					toast(result.message, result.ok ? "success" : "error");
					router.refresh();
				} catch {
					toast(INTERRUPTED, "error");
				} finally {
					setPending(false);
				}
			}}
		/>
	);
}

/** Owner: shows the full code for this display only (recent sign-in, audited without the code). */
export function RevealCodeButton({ card, masked }: { card: string; masked: string }) {
	const toast = useToast();
	const [code, setCode] = useState<string | null>(null);
	const [pending, setPending] = useState(false);
	return (
		<span className="inline-flex flex-wrap items-center gap-2">
			<code
				className="rounded bg-accent/40 px-2 py-1 font-mono text-base tracking-widest text-foreground"
				data-testid="gift-card-code"
			>
				{code ?? masked}
			</code>
			{code ? (
				<Button size="sm" variant="ghost" onClick={() => setCode(null)}>
					<EyeOff className="mr-1.5 h-4 w-4" aria-hidden="true" />
					Masquer
				</Button>
			) : (
				<ConfirmDialog
					trigger={
						<Button size="sm" variant="ghost" disabled={pending}>
							<Eye className="mr-1.5 h-4 w-4" aria-hidden="true" />
							Afficher le code
						</Button>
					}
					title="Afficher le code complet ?"
					description="Toute personne qui connaît ce code peut utiliser la carte. Ne le communiquez qu'à sa destinataire. L'affichage est enregistré dans le journal du Studio (sans le code)."
					confirmLabel="Afficher le code"
					onConfirm={async () => {
						setPending(true);
						try {
							const result = await revealGiftCardCodeAction(card);
							if (result.ok) setCode(result.code);
							else toast(result.message, "error");
						} catch {
							toast(INTERRUPTED, "error");
						} finally {
							setPending(false);
						}
					}}
				/>
			)}
		</span>
	);
}
