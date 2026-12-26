"use client";

import { useState, type ReactNode } from "react";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { Ban, Check, CheckCircle2, Info, PackageCheck, RotateCcw, Wallet } from "lucide-react";
import { cn } from "@/lib/utils";
import { paymentBrandSrc } from "@/config/payment-brand-assets";
import { currencyLabel, formatMoney } from "@studio/lib/format";
import { compareMoney, parseAmountInput } from "@studio/lib/orders/money";
import { METHOD_LABELS, normalizeReference, type SettlementMethod } from "@studio/lib/orders/settlement";
import { SelectField } from "@studio/ui/select-field";
import { Button } from "@studio/ui/button";
import { ConfirmDialog } from "@studio/ui/confirm-dialog";
import { FormDialog } from "@studio/ui/form-dialog";
import { FormField } from "@studio/ui/form-field";
import { Input } from "@studio/ui/input";
import { useToast } from "@studio/ui/toast";
import {
	acceptDeliveryAreaAction,
	cancelOrderAction,
	confirmOrderAction,
	fulfilOrderAction,
	recordRefundAction,
	recordSettlementAction,
} from "../actions";

const plainAmount = (amount: number) => String(amount).replace(".", ",");
const newRequestId = () =>
	typeof crypto !== "undefined" && "randomUUID" in crypto
		? crypto.randomUUID()
		: `${Date.now()}-${Math.random()}`.replace(".", "");
const BRAND: Record<SettlementMethod, "wave" | "orange_money"> = {
	wave: "wave",
	orange_money: "orange_money",
};

export function InfoNote({ children }: { children: ReactNode }) {
	return (
		<p className="flex items-start gap-2.5 rounded-md bg-accent/60 px-3 py-2.5 text-sm text-foreground">
			<Info className="mt-0.5 h-4 w-4 shrink-0 text-hibiscus" aria-hidden="true" />
			<span>{children}</span>
		</p>
	);
}

function Checkbox({
	id,
	checked,
	onChange,
	error,
	children,
}: {
	id: string;
	checked: boolean;
	onChange: (checked: boolean) => void;
	error?: string;
	children: ReactNode;
}) {
	return (
		<div className="space-y-1">
			<label htmlFor={id} className="flex cursor-pointer items-start gap-2.5 text-sm text-foreground">
				<input
					id={id}
					type="checkbox"
					checked={checked}
					onChange={(event) => onChange(event.target.checked)}
					aria-invalid={error ? true : undefined}
					aria-describedby={error ? `${id}-error` : undefined}
					className="bg-surface mt-0.5 h-4 w-4 shrink-0 cursor-pointer rounded border-input text-primary focus:ring-ring"
				/>
				<span>{children}</span>
			</label>
			{error ? (
				<p id={`${id}-error`} className="pl-6 text-xs text-destructive">
					{error}
				</p>
			) : null}
		</div>
	);
}

/** Wave / Orange Money cards with the merchant-supplied logos (radio semantics). */
export function MethodCards({
	name,
	legend,
	methods,
	value,
	onChange,
	error,
}: {
	name: string;
	legend: string;
	methods: readonly SettlementMethod[];
	value: string;
	onChange: (value: SettlementMethod) => void;
	error?: string;
}) {
	return (
		<fieldset className="space-y-1.5">
			<legend className="mb-1.5 text-sm font-medium text-foreground">{legend}</legend>
			<div className="grid grid-cols-2 gap-3">
				{methods.map((method) => {
					const src = paymentBrandSrc(BRAND[method]);
					const selected = value === method;
					return (
						<label
							key={method}
							className={cn(
								"bg-surface flex cursor-pointer flex-col items-center gap-2 rounded-lg border px-3 py-3 text-sm transition-colors focus-within:ring-2 focus-within:ring-ring",
								selected
									? "border-primary font-medium ring-1 ring-primary"
									: "border-input hover:border-hibiscus/40",
							)}
						>
							<input
								type="radio"
								name={name}
								value={method}
								checked={selected}
								onChange={() => onChange(method)}
								className="sr-only"
							/>
							{src ? <Image src={src} alt="" width={36} height={36} className="h-9 w-9 rounded-md" /> : null}
							<span className="text-foreground">{METHOD_LABELS[method]}</span>
						</label>
					);
				})}
			</div>
			{error ? <p className="text-xs text-destructive">{error}</p> : null}
		</fieldset>
	);
}

