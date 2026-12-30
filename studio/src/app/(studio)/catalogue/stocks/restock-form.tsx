"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertCircle, CheckCircle2, PackagePlus } from "lucide-react";
import {
	ADJUSTMENT_TYPES,
	MAX_QUANTITY,
	STOCK_STATUSES,
	isUnsellableStatus,
	type StockStatus,
} from "@studio/lib/inventory/rules";
import { plural } from "@studio/lib/format";
import { Button } from "@studio/ui/button";
import { CardSection } from "@studio/ui/card";
import { ConfirmDialog } from "@studio/ui/confirm-dialog";
import { FormField } from "@studio/ui/form-field";
import { Input } from "@studio/ui/input";
import { SelectField } from "@studio/ui/select-field";
import { StatusBadge } from "@studio/ui/status-badge";
import { useToast } from "@studio/ui/toast";
import { bulkRestockAction } from "./actions";

const newOperationId = () =>
	typeof crypto !== "undefined" && "randomUUID" in crypto
		? crypto.randomUUID()
		: `${Date.now()}-${Math.random().toString(36).slice(2)}-op`;

export type RestockVariant = {
	variantId: string;
	label: string;
	sku: string | null;
	physical: number;
	held: number;
	available: number;
	status: StockStatus;
};

type LineState = { status: "ok" | "deja" | "echec" | "a-verifier"; message?: string; after?: number };

/**
 * Received quantities per variant, added to the existing stock (never replacing it). After a
 * partial failure the same operation is kept: a retry sends only the failed variants, and the
 * server skips any variant already replenished by this operation.
 */
