"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { BadgeCheck, Calculator, RefreshCw, Truck } from "lucide-react";
import { formatMoney } from "@studio/lib/format";
import { Button } from "@studio/ui/button";
import { FormDialog } from "@studio/ui/form-dialog";
import { FormField } from "@studio/ui/form-field";
import { Input } from "@studio/ui/input";
import { useToast } from "@studio/ui/toast";
import { confirmQuoteAction, recheckQuoteAction, setQuoteFeeAction, waiveQuoteFeeAction } from "../actions";

/**
 * « Livraison à chiffrer » (payments role): set the delivery fee agreed with the customer, then
 * confirm it. Saleor computes every total; the preview below is an estimate shown while typing,
 * replaced by Saleor's figure once the fee is saved.
 */

const newRequestId = () =>
	typeof crypto !== "undefined" && "randomUUID" in crypto
		? crypto.randomUUID()
		: `${Date.now()}-${Math.random()}`.replace(".", "");

const wholeAmount = (text: string): number | null => {
	const compact = text.replace(/[\s  ]/g, "");
	return /^\d{1,9}$/.test(compact) ? Number(compact) : null;
};

export function QuoteFeeDialog({
	orderNumber,
	itemsTotal,
	currency,
	current,
	offered = false,
}: {
	orderNumber: string;
	/** Saleor's order total without the delivery fee (merchandise after discounts). */
	itemsTotal: number | null;
	currency: string;
	current: number | null;
	/** « Livraison offerte partout au Sénégal »: the fee is 0 (checked again on the server). */
	offered?: boolean;
}) {
	const initial = offered ? "0" : current === null ? "" : String(current);
	const [amount, setAmount] = useState(initial);
	const [requestId, setRequestId] = useState(newRequestId);
	const fee = wholeAmount(amount);
	return (
		<FormDialog
			trigger={
				<Button size="sm">
					<Calculator className="mr-1.5 h-4 w-4" aria-hidden="true" />
					{offered
						? "Confirmer la livraison offerte"
						: current === null
							? "Fixer les frais de livraison"
							: "Modifier les frais"}
				</Button>
			}
			title={
				offered
					? `Livraison offerte — commande n° ${orderNumber}`
					: `Frais de livraison — commande n° ${orderNumber}`
			}
			description={
				offered
					? "La livraison est offerte partout au Sénégal : aucun frais à calculer (0 F CFA), MURIDEEN la prend en charge. Enregistrez-la ; vous enverrez les instructions de règlement une fois la livraison confirmée avec la cliente."
					: "Indiquez les frais convenus avec la cliente. Le total de la commande est recalculé automatiquement ; rien n'est envoyé à la cliente à cette étape."
			}
			submitLabel={offered ? "Enregistrer la livraison offerte" : "Enregistrer les frais"}
			onOpen={() => {
				setRequestId(newRequestId());
				setAmount(initial);
			}}
			onSubmit={() => setQuoteFeeAction(orderNumber, { amount, requestId })}
		>
			{({ errors, pending }) => (
				<div className="space-y-4">
					<FormField
						id="quote-amount"
						label={`Frais de livraison (${currency === "XOF" ? "francs CFA" : currency})`}
						error={errors.amount}
						hint={
							offered
								? "Livraison offerte partout au Sénégal : 0 F CFA."
								: "Montant entier. 0 si vous offrez la livraison."
						}
					>
						<Input
							id="quote-amount"
							inputMode="numeric"
							autoComplete="off"
							value={amount}
							disabled={pending}
							readOnly={offered}
							onChange={(event) => setAmount(event.target.value)}
						/>
					</FormField>
					{itemsTotal !== null ? (
						<dl className="rounded-md bg-accent/50 p-3 text-sm" data-testid="quote-preview">
							<div className="flex justify-between gap-3 py-0.5">
								<dt className="text-muted-foreground">Articles</dt>
								<dd className="tabular-nums">{formatMoney(itemsTotal, currency)}</dd>
							</div>
							<div className="flex justify-between gap-3 py-0.5">
								<dt className="text-muted-foreground">Livraison</dt>
								<dd className="tabular-nums">{fee === null ? "—" : formatMoney(fee, currency)}</dd>
							</div>
							<div className="mt-1 flex justify-between gap-3 border-t border-border pt-1.5 font-semibold">
								<dt>Total estimé</dt>
								<dd className="tabular-nums">
									{fee === null ? "—" : formatMoney(itemsTotal + fee, currency)}
								</dd>
							</div>
							<p className="mt-1.5 text-xs text-muted-foreground">
								Estimation hors taxes éventuelles : le total définitif est calculé à l&apos;enregistrement
								(avec les taxes du pays de livraison, s&apos;il y en a).
							</p>
						</dl>
					) : null}
				</div>
			)}
		</FormDialog>
	);
}