// ---------------------------------------------------------------------------

export function SettlementDialog({
	orderNumber,
	currency,
	outstanding,
	methods,
	willConfirm,
	trigger,
}: {
	orderNumber: string;
	currency: string;
	outstanding: number;
	methods: readonly SettlementMethod[];
	willConfirm: boolean;
	trigger?: ReactNode;
}) {
	const [method, setMethod] = useState<string>(methods.length === 1 ? methods[0]! : "");
	const [amount, setAmount] = useState(plainAmount(outstanding));
	const [reference, setReference] = useState("");
	const [verified, setVerified] = useState(false);
	const parsed = parseAmountInput(amount, currency);
	const after = parsed === null ? null : outstanding - parsed;
	const exceeds = parsed !== null && compareMoney(parsed, outstanding, currency) > 0;
	const completes = after !== null && !exceeds && compareMoney(after, 0, currency) === 0;
	const label = currencyLabel(currency);
	// Same rules as the server (which checks everything again): the button stays disabled
	// until the form is complete.
	const valid =
		Boolean(method) &&
		parsed !== null &&
		parsed > 0 &&
		!exceeds &&
		normalizeReference(reference) !== null &&
		verified;

	return (
		<FormDialog
			trigger={
				trigger ?? (
					<Button className="w-full">
						<Wallet className="mr-2 h-4 w-4" aria-hidden="true" />
						Enregistrer un règlement
					</Button>
				)
			}
			title="Enregistrer un règlement"
			description={`Commande n° ${orderNumber}`}
			submitLabel="Confirmer le règlement"
			submitIcon={<Check className="mr-1.5 h-4 w-4" aria-hidden="true" />}
			submitDisabled={methods.length === 0 || !valid}
			wide
			onOpen={() => {
				setMethod(methods.length === 1 ? methods[0]! : "");
				setAmount(plainAmount(outstanding));
				setReference("");
				setVerified(false);
			}}
			onSubmit={() => recordSettlementAction(orderNumber, { method, amount, currency, reference, verified })}
		>
			{({ errors }) => (
				<>
					<div className="rounded-lg bg-accent px-4 py-3">
						<p className="text-sm text-muted-foreground">Montant restant à régler</p>
						<p className="text-2xl font-semibold tabular-nums text-foreground">
							{formatMoney(outstanding, currency)}
						</p>
					</div>
					{methods.length === 0 ? (
						<p className="text-sm text-destructive">
							Aucun moyen de règlement n&apos;est activé. Activez Wave ou Orange Money dans Ma vitrine →
							Contact et règlement.
						</p>
					) : (
						<MethodCards
							name="settlement-method"
							legend="Moyen de règlement"
							methods={methods}
							value={method}
							onChange={setMethod}
							error={errors.method}
						/>
					)}
					<FormField
						id="settlement-amount"
						label={`Montant effectivement reçu (${label})`}
						error={errors.amount}
						required
					>
						<Input
							inputMode="decimal"
							autoComplete="off"
							value={amount}
							onChange={(event) => setAmount(event.target.value)}
						/>
					</FormField>
					<FormField
						id="settlement-reference"
						label="Référence de la transaction"
						hint="Permet de retrouver le transfert et de prévenir les doublons."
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
					<InfoNote>
						Studio enregistre uniquement un règlement que vous avez déjà reçu sur votre compte Wave ou Orange
						Money.
					</InfoNote>
					<div aria-live="polite" className="space-y-1 border-t border-border pt-3">
						<div className="flex items-baseline justify-between gap-3">
							<span className="text-sm font-medium text-foreground">Reste à régler après ce versement</span>
							<span
								className={cn("font-semibold tabular-nums", exceeds ? "text-destructive" : "text-foreground")}
							>
								{parsed === null || parsed <= 0
									? "—"
									: exceeds
										? "Montant trop élevé"
										: formatMoney(after ?? 0, currency)}
							</span>
						</div>
						{completes ? (
							<p className="text-xs text-muted-foreground">
								La commande sera entièrement réglée : la cliente recevra l&apos;e-mail « Paiement confirmé ».
							</p>
						) : null}
						{willConfirm ? (
							<p className="text-xs text-muted-foreground">
								La commande sera aussi confirmée (e-mail « Commande confirmée »).
							</p>
						) : null}
					</div>
					<Checkbox
						id="settlement-verified"
						checked={verified}
						onChange={setVerified}
						error={errors.verified}
					>
						Je confirme avoir vérifié la réception effective de l&apos;argent sur le compte{" "}
						{method ? METHOD_LABELS[method as SettlementMethod] : "Wave ou Orange Money"}.
					</Checkbox>
				</>
			)}
		</FormDialog>
	);
}

