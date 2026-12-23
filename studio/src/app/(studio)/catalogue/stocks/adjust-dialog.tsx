"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { SlidersHorizontal } from "lucide-react";
import { cn } from "@/lib/utils";
import {
	ADJUSTMENT_TYPES,
	planAdjustment,
	type AdjustmentType,
	type CurrentStock,
} from "@studio/lib/inventory/rules";
import { Button } from "@studio/ui/button";
import { FormDialog } from "@studio/ui/form-dialog";
import { FormField } from "@studio/ui/form-field";
import { Input } from "@studio/ui/input";
import { SelectField } from "@studio/ui/select-field";
import { acknowledgePendingAction, adjustStockAction } from "./actions";

const newOperationId = () =>
	typeof crypto !== "undefined" && "randomUUID" in crypto
		? crypto.randomUUID()
		: `${Date.now()}-${Math.random().toString(36).slice(2)}-op`;

export type AdjustTarget = {
	variantId: string;
	productName: string;
	label: string;
	tracked: boolean;
	lines: {
		warehouseId: string;
		warehouseName: string;
		quantity: number;
		allocated: number;
		reserved: number;
	}[];
	/** An earlier adjustment with an unknown outcome: the dialog opens on the check first. */
	pending?: Reconcile | null;
};

type Reconcile = { pendingId: string; description: string; canConfirmAt: string };

const QUANTITY_LABEL: Record<AdjustmentType, string> = {
	reappro: "Quantité ajoutée",
	sortie: "Quantité retirée",
	correction: "Quantité réellement comptée",
};

/**
 * « Ajuster le stock » for one variant. The preview uses the server's own rules; the server
 * re-reads Saleor before writing and answers with the new values when the stock changed
 * meanwhile (confirm again), or when the answer was lost (same operation: no double count).
 */
