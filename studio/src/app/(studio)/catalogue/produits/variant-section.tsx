"use client";

import type { ReactNode } from "react";
import { Check, Trash2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { currencyLabel } from "@studio/lib/format";
import { combinationKey, suggestSku, type OptionValue } from "@studio/lib/products/rules";
import type { ProductTypeDef, VariantDetail } from "@studio/lib/services/products";
import { isUnsellableStatus, STOCK_STATUSES } from "@studio/lib/inventory/rules";
import { Button } from "@studio/ui/button";
import { StatusBadge } from "@studio/ui/status-badge";
import { ConfirmDialog } from "@studio/ui/confirm-dialog";
import { FormField } from "@studio/ui/form-field";
import { Input } from "@studio/ui/input";
import type { RowDraft } from "./editor-types";

const cellInput = "h-9 w-full min-w-0 tabular-nums";

export function valueNames(type: ProductTypeDef, values: readonly OptionValue[]): string[] {
	return values.map(
		(value) =>
			type.options
				.find((option) => option.id === value.attributeId)
				?.values.find((entry) => entry.id === value.valueId)?.name ?? "?",
	);
}

/**
 * Sizes, colours and the variants they produce. Existing variants are listed first and
 * keep their reference and stock (read-only here; prices stay editable). New combinations
 * follow the shared price and initial stock unless the merchant types their own.
 */
export function VariantSection({
	type,
	productName,
	existing,
	selected,
	onToggleValue,
	newRows,
	offeredByDefault,
	drafts,
	onDraft,
	basePrice,
	onBasePrice,
	baseStock,
	onBaseStock,
	onApplyToAll,
	existingPrices,
	onExistingPrice,
	errors,
	currency,
	warehouseName,
	warehouseChoice,
	canDelete,
	onDeleteVariant,
}: {
	type: ProductTypeDef;
	productName: string;
	existing: readonly VariantDetail[];
	selected: Record<string, string[]>;
	onToggleValue: (attributeId: string, valueId: string) => void;
	newRows: readonly OptionValue[][];
	/** False: proposed unticked (editing, combination of values already in use). */
	offeredByDefault: (row: OptionValue[]) => boolean;
	drafts: Record<string, RowDraft>;
	onDraft: (key: string, change: Partial<RowDraft>) => void;
	basePrice: string;
	onBasePrice: (value: string) => void;
	baseStock: string;
	onBaseStock: (value: string) => void;
	onApplyToAll: () => void;
	existingPrices: Record<string, string>;
	onExistingPrice: (id: string, value: string) => void;
	errors: Record<string, string>;
	currency: string;
	warehouseName: string | null;
	/** Several warehouses: the editor's warehouse selector, shown with the initial stock. */
	warehouseChoice?: ReactNode;
	canDelete: boolean;
	onDeleteVariant?: (id: string) => Promise<void>;
}) {
	const unit = currencyLabel(currency);
	const locked = new Set(
		existing.flatMap((variant) => variant.values.map((value) => `${value.attributeId}=${value.valueId}`)),
	);
	// Existing variants in the options' own order (S before M, then colours), like new ones.
	const rank = (variant: VariantDetail) =>
		type.options.map((option) => {
			const valueId = variant.values.find((value) => value.attributeId === option.id)?.valueId;
			const index = option.values.findIndex((value) => value.id === valueId);
			return index === -1 ? option.values.length : index;
		});
	const ordered = [...existing].sort((a, b) => {
		const [ra, rb] = [rank(a), rank(b)];
		const diff = ra.findIndex((value, index) => value !== rb[index]);
		return diff === -1 ? 0 : ra[diff]! - rb[diff]!;
	});
	const single = existing.length === 0 && newRows.length === 1 && newRows[0]!.length === 0;
	const isExcluded = (row: OptionValue[]) => drafts[combinationKey(row)]?.excluded ?? !offeredByDefault(row);
	const included = newRows.filter((row) => !isExcluded(row)).length;

	return (
		<div className="space-y-6">
			{type.options.length > 0 ? (
				<div className="space-y-5">
					{type.options.map((option) => (
						<fieldset key={option.id} className="min-w-0">
							<legend className="mb-2 text-sm font-medium text-foreground">
								{option.name}
								{option.required ? <span className="text-muted-foreground"> (obligatoire)</span> : null}
							</legend>
							{option.values.length === 0 ? (
								<p className="text-sm text-muted-foreground">
									{"Aucune valeur n'est encore définie pour cette option."}
								</p>
							) : (
								<div className="flex flex-wrap gap-2">
									{option.values.map((value) => {
										const pressed = (selected[option.id] ?? []).includes(value.id);
										const inUse = locked.has(`${option.id}=${value.id}`);
										return (
											<button
												key={value.id}
												type="button"
												aria-pressed={pressed}
												disabled={inUse}
												title={inUse ? "Utilisée par une déclinaison existante" : undefined}
												onClick={() => onToggleValue(option.id, value.id)}
												className={cn(
													"inline-flex min-h-9 items-center gap-2 rounded-md border px-3 py-1.5 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
													pressed
														? "border-primary bg-primary/10 font-medium text-foreground"
														: "bg-surface border-border text-foreground hover:bg-accent",
													inUse && "cursor-default opacity-80",
												)}
											>
												{value.hex ? (
													<span
														className="h-4 w-4 shrink-0 rounded-full border border-border"
														style={{ backgroundColor: value.hex }}
														aria-hidden="true"
													/>
												) : null}
												{value.name}
												{pressed ? <Check className="h-3.5 w-3.5 text-primary" aria-hidden="true" /> : null}
											</button>
										);
									})}
								</div>
							)}
						</fieldset>
					))}
					<p className="text-xs text-muted-foreground">
						Sélectionnez les tailles, couleurs… proposées : chaque combinaison devient une déclinaison.
						Laissez une option vide si le produit ne la propose pas.
					</p>
				</div>
			) : null}

			{newRows.length > 0 ? (
				<div className="grid gap-4 sm:grid-cols-2">
					<FormField
						id="base-price"
						label={`Prix de vente (${unit})`}
						required
						hint={
							single ? undefined : "Appliqué à chaque nouvelle déclinaison, sauf prix saisi sur sa ligne."
						}
						error={errors.basePrice ?? (single ? errors[`price:${combinationKey([])}`] : undefined)}
					>
						<Input
							inputMode="numeric"
							value={basePrice}
							onChange={(event) => onBasePrice(event.target.value)}
							className="h-10 tabular-nums"
						/>
					</FormField>
					{warehouseChoice}
					<FormField
						id="base-stock"
						label="Stock initial"
						hint={
							(single
								? "Quantité disponible au départ"
								: "Quantité de départ de chaque nouvelle déclinaison") +
							(warehouseName ? ` (entrepôt : ${warehouseName}).` : ".")
						}
						error={single ? errors[`stock:${combinationKey([])}`] : undefined}
					>
						<Input
							inputMode="numeric"
							value={baseStock}
							onChange={(event) => onBaseStock(event.target.value)}
							className="h-10 tabular-nums"
						/>
					</FormField>
				</div>
			) : null}

			{errors.variants ? (
				<p role="alert" className="text-sm text-destructive">
					{errors.variants}
				</p>
			) : null}

			{!single && (existing.length > 0 || newRows.length > 0) ? (
				<div className="space-y-3">
					<div className="flex flex-wrap items-center justify-between gap-2">
						<h3 className="text-sm font-semibold text-foreground">
							Déclinaisons
							<span className="ml-2 font-normal text-muted-foreground">
								{existing.length > 0 ? `${existing.length} existante${existing.length > 1 ? "s" : ""}` : ""}
								{existing.length > 0 && newRows.length > 0 ? " · " : ""}
								{newRows.length > 0 ? `${included} à créer` : ""}
							</span>
						</h3>
						{newRows.length > 1 ? (
							<Button type="button" variant="outline-solid" size="sm" onClick={onApplyToAll}>
								Appliquer prix et stock à toutes les nouvelles
							</Button>
						) : null}
					</div>
					<ul className="divide-y divide-border rounded-lg border border-border">
						{ordered.map((variant) => {
							const label = variant.values.map((value) => value.name).join(" / ") || "Sans option";
							const priceError = errors[`price:${variant.id}`];
							return (
								<li
									key={variant.id}
									className="grid gap-3 p-3 sm:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1.3fr)_auto] sm:items-start"
								>
									<div className="min-w-0">
										<p className="font-medium text-foreground [overflow-wrap:anywhere]">{label}</p>
										<p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
											Réf. {variant.sku ?? "—"}
										</p>
									</div>
									<div>
										<label
											className="mb-1 block text-xs text-muted-foreground"
											htmlFor={`price-${variant.id}`}
										>
											Prix ({unit})<span className="sr-only"> — {label}</span>
										</label>
										<Input
											id={`price-${variant.id}`}
											inputMode="numeric"
											aria-invalid={priceError ? true : undefined}
											value={existingPrices[variant.id] ?? ""}
											placeholder="Prix"
											onChange={(event) => onExistingPrice(variant.id, event.target.value)}
											className={cellInput}
										/>
										{priceError ? <p className="mt-1 text-xs text-destructive">{priceError}</p> : null}
									</div>
									<p className="text-xs leading-relaxed text-muted-foreground sm:pt-4">
										<span className="inline-flex flex-wrap items-center gap-1.5 font-medium text-foreground">
											{variant.tracked
												? `${variant.stock.available} disponible${variant.stock.available > 1 ? "s" : ""}`
												: "Stock non suivi"}
											{variant.stockStatus === "faible" ||
											variant.stockStatus === "rupture" ||
											isUnsellableStatus(variant.stockStatus) ? (
												<StatusBadge tone={STOCK_STATUSES[variant.stockStatus].tone}>
													{STOCK_STATUSES[variant.stockStatus].label}
												</StatusBadge>
											) : null}
										</span>
										<br />
										{variant.stock.physical} en stock · {variant.stock.allocated} réservé
										{variant.stock.allocated > 1 ? "s" : ""} (commandes)
										{variant.stock.reserved > 0 ? ` · ${variant.stock.reserved} en panier` : ""}
									</p>
									<div className="flex justify-end">
										{canDelete && onDeleteVariant && existing.length > 1 ? (
											<ConfirmDialog
												trigger={
													<Button
														type="button"
														variant="ghost"
														size="sm"
														aria-label={`Supprimer la déclinaison ${label}`}
													>
														<Trash2 className="h-4 w-4" aria-hidden="true" />
													</Button>
												}
												title="Supprimer cette déclinaison ?"
												description={`« ${label} » sera supprimée définitivement, avec son stock. Le Studio vérifie d'abord qu'aucune commande ne la concerne.`}
												confirmLabel="Supprimer"
												destructive
												onConfirm={() => onDeleteVariant(variant.id)}
											/>
										) : null}
									</div>
								</li>
							);
						})}
						{newRows.map((row) => {
							const key = combinationKey(row);
							const names = valueNames(type, row);
							const label = names.join(" / ") || "Sans option";
							const draft = { price: "", stock: "", sku: "", ...drafts[key], excluded: isExcluded(row) };
							const rowError = errors[`row:${key}`];
							return (
								<li
									key={key}
									className={cn(
										"grid gap-3 p-3 sm:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,0.7fr)_minmax(0,1.1fr)] sm:items-start",
										draft.excluded && "bg-accent/30",
									)}
								>
									<label className="flex min-w-0 items-start gap-2.5 sm:pt-6">
										<input
											type="checkbox"
											checked={!draft.excluded}
											onChange={(event) => onDraft(key, { excluded: !event.target.checked })}
											className="mt-0.5 h-4 w-4 shrink-0 accent-primary"
										/>
										<span className="min-w-0">
											<span
												className={cn(
													"block font-medium [overflow-wrap:anywhere]",
													draft.excluded ? "text-muted-foreground line-through" : "text-foreground",
												)}
											>
												{label}
											</span>
											<span className="block text-xs text-muted-foreground">
												{draft.excluded
													? offeredByDefault(row)
														? "Ne sera pas créée"
														: "Pas encore proposée : cochez pour la créer"
													: "Nouvelle déclinaison"}
											</span>
											{rowError ? <span className="block text-xs text-destructive">{rowError}</span> : null}
										</span>
									</label>
									{draft.excluded ? null : (
										<>
											<RowInput
												id={`new-price-${key}`}
												label={`Prix (${unit})`}
												rowLabel={label}
												value={draft.price}
												placeholder={basePrice || "Prix"}
												error={errors[`price:${key}`]}
												onChange={(value) => onDraft(key, { price: value })}
											/>
											<RowInput
												id={`new-stock-${key}`}
												label="Stock initial"
												rowLabel={label}
												value={draft.stock}
												placeholder={baseStock || "0"}
												error={errors[`stock:${key}`]}
												onChange={(value) => onDraft(key, { stock: value })}
											/>
											<RowInput
												id={`new-sku-${key}`}
												label="Référence"
												rowLabel={label}
												value={draft.sku}
												placeholder={suggestSku(productName || "Produit", names)}
												error={errors[`sku:${key}`]}
												onChange={(value) => onDraft(key, { sku: value })}
												text
											/>
										</>
									)}
								</li>
							);
						})}
					</ul>
					{newRows.length > 0 ? (
						<p className="text-xs text-muted-foreground">
							Décochez une combinaison que vous ne proposez pas. La référence est proposée automatiquement si
							vous la laissez vide.
						</p>
					) : null}
				</div>
			) : null}
		</div>
	);
}

function RowInput({
	id,
	label,
	rowLabel,
	value,
	placeholder,
	error,
	onChange,
	text = false,
}: {
	id: string;
	label: string;
	rowLabel: string;
	value: string;
	placeholder: string;
	error?: string;
	onChange: (value: string) => void;
	text?: boolean;
}) {
	return (
		<div className="min-w-0">
			<label htmlFor={id} className="mb-1 block text-xs text-muted-foreground">
				{label}
				<span className="sr-only"> — {rowLabel}</span>
			</label>
			<Input
				id={id}
				inputMode={text ? undefined : "numeric"}
				aria-invalid={error ? true : undefined}
				value={value}
				placeholder={placeholder}
				onChange={(event) => onChange(event.target.value)}
				className={cn(cellInput, text && "font-mono text-xs uppercase placeholder:normal-case")}
			/>
			{error ? <p className="mt-1 text-xs text-destructive">{error}</p> : null}
		</div>
	);
}