export function ConfirmQuoteDialog({
	orderNumber,
	amount,
	total,
	currency,
	resume = false,
	offered = false,
}: {
	orderNumber: string;
	amount: number;
	total: number | null;
	currency: string;
	resume?: boolean;
	offered?: boolean;
}) {
	const [agreed, setAgreed] = useState(false);
	const [requestId, setRequestId] = useState(newRequestId);
	return (
		<FormDialog
			trigger={
				<Button size="sm" variant={resume ? "default" : "outline-solid"}>
					<BadgeCheck className="mr-1.5 h-4 w-4" aria-hidden="true" />
					{resume
						? "Terminer la confirmation"
						: offered
							? "Envoyer les instructions de règlement"
							: "Confirmer les frais"}
				</Button>
			}
			title={
				offered
					? `Livraison offerte confirmée — commande n° ${orderNumber}`
					: `Confirmer les frais de livraison — commande n° ${orderNumber}`
			}
			description={
				<>
					{offered ? (
						<>
							Livraison : <strong>offerte</strong>
						</>
					) : (
						<>
							Frais de livraison : <strong>{formatMoney(amount, currency)}</strong>
						</>
					)}
					{total !== null ? (
						<>
							{" "}
							· total à régler : <strong>{formatMoney(total, currency)}</strong>
						</>
					) : null}
					. La commande est confirmée et la cliente reçoit l&apos;e-mail « Commande confirmée » avec les
					instructions de règlement.{offered ? "" : " Les frais ne pourront plus être modifiés."}
				</>
			}
			submitLabel="Confirmer et envoyer les instructions"
			submitDisabled={!agreed}
			onOpen={() => {
				setAgreed(false);
				setRequestId(newRequestId());
			}}
			onSubmit={() => confirmQuoteAction(orderNumber, { agreed, requestId })}
		>
			{({ errors, pending }) => (
				<div className="space-y-1">
					<label
						htmlFor="quote-agreed"
						className="flex cursor-pointer items-start gap-2.5 text-sm text-foreground"
					>
						<input
							id="quote-agreed"
							type="checkbox"
							checked={agreed}
							disabled={pending}
							onChange={(event) => setAgreed(event.target.checked)}
							className="bg-surface mt-0.5 h-4 w-4 shrink-0 cursor-pointer rounded border-input text-primary focus:ring-ring"
						/>
						<span>
							{offered
								? "La livraison est possible à cette adresse (vérifié avec la cliente, par WhatsApp ou par téléphone)."
								: "La cliente a accepté ces frais de livraison (par WhatsApp ou par téléphone)."}
						</span>
					</label>
					{errors.agreed ? <p className="pl-6 text-xs text-destructive">{errors.agreed}</p> : null}
				</div>
			)}
		</FormDialog>
	);
}

export function RecheckQuoteButton({ orderNumber }: { orderNumber: string }) {
	const router = useRouter();
	const toast = useToast();
	const [pending, setPending] = useState(false);
	return (
		<Button
			size="sm"
			variant="outline-solid"
			disabled={pending}
			onClick={async () => {
				setPending(true);
				try {
					const result = await recheckQuoteAction(orderNumber);
					toast(result.message, result.ok ? "success" : "error");
					router.refresh();
				} catch {
					toast("La connexion a été interrompue. Rechargez la commande pour vérifier.", "error");
				} finally {
					setPending(false);
				}
			}}
		>
			<RefreshCw className="mr-1.5 h-4 w-4" aria-hidden="true" />
			Vérifier à nouveau
		</Button>
	);
}

export function WaiveQuoteDialog({ orderNumber }: { orderNumber: string }) {
	const [reason, setReason] = useState("");
	const [confirm, setConfirm] = useState(false);
	return (
		<FormDialog
			trigger={
				<Button size="sm" variant="outline-solid">
					<Truck className="mr-1.5 h-4 w-4" aria-hidden="true" />
					Livrer sans frais de livraison
				</Button>
			}
			title={`Livrer la commande n° ${orderNumber} sans frais de livraison ?`}
			description="Les frais de livraison de cette commande ne peuvent plus être fixés. Cette décision est enregistrée à votre nom ; sinon, annulez la commande (et remboursez ce qui a été reçu)."
			submitLabel="Enregistrer la décision"
			submitDisabled={!confirm || !reason.trim()}
			onOpen={() => {
				setReason("");
				setConfirm(false);
			}}
			onSubmit={() => waiveQuoteFeeAction(orderNumber, { confirm, reason })}
		>
			{({ errors, pending }) => (
				<div className="space-y-3">
					<FormField id="waive-reason" label="Raison" error={errors.reason}>
						<Input
							id="waive-reason"
							value={reason}
							maxLength={300}
							disabled={pending}
							onChange={(event) => setReason(event.target.value)}
						/>
					</FormField>
					<label
						htmlFor="waive-confirm"
						className="flex cursor-pointer items-start gap-2.5 text-sm text-foreground"
					>
						<input
							id="waive-confirm"
							type="checkbox"
							checked={confirm}
							disabled={pending}
							onChange={(event) => setConfirm(event.target.checked)}
							className="bg-surface mt-0.5 h-4 w-4 shrink-0 cursor-pointer rounded border-input text-primary focus:ring-ring"
						/>
						<span>Je confirme que cette commande sera livrée sans frais de livraison.</span>
					</label>
				</div>
			)}
		</FormDialog>
	);
}