// ---------------------------------------------------------------------------

export function RefundDialog({
	orderNumber,
	currency,
	received,
	refunded,
	refundable,
	reasons,
	cancelled,
}: {
	orderNumber: string;
	currency: string;
	received: number;
	refunded: number;
	refundable: number;
	reasons: { required: boolean; options: { id: string; title: string }[] };
	cancelled: boolean;
}) {
	const [method, setMethod] = useState("");
	const [amount, setAmount] = useState(plainAmount(refundable));
	const [reference, setReference] = useState("");
	const [reasonReferenceId, setReasonReferenceId] = useState("");
	const [reason, setReason] = useState("");
	const [confirmed, setConfirmed] = useState(false);
	const label = currencyLabel(currency);
	const parsed = parseAmountInput(amount, currency);
	const tooMuch = parsed !== null && compareMoney(parsed, refundable, currency) > 0;
	const after = parsed === null || tooMuch ? null : refundable - parsed;
	const valid =
		Boolean(method) &&
		parsed !== null &&
		parsed > 0 &&
		!tooMuch &&
		normalizeReference(reference) !== null &&
		(reasons.required ? Boolean(reasonReferenceId) : reason.trim().length >= 3) &&
		confirmed;

	return (
		<FormDialog
			trigger={
				<Button variant="outline-solid" className="w-full">
					<RotateCcw className="mr-2 h-4 w-4" aria-hidden="true" />
					Enregistrer un remboursement
				</Button>
			}
			title="Enregistrer un remboursement"
			description={`Commande n° ${orderNumber}`}
			submitLabel="Enregistrer le remboursement"
			submitIcon={<RotateCcw className="mr-1.5 h-4 w-4" aria-hidden="true" />}
			submitDisabled={!valid}
			wide
			onOpen={() => {
				setMethod("");
				setAmount(plainAmount(refundable));
				setReference("");
				setReasonReferenceId("");
				setReason("");
				setConfirmed(false);
			}}
			onSubmit={() =>
				recordRefundAction(orderNumber, {
					method,
					amount,
					currency,
					reference,
					reason,
					reasonReferenceId,
					confirmed,
				})
			}
		>
			{({ errors }) => (
				<>
					<dl className="grid grid-cols-3 divide-x divide-border rounded-lg border border-border bg-card text-sm">
						{[
							["Montant encaissé", received],
							["Déjà remboursé", refunded],
							["Montant remboursable", refundable],
						].map(([title, value]) => (
							<div key={title as string} className="px-3 py-2.5">
								<dt className="text-xs text-muted-foreground">{title}</dt>
								<dd className="mt-0.5 font-semibold tabular-nums text-foreground">
									{formatMoney(value as number, currency)}
								</dd>
							</div>
						))}
					</dl>
					{cancelled ? (
						<p className="text-sm text-foreground">
							Commande annulée : l&apos;annulation n&apos;a rien remboursé. Rendez d&apos;abord l&apos;argent
							à la cliente, puis enregistrez le remboursement ici.
						</p>
					) : null}
					<FormField
						id="refund-amount"
						label={`Montant à rembourser (${label})`}
						error={errors.amount}
						required
					>
						<Input
							inputMode="decimal"
							autoComplete="off"
							value={amount}
							onChange={(event) => setAmount(event.target.value)}
						/>
					</FormField>
					<MethodCards
						name="refund-method"
						legend="Moyen de remboursement"
						methods={["wave", "orange_money"]}
						value={method}
						onChange={setMethod}
						error={errors.method}
					/>
					{reasons.required ? (
						<FormField
							id="refund-reason-reference"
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
						id="refund-reason"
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
						id="refund-reference"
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
					<div
						aria-live="polite"
						className="flex items-baseline justify-between gap-3 border-t border-border pt-3"
					>
						<span className="text-sm font-medium text-foreground">
							{cancelled
								? "Reste à rembourser après ce remboursement"
								: "Encore remboursable après ce remboursement"}
						</span>
						<span
							className={cn("font-semibold tabular-nums", tooMuch ? "text-destructive" : "text-foreground")}
						>
							{parsed === null || parsed <= 0
								? "—"
								: tooMuch
									? "Montant trop élevé"
									: formatMoney(after ?? 0, currency)}
						</span>
					</div>
					<InfoNote>
						Studio enregistre un remboursement que vous avez déjà effectué via Wave ou Orange Money. Aucun
						transfert d&apos;argent n&apos;est réalisé par Studio, et aucun article n&apos;est remis en stock.
					</InfoNote>
					<Checkbox
						id="refund-confirmed"
						checked={confirmed}
						onChange={setConfirmed}
						error={errors.confirmed}
					>
						Je confirme avoir effectivement remboursé la cliente.
					</Checkbox>
				</>
			)}
		</FormDialog>
	);
}

// ---------------------------------------------------------------------------

export type FulfilLineView = { id: string; name: string; variant: string | null; remaining: number };

export function FulfilDialog({
	orderNumber,
	lines,
	pickup = false,
}: {
	orderNumber: string;
	lines: FulfilLineView[];
	/** Pickup order (Saleor click & collect): the items are handed over, not shipped. */
	pickup?: boolean;
}) {
	const initial = () => Object.fromEntries(lines.map((line) => [line.id, String(line.remaining)]));
	const [quantities, setQuantities] = useState<Record<string, string>>(initial);
	const [tracking, setTracking] = useState("");
	const [notify, setNotify] = useState(true);
	const [requestId, setRequestId] = useState(newRequestId);
	const total = Object.values(quantities).reduce((sum, value) => sum + (Number.parseInt(value, 10) || 0), 0);

	return (
		<FormDialog
			trigger={
				<Button className="w-full">
					<PackageCheck className="mr-2 h-4 w-4" aria-hidden="true" />
					Préparer la commande
				</Button>
			}
			title={pickup ? "Remettre la commande" : "Préparer et expédier"}
			description={
				pickup
					? `Commande n° ${orderNumber} · indiquez les quantités remises à la cliente au point de retrait ; le reste restera à remettre.`
					: `Commande n° ${orderNumber} · indiquez les quantités qui partent maintenant ; le reste restera à expédier.`
			}
			submitLabel={
				pickup
					? total > 0
						? `Remettre ${total} article${total > 1 ? "s" : ""}`
						: "Remettre"
					: total > 0
						? `Expédier ${total} article${total > 1 ? "s" : ""}`
						: "Expédier"
			}
			submitDisabled={total === 0}
			wide
			onOpen={() => {
				setQuantities(initial());
				setTracking("");
				setNotify(true);
				setRequestId(newRequestId());
			}}
			onSubmit={() =>
				fulfilOrderAction(orderNumber, {
					lines: Object.fromEntries(
						Object.entries(quantities).map(([id, value]) => [id, Number(value || 0)]),
					),
					trackingNumber: tracking,
					notifyCustomer: notify,
					requestId,
				})
			}
		>
			{({ errors }) => (
				<>
					<ul className="divide-y divide-border rounded-md border border-border">
						{lines.map((line) => (
							<li key={line.id} className="flex items-center justify-between gap-3 px-3 py-2.5">
								<span className="min-w-0 text-sm">
									<span className="block truncate font-medium text-foreground">{line.name}</span>
									<span className="block text-xs text-muted-foreground">
										{[line.variant, `reste ${line.remaining}`].filter(Boolean).join(" · ")}
									</span>
								</span>
								<label className="flex shrink-0 items-center gap-2 text-sm">
									<span className="sr-only">
										Quantité {pickup ? "remise" : "à expédier"} pour {line.name}
									</span>
									<Input
										type="number"
										inputMode="numeric"
										min={0}
										max={line.remaining}
										step={1}
										value={quantities[line.id] ?? "0"}
										onChange={(event) =>
											setQuantities((current) => ({ ...current, [line.id]: event.target.value }))
										}
										className="h-9 w-20 text-right"
									/>
									<span className="text-muted-foreground">/ {line.remaining}</span>
								</label>
							</li>
						))}
					</ul>
					{pickup ? null : (
						<FormField
							id="fulfil-tracking"
							label="Numéro de suivi"
							hint="Facultatif."
							error={errors.trackingNumber}
						>
							<Input
								autoComplete="off"
								value={tracking}
								maxLength={100}
								onChange={(event) => setTracking(event.target.value)}
							/>
						</FormField>
					)}
					<Checkbox id="fulfil-notify" checked={notify} onChange={setNotify}>
						{pickup
							? "Envoyer un e-mail de remerciement à la cliente (« Commande retirée »)."
							: "Prévenir la cliente par e-mail (« Votre commande est en route »)."}
					</Checkbox>
				</>
			)}
		</FormDialog>
	);
}

// ---------------------------------------------------------------------------

function useActionFeedback() {
	const router = useRouter();
	const toast = useToast();
	return async (run: () => Promise<{ ok: boolean; message: string }>) => {
		try {
			const result = await run();
			toast(result.message, result.ok ? "success" : "error");
			if (result.ok) router.refresh();
		} catch {
			toast("La connexion a été interrompue. Rechargez la commande pour vérifier.", "error");
		}
	};
}

export function ConfirmOrderButton({
	orderNumber,
	primary = false,
}: {
	orderNumber: string;
	primary?: boolean;
}) {
	const feedback = useActionFeedback();
	return (
		<ConfirmDialog
			trigger={
				<Button variant={primary ? "default" : "outline-solid"} className="w-full">
					<CheckCircle2 className="mr-2 h-4 w-4" aria-hidden="true" />
					Confirmer la commande
				</Button>
			}
			title={`Confirmer la commande n° ${orderNumber} ?`}
			description="La cliente reçoit l'e-mail « Commande confirmée ». Le règlement n'est pas modifié."
			confirmLabel="Confirmer la commande"
			onConfirm={() => feedback(() => confirmOrderAction(orderNumber))}
		/>
	);
}

export function AcceptDeliveryButton({
	orderNumber,
	area,
	kind = "zone",
}: {
	orderNumber: string;
	area: string;
	kind?: "zone" | "free";
}) {
	const feedback = useActionFeedback();
	const label = kind === "free" ? "Accepter la livraison offerte" : "Accepter la zone";
	return (
		<ConfirmDialog
			trigger={
				<Button size="sm" variant="outline-solid">
					<Check className="mr-1.5 h-4 w-4" aria-hidden="true" />
					{label}
				</Button>
			}
			title={
				kind === "free"
					? `Accepter la livraison offerte de la commande n° ${orderNumber} ?`
					: `Accepter la zone de livraison de la commande n° ${orderNumber} ?`
			}
			description={
				kind === "free"
					? `La commande reste livrée gratuitement avec « ${area} » : MURIDEEN prend la livraison à sa charge. Studio ne modifie aucun montant. Votre décision est enregistrée.`
					: `La commande reste avec « ${area} » et ses frais actuels : Studio ne modifie aucun montant. Ne l'acceptez qu'après avoir vérifié l'adresse avec la cliente (et réglé avec elle une éventuelle différence). Votre décision est enregistrée.`
			}
			confirmLabel={label}
			onConfirm={() => feedback(() => acceptDeliveryAreaAction(orderNumber))}
		/>
	);
}

export function CancelOrderButton({
	orderNumber,
	held,
	gapPaid = 0,
	currency,
}: {
	orderNumber: string;
	held: number;
	/** « Écart carte cadeau » paid by the customer, held by Studio: to be refunded separately too. */
	gapPaid?: number;
	currency: string;
}) {
	const feedback = useActionFeedback();
	return (
		<ConfirmDialog
			trigger={
				<Button size="sm" variant="ghost" className="text-destructive hover:text-destructive">
					<Ban className="mr-1.5 h-4 w-4" aria-hidden="true" />
					Annuler la commande
				</Button>
			}
			title={`Annuler la commande n° ${orderNumber} ?`}
			description={
				<>
					Le stock réservé est libéré et la cliente reçoit l&apos;e-mail « Commande annulée ».
					L&apos;annulation ne rembourse rien
					{held > 0
						? ` : ${formatMoney(held, currency)} déjà reçu restera à rembourser. Remboursez la cliente, puis enregistrez le remboursement.`
						: "."}
					{gapPaid > 0
						? ` L'écart carte cadeau de ${formatMoney(gapPaid, currency)} réglé à part par la cliente sera aussi à rembourser, séparément.`
						: ""}
				</>
			}
			confirmLabel="Annuler la commande"
			cancelLabel="Garder la commande"
			destructive
			onConfirm={() => feedback(() => cancelOrderAction(orderNumber))}
		/>
	);
}
