"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { AlertCircle, Info } from "lucide-react";
import type { CharacteristicInput, NewVariantInput, ProductFormInput } from "@studio/lib/products/form";
import { combinationKey, LIMITS, newCombinations, type OptionValue } from "@studio/lib/products/rules";
import type { AttributeDef, ProductTypeDef } from "@studio/lib/services/products";
import { Button } from "@studio/ui/button";
import { CardSection } from "@studio/ui/card";
import { FormField } from "@studio/ui/form-field";
import { Input } from "@studio/ui/input";
import { SelectField } from "@studio/ui/select-field";
import { useToast } from "@studio/ui/toast";
import {
	createProductAction,
	deleteVariantAction,
	setPhotoColourAction,
	updateProductAction,
	uploadPhotoAction,
} from "./actions";
import type { EditorProduct, EditorReference, RowDraft } from "./editor-types";
import { PhotoGrid, PhotoPicker, photoProblem, MAX_PHOTO_MB, type PhotoItem } from "./photo-manager";
import { VariantSection } from "./variant-section";

const newRequestId = () =>
	typeof crypto !== "undefined" && "randomUUID" in crypto
		? crypto.randomUUID()
		: `${Date.now()}-${Math.random().toString(36).slice(2)}-req`;

const textareaClass =
	"bg-surface flex min-h-32 w-full rounded-md border border-input px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50";

type CharacteristicState = { valueIds: string[]; text: string; bool: boolean | null };
type QueuedPhoto = { key: string; file: File; url: string; colour: string };

function initialCharacteristics(type: ProductTypeDef | undefined, product?: EditorProduct) {
	const state: Record<string, CharacteristicState> = {};
	for (const attribute of type?.characteristics ?? []) {
		const saved = product?.characteristics[attribute.id];
		state[attribute.id] = {
			valueIds: saved?.valueIds ?? [],
			text: saved?.text ?? "",
			bool: saved?.bool ?? null,
		};
	}
	return state;
}

function initialSelection(type: ProductTypeDef | undefined, product?: EditorProduct) {
	const selected: Record<string, string[]> = {};
	for (const option of type?.options ?? []) {
		selected[option.id] = option.values
			.map((value) => value.id)
			.filter((id) =>
				product?.variants.some((variant) =>
					variant.values.some((value) => value.attributeId === option.id && value.valueId === id),
				),
			);
	}
	return selected;
}

/**
 * Product editor, shared by « Nouveau produit » and the product page. Everything here is a
 * proposal: the server re-reads the product type and the product from Saleor and checks
 * every value before saving (lib/products/form.ts).
 */