export function RestockForm({
	productId,
	productName,
	variants,
	warehouses,
}: {
	productId: string;
	productName: string;
	variants: RestockVariant[];
	warehouses: { id: string; name: string }[];
}) {
	const router = useRouter();
	const toast = useToast();
	const [quantities, setQuantities] = useState<Record<string, string>>({});
	const [reason, setReason] = useState("livraison");
	const [note, setNote] = useState("");
	const [warehouseId, setWarehouseId] = useState(warehouses.length === 1 ? warehouses[0]!.id : "");
	const [results, setResults] = useState<Record<string, LineState>>({});
	const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
	const operationId = useRef(newOperationId());
	const inFlight = useRef(false);

	const parsed = variants.map((variant) => {
		const raw = (quantities[variant.variantId] ?? "").trim();
		const value = raw === "" ? 0 : /^\d+$/.test(raw) ? Number(raw) : Number.NaN;
		const status = results[variant.variantId]?.status;
		// Done, or outcome unknown: never sent again from this form.
		return { variant, raw, value, done: status === "ok" || status === "deja" || status === "a-verifier" };
	});
	const invalid = parsed.filter((row) => !row.done && (Number.isNaN(row.value) || row.value > MAX_QUANTITY));
	const toSend = parsed.filter((row) => !row.done && row.value > 0 && !Number.isNaN(row.value));
	const total = toSend.reduce((sum, row) => sum + row.value, 0);
	const ready =
		invalid.length === 0 &&
		toSend.length > 0 &&
		Boolean(warehouseId) &&
		(reason !== "autre" || note.trim().length > 0);
	const retrying = Object.values(results).some((line) => line.status === "echec");

	async function submit() {
		if (inFlight.current) return;
		inFlight.current = true;
		try {
			const result = await bulkRestockAction({
				productId,
				warehouseId,
				reason,
				note,
				operationId: operationId.current,
				rows: toSend.map((row) => ({ variantId: row.variant.variantId, quantity: row.value })),
			});
			const lines = Object.fromEntries((result.lines ?? []).map((line) => [line.variantId, line]));
			// Partial: successful rows are locked (never sent again); a full success resets.
			setResults((previous) => (result.ok ? {} : { ...previous, ...lines }));
			setMessage({ ok: result.ok, text: result.message });
			toast(result.message, result.ok ? "success" : "error");
			if (result.ok) {
				// Fully done: a new replenishment starts from a clean form and a new operation.
				operationId.current = newOperationId();
				setQuantities({});
				setNote("");
			}
			router.refresh();
		} catch {
			setMessage({
				ok: false,
				text: "La connexion a été interrompue. Rechargez la page pour vérifier les stocks : réessayer ici ne compte jamais deux fois une déclinaison déjà enregistrée.",
			});
		} finally {
			inFlight.current = false;
		}
	}

	return (
		<div className="space-y-6">
			<CardSection
				icon={PackagePlus}
				title="Quantités reçues"
				description="Laissez 0 pour les déclinaisons non concernées. Les quantités s'ajoutent au stock existant."
			>
				<ul className="divide-y divide-border rounded-md border border-border">
					{parsed.map(({ variant, raw, done }) => {
						const result = results[variant.variantId];
						return (
							<li
								key={variant.variantId}
								className="grid gap-3 px-3 py-3 sm:grid-cols-[1fr_auto_8rem] sm:items-center"
							>
								<span className="min-w-0">
									<span className="block text-sm font-medium text-foreground [overflow-wrap:anywhere]">
										{variant.label}
									</span>
									<span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
										{variant.sku ? <span>{variant.sku}</span> : null}
										<span className="tabular-nums">
											{variant.physical} en stock · {variant.held} réservé{variant.held > 1 ? "s" : ""} ·{" "}
											{variant.available} disponible
											{variant.available > 1 ? "s" : ""}
										</span>
										{variant.status === "faible" ||
										variant.status === "rupture" ||
										isUnsellableStatus(variant.status) ? (
											<StatusBadge tone={STOCK_STATUSES[variant.status].tone}>
												{STOCK_STATUSES[variant.status].label}
											</StatusBadge>
										) : null}
									</span>
								</span>
								<span className="text-xs sm:text-right">
									{result?.status === "ok" ? (
										<span className="inline-flex items-center gap-1 text-success">
											<CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
											Enregistré{result.after !== undefined ? ` (${result.after})` : ""}
										</span>
									) : result?.status === "deja" ? (
										<span className="text-muted-foreground">Déjà enregistré</span>
									) : result?.status === "a-verifier" ? (
										<span className="inline-flex items-center gap-1 text-warning">
											<AlertCircle className="h-3.5 w-3.5" aria-hidden="true" />À vérifier — ne pas renvoyer
										</span>
									) : result?.status === "echec" ? (
										<span className="inline-flex items-center gap-1 text-destructive">
											<AlertCircle className="h-3.5 w-3.5" aria-hidden="true" />
											{result.message ?? "Échec"}
										</span>
									) : null}
								</span>
								<label className="block">
									<span className="sr-only">Quantité reçue pour {variant.label}</span>
									<Input
										inputMode="numeric"
										value={done ? "" : raw}
										placeholder="0"
										disabled={done}
										onChange={(event) =>
											setQuantities((previous) => ({ ...previous, [variant.variantId]: event.target.value }))
										}
										aria-invalid={!done && raw !== "" && !/^\d+$/.test(raw) ? true : undefined}
										className="h-10 text-right tabular-nums"
									/>
								</label>
							</li>
						);
					})}
				</ul>
				{invalid.length > 0 ? (
					<p className="mt-2 text-xs text-destructive" role="alert">
						Les quantités sont des nombres entiers positifs ({MAX_QUANTITY.toLocaleString("fr-FR")} au
						maximum).
					</p>
				) : null}
			</CardSection>

			<CardSection title="Motif">
				<div className="grid gap-4 md:grid-cols-2">
					{warehouses.length > 1 ? (
						<FormField id="restock-warehouse" label="Entrepôt de réception" required>
							<SelectField
								label="Entrepôt de réception"
								value={warehouseId}
								onValueChange={setWarehouseId}
								placeholder="Choisir l'entrepôt"
								options={warehouses.map((warehouse) => ({ value: warehouse.id, label: warehouse.name }))}
							/>
						</FormField>
					) : null}
					<FormField id="restock-reason" label="Motif" required>
						<SelectField
							label="Motif"
							value={reason}
							onValueChange={setReason}
							options={Object.entries(ADJUSTMENT_TYPES.reappro.reasons).map(([value, label]) => ({
								value,
								label,
							}))}
						/>
					</FormField>
					{reason === "autre" ? (
						<FormField id="restock-note" label="Précision" required>
							<Input
								value={note}
								maxLength={200}
								onChange={(event) => setNote(event.target.value)}
								className="h-10"
							/>
						</FormField>
					) : null}
				</div>
			</CardSection>

			<div className="bg-surface sticky bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-10 rounded-lg border border-border px-4 py-3 shadow-sm sm:px-5 lg:bottom-3">
				{message ? (
					<p
						role={message.ok ? "status" : "alert"}
						className={`mb-3 flex items-start gap-2 rounded-md border p-3 text-sm ${message.ok ? "border-success/30 bg-success/5 text-success" : "border-destructive/30 bg-destructive/5 text-destructive"}`}
					>
						{message.ok ? (
							<CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
						) : (
							<AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
						)}
						{message.text}
					</p>
				) : null}
				<div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-end">
					<p className="text-sm text-foreground sm:mr-auto" aria-live="polite">
						Total reçu :{" "}
						<span className="font-semibold tabular-nums">{plural(total, "unité", "unités")}</span>
						{toSend.length > 0 ? ` sur ${plural(toSend.length, "déclinaison", "déclinaisons")}` : ""}
					</p>
					<Link
						href="/catalogue/stocks"
						className="inline-flex h-10 items-center justify-center rounded-md border border-input px-4 text-sm font-medium text-foreground hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
					>
						Retour aux stocks
					</Link>
					<ConfirmDialog
						trigger={
							<Button type="button" disabled={!ready}>
								{retrying ? "Réessayer les déclinaisons en échec" : "Vérifier le réapprovisionnement"}
							</Button>
						}
						title="Confirmer le réapprovisionnement"
						description={
							<span className="block space-y-2">
								<span className="block">
									{productName} — {ADJUSTMENT_TYPES.reappro.reasons[reason]}
									{note ? ` (${note})` : ""} :
								</span>
								<span className="block space-y-0.5 tabular-nums">
									{toSend.map((row) => (
										<span key={row.variant.variantId} className="block">
											• {row.variant.label} : +{row.value} ({row.variant.physical} →{" "}
											{row.variant.physical + row.value})
										</span>
									))}
								</span>
								<span className="block font-medium text-foreground">
									Total : +{plural(total, "unité", "unités")}. Les quantités s&apos;ajoutent au stock
									existant.
								</span>
							</span>
						}
						confirmLabel={`Ajouter ${plural(total, "unité", "unités")}`}
						onConfirm={submit}
					/>
				</div>
			</div>
		</div>
	);
}
