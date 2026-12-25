"use client";

import { useState } from "react";
import { HandCoins, RotateCcw, ShieldAlert } from "lucide-react";
import { formatMoney } from "@studio/lib/format";
import { normalizeReference } from "@studio/lib/orders/settlement";
import { Button } from "@studio/ui/button";
import { FormDialog } from "@studio/ui/form-dialog";
import { FormField } from "@studio/ui/form-field";
import { Input } from "@studio/ui/input";
import { acceptGapLossAction, recordGapPaymentAction, recordGapRefundAction } from "../actions";
import { InfoNote, MethodCards } from "./order-actions";

const INTERRUPTED =
	"La connexion a été interrompue. Rechargez la commande pour vérifier avant de recommencer.";
const newRequestId = () =>
	typeof crypto !== "undefined" && "randomUUID" in crypto
		? crypto.randomUUID()
		: `${Date.now()}-${Math.random().toString(36).slice(2)}`;

/** « Écart carte cadeau »: the customer paid the uncovered amount by Wave / Orange Money. */
export function GapPaymentDialog({
	orderNumber,
	uncovered,
	currency,
}: {
	orderNumber: string;
	uncovered: number;
	currency: string;
}) {
	const [method, setMethod] = useState("");
	const [amount, setAmount] = useState("");
	const [reference, setReference] = useState("");
	const [confirmed, setConfirmed] = useState(false);
	const [requestId, setRequestId] = useState(newRequestId);
	const valid =
		Boolean(method) && amount.trim() !== "" && normalizeReference(reference) !== null && confirmed;
	return (
		<FormDialog
			trigger={
				<Button className="w-full" data-testid="gap-payment-open">
					<HandCoins className="mr-2 h-4 w-4" aria-hidden="true" />
					Enregistrer le règlement de l&apos;écart
				</Button>
			}
			title="Règlement de l'écart carte cadeau"
			description={`Commande n° ${orderNumber}`}
			submitLabel="Enregistrer le règlement"
			submitDisabled={!valid}
			onOpen={() => {
				setMethod("");
				setAmount(String(uncovered));
				setReference("");
				setConfirmed(false);
				setRequestId(newRequestId());
			}}
			onSubmit={async () => {
				try {
					const result = await recordGapPaymentAction(orderNumber, { method, amount, reference, requestId });
					// A refusal changes nothing: the corrected submission is a new request.
					if (!result.ok) setRequestId(newRequestId());
					return result;
				} catch {
					return { ok: false, message: INTERRUPTED };
				}
			}}
		>
			{({ errors }) => (
				<>
					<div className="rounded-lg border border-border bg-card px-3 py-2.5 text-sm">
						<p className="text-xs text-muted-foreground">Écart à régler</p>
						<p className="mt-0.5 font-semibold tabular-nums text-foreground">
							{formatMoney(uncovered, currency)}
						</p>
					</div>
					<InfoNote>
						Enregistrez ce règlement seulement après avoir vérifié le transfert de la cliente. Il débloque la
						préparation et reste noté dans l&apos;historique de la commande, à part de ses règlements : la
						commande est déjà comptée comme réglée.
					</InfoNote>
					<MethodCards
						name="gap-payment-method"
						legend="Moyen de paiement reçu"
						methods={["wave", "orange_money"]}
						value={method}
						onChange={setMethod}
						error={errors.method}
					/>
					<FormField id="gap-payment-amount" label="Montant reçu" error={errors.amount} required>
						<Input
							inputMode="numeric"
							autoComplete="off"
							value={amount}
							onChange={(event) => setAmount(event.target.value)}
						/>
					</FormField>
					<FormField
						id="gap-payment-reference"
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
						<span>J&apos;ai vérifié la réception de ce montant sur le compte de la boutique.</span>
					</label>
				</>
			)}
		</FormDialog>
	);
}