export function AdjustDialog({
	target,
	warehouses,
	compact = false,
}: {
	target: AdjustTarget;
	warehouses: { id: string; name: string }[];
	compact?: boolean;
}) {
	const [type, setType] = useState<AdjustmentType>("reappro");
	const [quantity, setQuantity] = useState("");
	const [reason, setReason] = useState("");
	const [note, setNote] = useState("");
	const [warehouseId, setWarehouseId] = useState(warehouses.length === 1 ? warehouses[0]!.id : "");
	const [override, setOverride] = useState<Record<string, CurrentStock>>({});
	const [conflict, setConflict] = useState(false);
	const [reconcile, setReconcile] = useState<Reconcile | null>(target.pending ?? null);
	const [checked, setChecked] = useState(false);
	const [checking, setChecking] = useState(false);
	const [checkMessage, setCheckMessage] = useState<{ ok: boolean; text: string } | null>(null);
	const operationId = useRef(newOperationId());

	const line = target.lines.find((entry) => entry.warehouseId === warehouseId);
	const current: CurrentStock = override[warehouseId] ?? {
		quantity: line?.quantity ?? 0,
		allocated: line?.allocated ?? 0,
		reserved: line?.reserved ?? 0,
	};
	const plan = quantity.trim()
		? planAdjustment({ type, quantity, reason: reason || "autre", note: note || "x" }, current)
		: null;
	const ready =
		Boolean(warehouseId) &&
		plan?.ok === true &&
		Boolean(reason) &&
		(reason !== "autre" || note.trim().length > 0);
	const held = current.allocated + current.reserved;

	function applyCurrent(fresh: {
		warehouseId: string;
		quantity: number;
		allocated: number;
		reserved: number;
	}) {
		setOverride((previous) => ({
			...previous,
			[fresh.warehouseId]: { quantity: fresh.quantity, allocated: fresh.allocated, reserved: fresh.reserved },
		}));
	}

	async function confirmCheck() {
		if (!reconcile || checking) return;
		setChecking(true);
		try {
			const result = await acknowledgePendingAction({
				variantId: target.variantId,
				pendingId: reconcile.pendingId,
			});
			if (result.current) applyCurrent(result.current);
			setCheckMessage({ ok: result.ok, text: result.message });
			if (result.ok) {
				setReconcile(null);
				setChecked(false);
				operationId.current = newOperationId();
			} else if (result.reconcile) {
				setReconcile({
					pendingId: result.reconcile.pending.id,
					description: result.reconcile.description,
					canConfirmAt: result.reconcile.canConfirmAt,
				});
			}
		} catch {
			setCheckMessage({ ok: false, text: "La connexion a été interrompue. Réessayez." });
		} finally {
			setChecking(false);
		}
	}

	function reset() {
		setType("reappro");
		setQuantity("");
		setReason("");
		setNote("");
		setOverride({});
		setConflict(false);
		setReconcile(target.pending ?? null);
		setChecked(false);
		setCheckMessage(null);
		operationId.current = newOperationId();
	}

	return (
		<FormDialog
			trigger={
				<Button
					type="button"
					size="sm"
					variant="outline-solid"
					aria-label={`Ajuster le stock de « ${target.productName} — ${target.label} »`}
				>
					<SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
					{compact ? null : "Ajuster"}
				</Button>
			}
			title="Ajuster le stock"
			description={`${target.productName} — ${target.label}`}
			wide
			submitLabel={
				plan?.ok ? `Confirmer : ${plan.plan.before} → ${plan.plan.after}` : "Confirmer l'ajustement"
			}
			submitDisabled={!ready || Boolean(reconcile)}
			onOpen={reset}
			onSubmit={async () => {
				const result = await adjustStockAction({
					variantId: target.variantId,
					warehouseId,
					type,
					quantity,
					reason,
					note,
					expected: current,
					operationId: operationId.current,
				});
				if (result.ok) {
					operationId.current = newOperationId();
					return { ok: true, message: result.message };
				}
				if (result.current) {
					const fresh = result.current;
					setOverride((previous) => ({
						...previous,
						[fresh.warehouseId]: {
							quantity: fresh.quantity,
							allocated: fresh.allocated,
							reserved: fresh.reserved,
						},
					}));
				}
				setConflict(Boolean(result.conflict));
				if (result.reconcile)
					setReconcile({
						pendingId: result.reconcile.pending.id,
						description: result.reconcile.description,
						canConfirmAt: result.reconcile.canConfirmAt,
					});
				return {
					ok: false,
					message: result.message,
					fieldErrors: result.field ? { [result.field]: result.message } : undefined,
				};
			}}
		>
			{({ errors }) => (
				<>
					{reconcile ? (
						<div
							role="alert"
							className="space-y-3 rounded-md border border-warning/40 bg-warning/5 p-3 text-sm text-foreground"
						>
							<p className="font-medium">Stock à vérifier</p>
							<p>
								Un ajustement de {reconcile.description} n&apos;a pas été confirmé par Saleor : il a peut-être
								été appliqué, ou non. Pour éviter un double comptage, rien ne peut être ajusté avant votre
								vérification.
							</p>
							<p>
								Comptez les articles et comparez au stock physique actuel affiché dans l&apos;aperçu
								ci-dessous (<span className="font-semibold tabular-nums">{current.quantity}</span>). Ensuite :
								confirmez la vérification, puis corrigez si besoin avec « Correction d&apos;inventaire ».
							</p>
							<label className="flex items-start gap-2">
								<input
									type="checkbox"
									checked={checked}
									onChange={(event) => setChecked(event.target.checked)}
									className="mt-0.5 h-4 w-4 accent-primary"
								/>
								J&apos;ai vérifié le stock réel de cette déclinaison.
							</label>
							<Button
								type="button"
								size="sm"
								variant="outline-solid"
								disabled={!checked || checking}
								onClick={confirmCheck}
							>
								{checking ? "Vérification…" : "Confirmer la vérification"}
							</Button>
						</div>
					) : null}
					{checkMessage ? (
						<p role="status" className={`text-sm ${checkMessage.ok ? "text-success" : "text-destructive"}`}>
							{checkMessage.text}
						</p>
					) : null}
					{!target.tracked ? (
						<p className="rounded-md border border-border bg-accent/30 p-3 text-sm text-muted-foreground">
							Le stock de cette déclinaison n&apos;est pas suivi : Saleor ne limite pas ses ventes. Vous
							pouvez tout de même enregistrer la quantité.
						</p>
					) : null}
					<fieldset>
						<legend className="mb-2 text-sm font-medium text-foreground">Type d&apos;opération</legend>
						<div className="grid gap-2 sm:grid-cols-3" role="radiogroup">
							{(Object.keys(QUANTITY_LABEL) as AdjustmentType[]).map((option) => (
								<label
									key={option}
									className={cn(
										"flex cursor-pointer items-center justify-center rounded-md border px-3 py-2 text-center text-sm focus-within:ring-2 focus-within:ring-ring",
										type === option
											? "border-primary bg-primary/5 font-medium text-foreground"
											: "border-input text-muted-foreground",
									)}
								>
									<input
										type="radio"
										name="adjust-type"
										value={option}
										checked={type === option}
										onChange={() => {
											setType(option);
											setReason("");
										}}
										className="sr-only"
									/>
									{ADJUSTMENT_TYPES[option].label}
								</label>
							))}
						</div>
					</fieldset>
					{warehouses.length > 1 ? (
						<FormField id="adjust-warehouse" label="Entrepôt" required error={errors.warehouse}>
							<SelectField
								label="Entrepôt"
								value={warehouseId}
								onValueChange={setWarehouseId}
								placeholder="Choisir l'entrepôt"
								options={warehouses.map((warehouse) => ({ value: warehouse.id, label: warehouse.name }))}
							/>
						</FormField>
					) : null}
					<div className="grid gap-4 sm:grid-cols-2">
						<FormField id="adjust-quantity" label={QUANTITY_LABEL[type]} required error={errors.quantity}>
							<Input
								inputMode="numeric"
								value={quantity}
								onChange={(event) => setQuantity(event.target.value)}
								className="h-10 tabular-nums"
								autoComplete="off"
							/>
						</FormField>
						<FormField id="adjust-reason" label="Motif" required error={errors.reason}>
							<SelectField
								label="Motif"
								value={reason}
								onValueChange={setReason}
								placeholder="Choisir le motif"
								options={Object.entries(ADJUSTMENT_TYPES[type].reasons).map(([value, label]) => ({
									value,
									label,
								}))}
							/>
						</FormField>
					</div>
					{reason === "autre" ? (
						<FormField
							id="adjust-note"
							label="Précision"
							required
							hint="Quelques mots : ils figureront dans l'historique."
							error={errors.note}
						>
							<Input
								value={note}
								maxLength={200}
								onChange={(event) => setNote(event.target.value)}
								className="h-10"
							/>
						</FormField>
					) : null}

					<div className="rounded-md border border-border bg-accent/30 p-3 text-sm" aria-live="polite">
						<p className="font-medium text-foreground">Aperçu</p>
						<dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 tabular-nums">
							<dt className="text-muted-foreground">Stock physique actuel</dt>
							<dd className="text-right text-foreground">{current.quantity}</dd>
							<dt className="text-muted-foreground">Stock physique après</dt>
							<dd className="text-right font-medium text-foreground">{plan?.ok ? plan.plan.after : "—"}</dd>
							<dt className="text-muted-foreground">Différence</dt>
							<dd className="text-right text-foreground">
								{plan?.ok ? `${plan.plan.difference > 0 ? "+" : "−"}${Math.abs(plan.plan.difference)}` : "—"}
							</dd>
							<dt className="text-muted-foreground">
								Réservés (commandes{current.reserved > 0 ? ", paniers" : ""})
							</dt>
							<dd className="text-right text-foreground">{held}</dd>
							<dt className="text-muted-foreground">Disponibles après</dt>
							<dd className="text-right font-medium text-foreground">
								{plan?.ok ? plan.plan.availableAfter : "—"}
							</dd>
						</dl>
						{plan && !plan.ok ? (
							<p className="mt-2 text-xs text-destructive" role="alert">
								{plan.message}
							</p>
						) : null}
						{(plan && !plan.ok && plan.conflict) || conflict ? (
							<p className="mt-1 text-xs text-muted-foreground">
								Les unités réservées ne se modifient pas ici : préparez, expédiez ou annulez les commandes
								concernées depuis{" "}
								<Link href="/commandes" className="font-medium text-hibiscus underline">
									Commandes
								</Link>
								.
							</p>
						) : null}
					</div>
				</>
			)}
		</FormDialog>
	);
}