export function ProductEditor({
	reference,
	product,
	photos: photoSlot,
}: {
	reference: EditorReference;
	/** Absent when creating. */
	product?: EditorProduct;
	/** Existing product: the photo manager (saved immediately, outside this form's save). */
	photos?: ReactNode;
}) {
	const router = useRouter();
	const toast = useToast();
	const creating = !product;
	const [typeId, setTypeId] = useState(product?.productType.id ?? "");
	const type = reference.types.find((entry) => entry.id === typeId);

	const [name, setName] = useState(product?.name ?? "");
	const [description, setDescription] = useState(product?.description ?? "");
	const [descriptionChanged, setDescriptionChanged] = useState(false);
	const [categoryId, setCategoryId] = useState(product?.category?.id ?? "");
	const [collectionIds, setCollectionIds] = useState<string[]>(product?.collectionIds ?? []);
	const [characteristics, setCharacteristics] = useState(() => initialCharacteristics(type, product));
	const [selected, setSelected] = useState(() => initialSelection(type, product));
	// Editing: a combination made only of values already in use was left out on purpose
	// (or never offered); it is proposed unticked, so saving never creates it by surprise.
	const [initialSelected] = useState(() => (product ? initialSelection(type, product) : {}));
	const offeredByDefault = (row: OptionValue[]) =>
		creating || row.some((value) => !(initialSelected[value.attributeId] ?? []).includes(value.valueId));
	const [drafts, setDrafts] = useState<Record<string, RowDraft>>({});
	// Editing: new variants start from the product's most common price.
	const [basePrice, setBasePrice] = useState(() => {
		const counts = new Map<number, number>();
		for (const variant of product?.variants ?? []) {
			if (variant.price !== null) counts.set(variant.price, (counts.get(variant.price) ?? 0) + 1);
		}
		const [common] = [...counts.entries()].sort((a, b) => b[1] - a[1])[0] ?? [];
		return common === undefined ? "" : String(common);
	});
	const [baseStock, setBaseStock] = useState("");
	const [warehouseId, setWarehouseId] = useState("");
	const [existingPrices, setExistingPrices] = useState<Record<string, string>>(() =>
		Object.fromEntries(
			(product?.variants ?? []).map((variant) => [
				variant.id,
				variant.price === null ? "" : String(variant.price),
			]),
		),
	);
	const [photos, setPhotos] = useState<QueuedPhoto[]>([]);
	const [photoIssues, setPhotoIssues] = useState<string[]>([]);

	const [errors, setErrors] = useState<Record<string, string>>({});
	const [message, setMessage] = useState<string | null>(null);
	const [pending, setPending] = useState(false);
	const [progress, setProgress] = useState<string | null>(null);
	const [dirty, setDirty] = useState(false);
	const inFlight = useRef(false);
	const requestId = useRef(newRequestId());

	// Unsaved changes: the browser asks before leaving the page.
	useEffect(() => {
		if (!dirty) return;
		const warn = (event: BeforeUnloadEvent) => event.preventDefault();
		window.addEventListener("beforeunload", warn);
		return () => window.removeEventListener("beforeunload", warn);
	}, [dirty]);

	// Queued photo previews are released when they leave the page.
	const photoUrls = useRef<string[]>([]);
	useEffect(() => {
		photoUrls.current = photos.map((photo) => photo.url);
	}, [photos]);
	useEffect(() => () => photoUrls.current.forEach((url) => URL.revokeObjectURL(url)), []);

	const touch = () => setDirty(true);

	const newRows = useMemo<OptionValue[][]>(
		() =>
			type
				? newCombinations(
						type.options.map((option) => ({ attributeId: option.id, valueIds: selected[option.id] ?? [] })),
						product?.variants ?? [],
					)
				: [],
		[type, selected, product],
	);
	const colourOption = type?.options.find((option) => option.id === type.colourOptionId);
	const colourChoices = (colourOption?.values ?? [])
		.filter(
			(value) =>
				(selected[colourOption!.id] ?? []).includes(value.id) ||
				product?.variants.some((variant) => variant.values.some((entry) => entry.valueId === value.id)),
		)
		.map((value) => ({ id: value.id, name: value.name }));

	function chooseType(next: string) {
		const nextType = reference.types.find((entry) => entry.id === next);
		setTypeId(next);
		setCharacteristics(initialCharacteristics(nextType));
		setSelected(initialSelection(nextType));
		setDrafts({});
		setErrors({});
		touch();
	}

	function toggleValue(attributeId: string, valueId: string) {
		setSelected((current) => {
			const values = current[attributeId] ?? [];
			const option = type?.options.find((entry) => entry.id === attributeId);
			const next = values.includes(valueId) ? values.filter((id) => id !== valueId) : [...values, valueId];
			// Keep Saleor's value order (S, M, L…), not the click order.
			const order = option?.values.map((value) => value.id) ?? [];
			return { ...current, [attributeId]: order.filter((id) => next.includes(id)) };
		});
		touch();
	}

	function buildInput(): ProductFormInput {
		const created: NewVariantInput[] = newRows.flatMap((values) => {
			const key = combinationKey(values);
			const draft = drafts[key];
			if (draft?.excluded ?? !offeredByDefault(values)) return [];
			return [
				{
					key,
					values,
					price: draft?.price.trim() || basePrice,
					stock: draft?.stock.trim() || baseStock,
					sku: draft?.sku.trim() ?? "",
				},
			];
		});
		const characteristicInputs: CharacteristicInput[] = (type?.characteristics ?? []).map((attribute) => {
			const state = characteristics[attribute.id] ?? { valueIds: [], text: "", bool: null };
			return { attributeId: attribute.id, valueIds: state.valueIds, text: state.text, bool: state.bool };
		});
		return {
			requestId: requestId.current,
			warehouseId: warehouseId || undefined,
			productTypeId: creating ? typeId : undefined,
			name,
			description,
			descriptionChanged,
			categoryId,
			collectionIds,
			characteristics: characteristicInputs,
			// Only prices the merchant changed; the others are left exactly as Saleor has them.
			prices: Object.entries(existingPrices)
				.filter(([id, price]) => {
					const saved = product?.variants.find((variant) => variant.id === id)?.price;
					return price.trim() !== (saved === null || saved === undefined ? "" : String(saved));
				})
				.map(([id, price]) => ({ id, price })),
			created,
		};
	}

	async function uploadQueued(number: number): Promise<string[]> {
		const issues: string[] = [];
		for (const [index, photo] of photos.entries()) {
			setProgress(`Envoi de la photo ${index + 1} sur ${photos.length}…`);
			const form = new FormData();
			form.append("photo", photo.file);
			try {
				const result = await uploadPhotoAction(String(number), form);
				if (!result.ok || !result.mediaId) {
					issues.push(`Photo ${index + 1} : ${result.message}`);
					continue;
				}
				if (photo.colour) {
					const linked = await setPhotoColourAction(String(number), result.mediaId, photo.colour);
					if (!linked.ok) issues.push(`Photo ${index + 1} : envoyée, mais non associée à sa couleur.`);
				}
			} catch {
				issues.push(`Photo ${index + 1} : l'envoi a été interrompu.`);
			}
		}
		return issues;
	}

	async function submit(event: React.FormEvent) {
		event.preventDefault();
		if (inFlight.current) return;
		if (creating && !type) {
			setErrors({ type: "Choisissez le type de produit." });
			setMessage("Vérifiez les champs signalés.");
			return;
		}
		inFlight.current = true;
		setPending(true);
		setMessage(null);
		try {
			const input = buildInput();
			const result = creating
				? await createProductAction(input)
				: await updateProductAction(String(product.number), input);
			requestId.current = newRequestId();
			if (!result.ok) {
				setErrors(result.fieldErrors ?? {});
				setMessage(result.message);
				if (result.number && creating) router.push(`/catalogue/produits/${result.number}`);
				else if (!creating) router.refresh();
				return;
			}
			setErrors({});
			setDirty(false);
			if (creating && result.number) {
				const issues = photos.length > 0 ? await uploadQueued(result.number) : [];
				const query = new URLSearchParams({ cree: "1" });
				if (issues.length > 0) query.set("photos", String(issues.length));
				toast(result.message, "success");
				if (issues.length > 0)
					toast(
						`${issues.length} photo(s) n'ont pas pu être enregistrées : ajoutez-les depuis la fiche.`,
						"error",
					);
				router.push(`/catalogue/produits/${result.number}?${query.toString()}`);
				return;
			}
			toast(result.message, "success");
			if (result.warning) toast(result.warning, "error");
			setDrafts({});
			setDescriptionChanged(false);
			router.refresh();
		} catch {
			setMessage(
				creating
					? "La connexion a été interrompue. Vérifiez la liste des produits avant de réessayer."
					: "La connexion a été interrompue. Rechargez la page pour vérifier avant de réessayer.",
			);
		} finally {
			setProgress(null);
			inFlight.current = false;
			setPending(false);
		}
	}

	async function removeVariant(id: string) {
		if (!product) return;
		const result = await deleteVariantAction(String(product.number), id);
		toast(result.message, result.ok ? "success" : "error");
		if (result.ok) {
			setExistingPrices((current) =>
				Object.fromEntries(Object.entries(current).filter(([key]) => key !== id)),
			);
			router.refresh();
		}
	}

	function queuePhotos(files: File[]) {
		const room = 20 - photos.length;
		const issues = files.map(photoProblem).filter((issue): issue is string => Boolean(issue));
		const accepted = files.filter((file) => !photoProblem(file));
		if (accepted.length > room)
			issues.push("20 photos au maximum par produit : les dernières n'ont pas été ajoutées.");
		setPhotos((current) => [
			...current,
			...accepted.slice(0, room).map((file, index) => ({
				key: `${Date.now()}-${index}-${file.name}`,
				file,
				url: URL.createObjectURL(file),
				colour: "",
			})),
		]);
		setPhotoIssues(issues);
		touch();
	}

	const unsupported = creating && type && type.unsupported.length > 0;
	const typeOptions = reference.types.map((entry) => ({
		value: entry.id,
		label: entry.unsupported.length > 0 ? `${entry.name} (non pris en charge)` : entry.name,
	}));

	return (
		<form onSubmit={submit} noValidate onChange={touch} className="space-y-6">
			<fieldset disabled={pending} className="min-w-0 space-y-6">
				<CardSection title="Informations" description="Ce que vos clientes voient en premier.">
					<div className="space-y-4">
						<FormField id="name" label="Nom du produit" required error={errors.name}>
							<Input
								value={name}
								maxLength={LIMITS.name}
								onChange={(event) => setName(event.target.value)}
								className="h-10"
							/>
						</FormField>
						<FormField
							id="description"
							label="Description"
							hint="Matière, coupe, conseils d'entretien… Laissez une ligne vide entre deux paragraphes."
							error={errors.description}
						>
							<textarea
								value={description}
								maxLength={LIMITS.description}
								onChange={(event) => {
									setDescription(event.target.value);
									setDescriptionChanged(true);
								}}
								className={textareaClass}
								rows={6}
							/>
						</FormField>
						{product?.descriptionSimplified ? (
							<p className="flex items-start gap-2 text-xs text-muted-foreground">
								<Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
								{
									"Cette description contient une mise en forme (titres, listes, gras…) que l'éditeur du Studio ne reproduit pas. Elle est conservée tant que vous ne modifiez pas le texte."
								}
							</p>
						) : null}
					</div>
				</CardSection>

				<CardSection title="Classement" description="Où le produit apparaît sur la boutique.">
					<div className="grid gap-4 md:grid-cols-2">
						{creating ? (
							<FormField
								id="type"
								label="Type de produit"
								required
								hint="Détermine les options proposées (tailles, couleurs…). Il ne peut plus être changé ensuite."
								error={errors.type}
							>
								<SelectField
									label="Type de produit"
									value={typeId}
									onValueChange={chooseType}
									options={typeOptions}
									placeholder="Choisir un type"
								/>
							</FormField>
						) : (
							<div className="space-y-1.5">
								<p className="text-sm font-medium text-foreground">Type de produit</p>
								<p className="text-sm text-muted-foreground">{product.productType.name}</p>
							</div>
						)}
						<FormField
							id="category"
							label="Catégorie"
							required
							hint="Les sous-catégories sont indiquées après « › »."
							error={errors.category}
						>
							<SelectField
								label="Catégorie"
								value={categoryId}
								onValueChange={(value) => {
									setCategoryId(value);
									touch();
								}}
								options={reference.categories.map((category) => ({
									value: category.id,
									label: category.label,
								}))}
								placeholder="Choisir une catégorie"
								invalid={Boolean(errors.category)}
							/>
						</FormField>
					</div>
					{reference.collections.length > 0 ? (
						<fieldset className="mt-5 min-w-0">
							<legend className="mb-2 text-sm font-medium text-foreground">Collections</legend>
							<div className="flex flex-wrap gap-x-5 gap-y-2">
								{reference.collections.map((collection) => (
									<label
										key={collection.id}
										className="inline-flex items-center gap-2 text-sm text-foreground"
									>
										<input
											type="checkbox"
											checked={collectionIds.includes(collection.id)}
											onChange={(event) =>
												setCollectionIds((current) =>
													event.target.checked
														? [...current, collection.id]
														: current.filter((id) => id !== collection.id),
												)
											}
											className="h-4 w-4 accent-primary"
										/>
										{collection.name}
									</label>
								))}
							</div>
							{errors.collections ? (
								<p className="mt-1 text-xs text-destructive">{errors.collections}</p>
							) : null}
						</fieldset>
					) : null}
					{unsupported ? (
						<p
							role="alert"
							className="mt-4 flex items-start gap-2 rounded-md border border-warning/30 bg-warning/5 p-3 text-sm text-warning"
						>
							<AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
							Ce type demande des informations que le Studio ne gère pas encore ({type.unsupported.join(", ")}
							). Choisissez un autre type.
						</p>
					) : null}
				</CardSection>

				{type && type.characteristics.length > 0 ? (
					<CardSection title="Caractéristiques" description="Détails affichés dans la fiche du produit.">
						<div className="grid gap-4 md:grid-cols-2">
							{type.characteristics.map((attribute) => (
								<Characteristic
									key={attribute.id}
									attribute={attribute}
									state={characteristics[attribute.id] ?? { valueIds: [], text: "", bool: null }}
									error={errors[`attr:${attribute.id}`]}
									onChange={(state) => {
										setCharacteristics((current) => ({ ...current, [attribute.id]: state }));
										touch();
									}}
								/>
							))}
						</div>
					</CardSection>
				) : null}

				{type ? (
					<CardSection
						title={type.options.length > 0 ? "Tailles, couleurs et prix" : "Prix et stock"}
						description={
							creating
								? "Le stock initial est enregistré à la création ; il se gère ensuite dans le module Stocks."
								: "Le stock des déclinaisons existantes est affiché à titre indicatif : il se gère dans le module Stocks."
						}
					>
						<VariantSection
							type={type}
							productName={name}
							existing={product?.variants ?? []}
							selected={selected}
							onToggleValue={toggleValue}
							newRows={newRows}
							offeredByDefault={offeredByDefault}
							drafts={drafts}
							onDraft={(key, change) => {
								setDrafts((current) => ({
									...current,
									[key]: {
										...(current[key] ?? { price: "", stock: "", sku: "", excluded: false }),
										...change,
									},
								}));
								touch();
							}}
							basePrice={basePrice}
							onBasePrice={(value) => {
								setBasePrice(value);
								touch();
							}}
							baseStock={baseStock}
							onBaseStock={(value) => {
								setBaseStock(value);
								touch();
							}}
							onApplyToAll={() =>
								setDrafts((current) =>
									Object.fromEntries(
										Object.entries(current).map(([key, draft]) => [key, { ...draft, price: "", stock: "" }]),
									),
								)
							}
							existingPrices={existingPrices}
							onExistingPrice={(id, value) => {
								setExistingPrices((current) => ({ ...current, [id]: value }));
								touch();
							}}
							errors={errors}
							currency={reference.currency}
							warehouseName={reference.warehouseName}
							warehouseChoice={
								reference.warehouses.length > 1 ? (
									<FormField
										id="warehouse"
										label="Entrepôt du stock initial"
										hint="La boutique a plusieurs entrepôts : choisissez celui qui reçoit le stock des nouvelles déclinaisons."
										error={errors.warehouse}
									>
										<SelectField
											label="Entrepôt du stock initial"
											value={warehouseId}
											onValueChange={(value) => {
												setWarehouseId(value);
												touch();
											}}
											placeholder="Choisir l'entrepôt"
											options={reference.warehouses.map((warehouse) => ({
												value: warehouse.id,
												label: warehouse.name,
											}))}
											invalid={Boolean(errors.warehouse)}
										/>
									</FormField>
								) : null
							}
							canDelete={reference.canDelete}
							onDeleteVariant={product ? removeVariant : undefined}
						/>
					</CardSection>
				) : null}
				<CardSection
					title="Photos"
					description="La première photo est la photo principale. Associez une photo à une couleur pour l'afficher quand la cliente choisit cette couleur."
				>
					{creating ? (
						<div className="space-y-4">
							<div className="flex flex-wrap items-center gap-3">
								<PhotoPicker disabled={pending || photos.length >= 20} onFiles={queuePhotos} />
								<p className="text-xs text-muted-foreground">
									JPEG, PNG ou WebP, {MAX_PHOTO_MB} Mo au maximum. Envoyées à la création du brouillon.
								</p>
							</div>
							{photoIssues.length > 0 ? (
								<ul
									role="alert"
									className="space-y-1 rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive"
								>
									{photoIssues.map((issue) => (
										<li key={issue}>{issue}</li>
									))}
								</ul>
							) : null}
							{photos.length > 0 ? (
								<PhotoGrid
									items={photos.map(
										(photo): PhotoItem => ({ key: photo.key, url: photo.url, colour: photo.colour }),
									)}
									colours={colourChoices}
									busy={pending}
									removeNeedsConfirm={false}
									onMove={(index, to) =>
										setPhotos((current) => {
											const next = [...current];
											const [moved] = next.splice(index, 1);
											next.splice(to, 0, moved!);
											return next;
										})
									}
									onRemove={(index) =>
										setPhotos((current) => {
											URL.revokeObjectURL(current[index]!.url);
											return current.filter((_, position) => position !== index);
										})
									}
									onColour={(index, colour) =>
										setPhotos((current) =>
											current.map((photo, position) => (position === index ? { ...photo, colour } : photo)),
										)
									}
								/>
							) : null}
						</div>
					) : (
						photoSlot
					)}
				</CardSection>
			</fieldset>

			<div className="bg-surface sticky bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-10 rounded-lg border border-border px-4 py-3 shadow-sm sm:px-5 lg:bottom-3">
				{message ? (
					<p
						role="alert"
						className="mb-3 flex items-start gap-2 rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive"
					>
						<AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
						{message}
					</p>
				) : null}
				<div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-end">
					<p className="text-xs text-muted-foreground sm:mr-auto" aria-live="polite">
						{progress ??
							(creating
								? "Le produit sera enregistré en brouillon : il ne sera visible qu'après publication."
								: dirty
									? "Modifications non enregistrées."
									: "")}
					</p>
					<Button type="submit" disabled={pending || Boolean(unsupported)}>
						{pending
							? progress
								? "Envoi des photos…"
								: "Enregistrement…"
							: creating
								? "Créer le brouillon"
								: "Enregistrer les modifications"}
					</Button>
				</div>
			</div>
		</form>
	);
}