/** « Écart carte cadeau »: the owner accepts the loss (reason kept in the history and the journal). */
export function GapLossDialog({
	orderNumber,
	uncovered,
	currency,
}: {
	orderNumber: string;
	uncovered: number;
	currency: string;
}) {
	const [reason, setReason] = useState("");
	const [confirmed, setConfirmed] = useState(false);
	const [requestId, setRequestId] = useState(newRequestId);
	const valid = reason.trim().length >= 10 && confirmed;
	return (
		<FormDialog
			trigger={
				<Button variant="outline-solid" className="w-full" data-testid="gap-loss-open">
					<ShieldAlert className="mr-2 h-4 w-4" aria-hidden="true" />
					Accepter la perte
				</Button>
			}
			title="Accepter la perte de l'écart"
			description={`Commande n° ${orderNumber}`}
			submitLabel="Accepter la perte"
			submitDisabled={!valid}
			destructive
			onOpen={() => {
				setReason("");
				setConfirmed(false);
				setRequestId(newRequestId());
			}}
			onSubmit={async () => {
				try {
					const result = await acceptGapLossAction(orderNumber, { reason, requestId });
					// A refusal changes nothing: the corrected submission is a new request.
					if (!result.ok) setRequestId(newRequestId());
					return result;
				} catch {
					return { ok: false, message: INTERRUPTED };
				}
			}}
		>
			{({ errors }) => (
				<>
					<InfoNote>
						La commande pourra être préparée sans que {formatMoney(uncovered, currency)} soient payés par une
						carte ou par la cliente. Cette décision est enregistrée avec votre nom et la raison.
					</InfoNote>
					<FormField
						id="gap-loss-reason"
						label="Raison"
						hint="Visible par l'équipe dans l'historique, jamais par la cliente."
						error={errors.reason}
						required
					>
						<Input
							autoComplete="off"
							value={reason}
							maxLength={300}
							onChange={(event) => setReason(event.target.value)}
						/>
					</FormField>
					<label className="flex items-start gap-2 text-sm">
						<input
							type="checkbox"
							className="mt-0.5 h-4 w-4"
							checked={confirmed}
							onChange={(event) => setConfirmed(event.target.checked)}
						/>
						<span>J&apos;accepte que la boutique ne perçoive pas ce montant.</span>
					</label>
				</>
			)}
		</FormDialog>
	);
}

/**
 * Cancelled order: records a refund of the gap payment that the merchant has ALREADY made by Wave /
 * Orange Money. Studio transfers no money; the confirmation box is required.
 */
export function GapRefundDialog({
	orderNumber,
	amount,
	currency,
	paidWith,
}: {
	orderNumber: string;
	amount: number;
	currency: string;
	/** The gap payment being given back: method label, reference and date (already formatted). */
	paidWith: string;
}) {
	const [method, setMethod] = useState("");
	const [reference, setReference] = useState("");
	const [confirmed, setConfirmed] = useState(false);
	const [requestId, setRequestId] = useState(newRequestId);
	const valid = Boolean(method) && normalizeReference(reference) !== null && confirmed;
	return (
		<FormDialog
			trigger={
				<Button className="w-full" data-testid="gap-refund-open">
					<RotateCcw className="mr-2 h-4 w-4" aria-hidden="true" />
					Enregistrer le remboursement de l&apos;écart
				</Button>
			}
			title="Enregistrer un remboursement déjà effectué"
			description={`Commande n° ${orderNumber}`}
			submitLabel="Enregistrer le remboursement effectué"
			submitDisabled={!valid}
			onOpen={() => {
				setMethod("");
				setReference("");
				setConfirmed(false);
				setRequestId(newRequestId());
			}}
			onSubmit={async () => {
				try {
					const result = await recordGapRefundAction(orderNumber, {
						method,
						reference,
						confirmed,
						requestId,
					});
					if (!result.ok) setRequestId(newRequestId());
					return result;
				} catch {
					return { ok: false, message: INTERRUPTED };
				}
			}}
		>
			{({ errors }) => (
				<>
					<div className="rounded-lg border border-border bg-card px-3 py-2.5 text-sm">
						<p className="text-xs text-muted-foreground">Écart à rendre à la cliente</p>
						<p className="mt-0.5 font-semibold tabular-nums text-foreground">
							{formatMoney(amount, currency)}
						</p>
						<p className="mt-1 text-xs text-muted-foreground">Reçu {paidWith}</p>
					</div>
					<InfoNote>
						MURIDEEN Studio n&apos;envoie pas d&apos;argent. Faites d&apos;abord le remboursement vous-même
						par Wave ou Orange Money, puis enregistrez-le ici avec la référence de ce transfert. Il n&apos;est
						enregistré qu&apos;une fois.
					</InfoNote>
					<MethodCards
						name="gap-refund-method"
						legend="Moyen utilisé pour rembourser"
						methods={["wave", "orange_money"]}
						value={method}
						onChange={setMethod}
						error={errors.method}
					/>
					<FormField
						id="gap-refund-reference"
						label="Référence du transfert de remboursement"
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
						<span>
							J&apos;ai déjà remboursé {formatMoney(amount, currency)} à la cliente par Wave ou Orange Money.
						</span>
					</label>
					{errors.confirmed ? <p className="text-sm text-destructive">{errors.confirmed}</p> : null}
				</>
			)}
		</FormDialog>
	);
}
