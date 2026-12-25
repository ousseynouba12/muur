"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Gift, RotateCcw } from "lucide-react";
import { formatMoney } from "@studio/lib/format";
import { normalizeReference } from "@studio/lib/orders/settlement";
import { Button } from "@studio/ui/button";
import { ConfirmDialog } from "@studio/ui/confirm-dialog";
import { FormDialog } from "@studio/ui/form-dialog";
import { FormField } from "@studio/ui/form-field";
import { Input } from "@studio/ui/input";
import { SelectField } from "@studio/ui/select-field";
import { useToast } from "@studio/ui/toast";
import {
	refundGiftCardAction,
	resolveRefundAction,
	resolveRestorationAction,
	restoreGiftCardsAction,
} from "../actions";
import { InfoNote, MethodCards } from "./order-actions";

const INTERRUPTED =
	"La connexion a été interrompue. Rechargez la commande pour vérifier avant de recommencer.";

/** Cancelled order: gives back to each card exactly what this order used, once. */
export function RestoreGiftCardsButton({
	orderNumber,
	amount,
	currency,
}: {
	orderNumber: string;
	amount: number;
	currency: string;
}) {
	const router = useRouter();
	const toast = useToast();
	const [pending, setPending] = useState(false);
	return (
		<ConfirmDialog
			trigger={
				<Button size="sm" disabled={pending}>
					<Gift className="mr-1.5 h-4 w-4" aria-hidden="true" />
					Recréditer la carte cadeau
				</Button>
			}
			title="Recréditer la carte cadeau ?"
			description={`${formatMoney(amount, currency)} sont rendus à la carte cadeau utilisée sur cette commande annulée. Ce recrédit ne peut être fait qu'une fois ; l'argent éventuellement reçu par Wave ou Orange Money se rembourse à part.`}
			confirmLabel="Recréditer"
			onConfirm={async () => {
				setPending(true);
				try {
					const result = await restoreGiftCardsAction(orderNumber);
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

/**
 * Refund of a purchased gift card: the card is deactivated first, then its unused balance is
 * read and refunded. The amount is never typed: it is the balance Saleor reports afterwards.
 */
export function GiftCardRefundDialog({
	orderNumber,
	currency,
	balance,
	reasons,
	resume,
}: {
	orderNumber: string;
	currency: string;
	balance: number;
	reasons: { required: boolean; options: { id: string; title: string }[] };
	/** An interrupted refund: already deactivated and zeroed, recorded under its first reference. */
	resume?: { amount: number | null; reference: string | null; method: string | null } | null;
}) {
	const [method, setMethod] = useState("");
	const [reference, setReference] = useState("");
	const [reasonReferenceId, setReasonReferenceId] = useState("");
	const [reason, setReason] = useState("");
	const [confirmed, setConfirmed] = useState(false);
	const valid =
		Boolean(method) &&
		normalizeReference(reference) !== null &&
		(reasons.required ? Boolean(reasonReferenceId) : reason.trim().length >= 3) &&
		confirmed;
	return (
		<FormDialog
			trigger={
				<Button variant="outline-solid" className="w-full">
					<RotateCcw className="mr-2 h-4 w-4" aria-hidden="true" />
					Rembourser la carte cadeau
				</Button>
			}
			title="Rembourser la carte cadeau"
			description={`Commande n° ${orderNumber}`}
			submitLabel="Désactiver la carte et rembourser"
			submitDisabled={!valid}
			destructive
			wide
			onOpen={() => {
				setMethod(resume?.method ?? "");
				setReference(resume?.reference ?? "");
				setReasonReferenceId("");
				setReason("");
				setConfirmed(false);
			}}
			onSubmit={async () => {
				try {
					return await refundGiftCardAction(orderNumber, {
						method,
						reference,
						reason,
						reasonReferenceId,
						confirmed,
					});
				} catch {
					return { ok: false, message: INTERRUPTED };
				}
			}}
		>
			{({ errors }) => (
				<>
					<div className="rounded-lg border border-border bg-card px-3 py-2.5 text-sm">
						<p className="text-xs text-muted-foreground">
							{resume?.amount != null
								? "Montant retiré de la carte, à enregistrer"
								: "Solde non utilisé à ce jour"}
						</p>
						<p className="mt-0.5 font-semibold tabular-nums text-foreground">
							{formatMoney(resume?.amount ?? balance, currency)}
						</p>
					</div>
					{resume ? (
						<InfoNote>
							Reprise d&apos;un remboursement interrompu : la carte est déjà désactivée
							{resume.reference
								? ` et le remboursement sera enregistré sous la référence ${resume.reference}, saisie lors de la première tentative (jamais deux fois).`
								: "."}
						</InfoNote>
					) : null}
					<InfoNote>
						Dans l&apos;ordre : la carte est désactivée (plus aucune utilisation possible), son solde est
						vérifié puis remis à zéro, et ce montant exact est enregistré comme remboursé. Si une commande
						utilise la carte au même moment, seul ce qui reste est remboursé.
					</InfoNote>
					<MethodCards
						name="gift-card-refund-method"
						legend="Moyen de remboursement"
						methods={["wave", "orange_money"]}
						value={method}
						onChange={setMethod}
						error={errors.method}
					/>
					{reasons.required ? (
						<FormField
							id="gift-card-refund-reason-reference"
							label="Motif du remboursement"
							error={errors.reasonReferenceId}
							required
						>
							<SelectField
								label="Motif du remboursement"
								placeholder="Choisir un motif…"
								value={reasonReferenceId}
								onValueChange={setReasonReferenceId}
								options={reasons.options.map((option) => ({ value: option.id, label: option.title }))}
								invalid={Boolean(errors.reasonReferenceId)}
							/>
						</FormField>
					) : null}
					<FormField
						id="gift-card-refund-reason"
						label={reasons.required ? "Précision (facultatif)" : "Motif du remboursement"}
						hint="Visible par l'équipe dans l'historique, jamais par la cliente."
						error={errors.reason}
						required={!reasons.required}
					>
						<Input
							autoComplete="off"
							value={reason}
							maxLength={200}
							onChange={(event) => setReason(event.target.value)}
						/>
					</FormField>
					<FormField
						id="gift-card-refund-reference"
						label="Référence de la transaction"
						error={errors.reference}
						required
					>
						<Input
							autoComplete="off"
							autoCapitalize="characters"
							placeholder="Référence Wave ou Orange Money"
							value={reference}
							onChange={(event) => setReference(event.target.value)}
						/>
					</FormField>
					<label className="flex items-start gap-2 text-sm">
						<input
							type="checkbox"
							className="mt-0.5 h-4 w-4"
							checked={confirmed}
							onChange={(event) => setConfirmed(event.target.checked)}
						/>
						<span>J&apos;ai déjà remboursé ce montant à la cliente par Wave ou Orange Money.</span>
					</label>
				</>
			)}
		</FormDialog>
	);
}

/**
 * Owner: a restoration whose outcome the card history does not show without doubt. Nothing is
 * repeated automatically; the owner reads the balance changes listed above and decides.
 */
export function ResolveRestorationButtons({
	orderNumber,
	cardId,
	amount,
	currency,
}: {
	orderNumber: string;
	cardId: string;
	amount: number;
	currency: string;
}) {
	const router = useRouter();
	const toast = useToast();
	const run = async (decision: "applied" | "apply") => {
		try {
			const result = await resolveRestorationAction(orderNumber, cardId, decision);
			toast(result.message, result.ok ? "success" : "error");
			router.refresh();
		} catch {
			toast(INTERRUPTED, "error");
		}
	};
	return (
		<div className="flex flex-wrap gap-2">
			<ConfirmDialog
				trigger={
					<Button size="sm" variant="outline-solid">
						Le recrédit figure dans l&apos;historique
					</Button>
				}
				title="Clôturer sans recréditer ?"
				description={`Vous confirmez qu'un recrédit de ${formatMoney(amount, currency)} pour cette commande figure dans l'historique de la carte. Rien ne sera ajouté.`}
				confirmLabel="Clôturer"
				onConfirm={() => run("applied")}
			/>
			<ConfirmDialog
				trigger={<Button size="sm">Il n&apos;y figure pas : recréditer</Button>}
				title="Recréditer maintenant ?"
				description={`Vous confirmez qu'aucun recrédit de cette commande ne figure dans l'historique de la carte. ${formatMoney(amount, currency)} sont rendus à la carte, une seule fois.`}
				confirmLabel="Recréditer"
				onConfirm={() => run("apply")}
			/>
		</div>
	);
}

/** Owner: names the balance change that is the refund's zeroing, or restarts the zeroing. */
export function ResolveRefundDialog({
	orderNumber,
	cardId,
	currency,
	movements,
}: {
	orderNumber: string;
	cardId: string;
	currency: string;
	movements: { number: number; at: string; delta: number }[];
}) {
	const [choice, setChoice] = useState<string>("");
	return (
		<FormDialog
			trigger={
				<Button size="sm" variant="outline-solid">
					Vérifier le remboursement
				</Button>
			}
			title="Quel retrait est celui du remboursement ?"
			description={`Commande n° ${orderNumber}`}
			submitLabel="Retenir ce choix"
			submitDisabled={!choice}
			onOpen={() => setChoice("")}
			onSubmit={async () => {
				try {
					return await resolveRefundAction(
						orderNumber,
						cardId,
						choice === "restart" ? "restart" : Number(choice),
					);
				} catch {
					return { ok: false, message: INTERRUPTED };
				}
			}}
		>
			{() => (
				<fieldset className="space-y-2 text-sm">
					<legend className="mb-1 text-muted-foreground">
						Retraits enregistrés sur la carte depuis le début du remboursement :
					</legend>
					{movements.map((movement) => (
						<label key={movement.number} className="flex items-center gap-2">
							<input
								type="radio"
								name="refund-movement"
								value={String(movement.number)}
								checked={choice === String(movement.number)}
								onChange={(event) => setChoice(event.target.value)}
							/>
							<span className="tabular-nums">
								{new Date(movement.at).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "medium" })} :{" "}
								{formatMoney(-movement.delta, currency)} retirés
							</span>
						</label>
					))}
					<label className="flex items-center gap-2">
						<input
							type="radio"
							name="refund-movement"
							value="restart"
							checked={choice === "restart"}
							onChange={(event) => setChoice(event.target.value)}
						/>
						<span>Aucun de ces retraits : remettre le solde actuel à zéro</span>
					</label>
				</fieldset>
			)}
		</FormDialog>
	);
}