function Characteristic({
	attribute,
	state,
	error,
	onChange,
}: {
	attribute: AttributeDef;
	state: CharacteristicState;
	error?: string;
	onChange: (state: CharacteristicState) => void;
}) {
	const id = `attr-${attribute.id}`;
	if (attribute.kind === "multi") {
		return (
			<fieldset className="min-w-0 md:col-span-2">
				<legend className="mb-2 text-sm font-medium text-foreground">
					{attribute.name}
					{attribute.required ? <span className="text-muted-foreground"> (obligatoire)</span> : null}
				</legend>
				<div className="flex flex-wrap gap-x-5 gap-y-2">
					{attribute.values.map((value) => (
						<label key={value.id} className="inline-flex items-center gap-2 text-sm text-foreground">
							<input
								type="checkbox"
								checked={state.valueIds.includes(value.id)}
								onChange={(event) =>
									onChange({
										...state,
										valueIds: event.target.checked
											? [...state.valueIds, value.id]
											: state.valueIds.filter((entry) => entry !== value.id),
									})
								}
								className="h-4 w-4 accent-primary"
							/>
							{value.name}
						</label>
					))}
				</div>
				{error ? <p className="mt-1 text-xs text-destructive">{error}</p> : null}
			</fieldset>
		);
	}
	return (
		<FormField id={id} label={attribute.name} required={attribute.required} error={error}>
			{attribute.kind === "choice" ? (
				<SelectField
					label={attribute.name}
					value={state.valueIds[0] ?? ""}
					onValueChange={(value) => onChange({ ...state, valueIds: value ? [value] : [] })}
					options={attribute.values.map((value) => ({ value: value.id, label: value.name }))}
					allLabel={attribute.required ? undefined : "Non renseigné"}
					placeholder="Choisir"
					invalid={Boolean(error)}
				/>
			) : attribute.kind === "boolean" ? (
				<SelectField
					label={attribute.name}
					value={state.bool === null ? "" : state.bool ? "oui" : "non"}
					onValueChange={(value) => onChange({ ...state, bool: value === "" ? null : value === "oui" })}
					options={[
						{ value: "oui", label: "Oui" },
						{ value: "non", label: "Non" },
					]}
					allLabel={attribute.required ? undefined : "Non renseigné"}
					placeholder="Choisir"
					invalid={Boolean(error)}
				/>
			) : (
				<Input
					value={state.text}
					inputMode={attribute.kind === "number" ? "decimal" : undefined}
					maxLength={1000}
					onChange={(event) => onChange({ ...state, text: event.target.value })}
					className="h-10"
				/>
			)}
		</FormField>
	);
}
