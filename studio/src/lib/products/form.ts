/**
 * Product editor contract (pure): what the browser sends, and how the server checks it
 * against the product type read fresh from Saleor. The browser never sends prices of
 * other products, stock of existing variants, or attribute values outside the type: those
 * are rejected here before anything reaches Saleor.
 */
import { combinationKey, LIMITS, normalizeSku, parsePrice, parseQuantity, type OptionValue } from "./rules";

export type CharacteristicInput = {
	attributeId: string;
	valueIds?: string[];
	text?: string;
	bool?: boolean | null;
};

export type NewVariantInput = {
	/** Client row key, echoed in field errors (`price:<key>`…). */
	key: string;
	values: OptionValue[];
	price: string;
	stock: string;
	/** Empty: Studio proposes a unique reference. */
	sku: string;
};

export type ProductFormInput = {
	/** Initial stock warehouse, required only when the store channel has several. */
	warehouseId?: string;
	requestId: string;
	/** Creation only (a product's type cannot change afterwards). */
	productTypeId?: string;
	name: string;
	description: string;
	/** Edit only: false keeps the saved description (and its formatting) untouched. */
	descriptionChanged?: boolean;
	categoryId: string;
	collectionIds: string[];
	characteristics: CharacteristicInput[];
	/** Edit only: new selling prices of existing variants (stock and references stay as they are). */
	prices: { id: string; price: string }[];
	created: NewVariantInput[];
};

/** The parts of the product type the checks need (see services/products.ts). */
export type TypeRules = {
	options: { id: string; name: string; required: boolean; values: { id: string; name: string }[] }[];
	characteristics: {
		id: string;
		name: string;
		kind: "choice" | "multi" | "boolean" | "text" | "number";
		required: boolean;
		values: { id: string }[];
	}[];
	unsupported: string[];
};

export type ExistingVariant = { id: string; values: OptionValue[]; price: number | null; sku: string | null };

export type CleanCharacteristic =
	| { attributeId: string; kind: "choice"; valueId: string | null }
	| { attributeId: string; kind: "multi"; valueIds: string[] }
	| { attributeId: string; kind: "boolean"; value: boolean | null }
	| { attributeId: string; kind: "text"; value: string }
	| { attributeId: string; kind: "number"; value: string };

export type CleanNewVariant = {
	key: string;
	values: (OptionValue & { name: string })[];
	price: number;
	stock: number;
	/** Null: to be proposed by the server (unique across Saleor). */
	sku: string | null;
};

export type CleanProductForm = {
	name: string;
	description: string;
	descriptionChanged: boolean;
	categoryId: string;
	collectionIds: string[];
	characteristics: CleanCharacteristic[];
	prices: { id: string; price: number }[];
	created: CleanNewVariant[];
};

export type FormCheck =
	| { ok: true; data: CleanProductForm }
	| { ok: false; message: string; fieldErrors: Record<string, string> };

const ID = /^[A-Za-z0-9+/=]{4,120}$/;
const str = (value: unknown, max: number) => (typeof value === "string" ? value.slice(0, max) : "");

/** Server-side check of the editor payload. `existing` is empty when creating. */
export function checkProductForm(
	raw: unknown,
	type: TypeRules,
	options: { currency: string; existing: readonly ExistingVariant[]; creating: boolean },
): FormCheck {
	const input = (raw ?? {}) as Partial<ProductFormInput>;
	const errors: Record<string, string> = {};

	if (options.creating && type.unsupported.length > 0) {
		return {
			ok: false,
			message: `Ce type de produit demande des informations que le Studio ne gère pas encore (${type.unsupported.join(", ")}). Choisissez un autre type.`,
			fieldErrors: {},
		};
	}

	const name = str(input.name, LIMITS.name + 1).trim();
	if (!name) errors.name = "Indiquez le nom du produit.";
	else if (name.length > LIMITS.name) errors.name = `${LIMITS.name} caractères au maximum.`;

	const description = str(input.description, LIMITS.description + 1);
	if (description.length > LIMITS.description)
		errors.description = `${LIMITS.description} caractères au maximum.`;

	const categoryId = str(input.categoryId, 200);
	if (!ID.test(categoryId)) errors.category = "Choisissez une catégorie.";

	const collectionIds = Array.isArray(input.collectionIds)
		? [...new Set(input.collectionIds.filter((id): id is string => typeof id === "string" && ID.test(id)))]
		: [];
	if (collectionIds.length > LIMITS.maxCollections) errors.collections = "Trop de collections sélectionnées.";

	/* characteristics */
	const given = new Map<string, CharacteristicInput>();
	for (const entry of Array.isArray(input.characteristics) ? input.characteristics.slice(0, 100) : []) {
		if (entry && typeof entry.attributeId === "string") given.set(entry.attributeId, entry);
	}
	const characteristics: CleanCharacteristic[] = [];
	for (const attribute of type.characteristics) {
		const entry = given.get(attribute.id);
		const field = `attr:${attribute.id}`;
		const allowed = new Set(attribute.values.map((value) => value.id));
		const requiredMessage = `Renseignez « ${attribute.name} ».`;
		if (attribute.kind === "choice") {
			const valueId =
				Array.isArray(entry?.valueIds) && typeof entry.valueIds[0] === "string" ? entry.valueIds[0] : null;
			if (valueId && !allowed.has(valueId)) errors[field] = "Valeur inconnue.";
			else if (!valueId && attribute.required && (options.creating || entry)) errors[field] = requiredMessage;
			else if (entry) characteristics.push({ attributeId: attribute.id, kind: "choice", valueId });
		} else if (attribute.kind === "multi") {
			const valueIds = Array.isArray(entry?.valueIds)
				? [...new Set(entry.valueIds.filter((id): id is string => typeof id === "string"))]
				: [];
			if (valueIds.some((id) => !allowed.has(id))) errors[field] = "Valeur inconnue.";
			else if (valueIds.length === 0 && attribute.required && (options.creating || entry))
				errors[field] = requiredMessage;
			else if (entry) characteristics.push({ attributeId: attribute.id, kind: "multi", valueIds });
		} else if (attribute.kind === "boolean") {
			const value = typeof entry?.bool === "boolean" ? entry.bool : null;
			if (value === null && attribute.required && (options.creating || entry))
				errors[field] = requiredMessage;
			else if (entry) characteristics.push({ attributeId: attribute.id, kind: "boolean", value });
		} else {
			const value = str(entry?.text, 1001).trim();
			if (value.length > 1000) errors[field] = "1 000 caractères au maximum.";
			else if (attribute.kind === "number" && value && !/^-?\d+([.,]\d+)?$/.test(value))
				errors[field] = "Indiquez un nombre.";
			else if (!value && attribute.required && (options.creating || entry)) errors[field] = requiredMessage;
			else if (entry)
				characteristics.push({
					attributeId: attribute.id,
					kind: attribute.kind,
					value: attribute.kind === "number" ? value.replace(",", ".") : value,
				});
		}
	}

	/* prices of existing variants */
	const existingById = new Map(options.existing.map((variant) => [variant.id, variant]));
	const prices: { id: string; price: number }[] = [];
	for (const entry of Array.isArray(input.prices) ? input.prices.slice(0, LIMITS.maxVariants) : []) {
		const variant = typeof entry?.id === "string" ? existingById.get(entry.id) : undefined;
		if (!variant)
			return { ok: false, message: "Cette déclinaison n'appartient pas au produit.", fieldErrors: {} };
		const price = parsePrice(str(entry.price, 30), options.currency);
		if (price === null) errors[`price:${variant.id}`] = "Prix invalide.";
		else if (price !== variant.price) prices.push({ id: variant.id, price });
	}

	/* new variants */
	const optionById = new Map(type.options.map((option) => [option.id, option]));
	const taken = new Set(options.existing.map((variant) => combinationKey(variant.values)));
	const skus = new Set<string>();
	const created: CleanNewVariant[] = [];
	const rows = Array.isArray(input.created) ? input.created : [];
	if (options.existing.length + rows.length > LIMITS.maxVariants) {
		errors.variants = `${LIMITS.maxVariants} déclinaisons au maximum par produit.`;
	}
	for (const row of rows.slice(0, LIMITS.maxVariants)) {
		// The key only labels field errors; a product without options uses the empty key.
		const key = typeof row?.key === "string" ? row.key.slice(0, 200) : String(created.length);
		const values: (OptionValue & { name: string })[] = [];
		let valid = true;
		for (const value of Array.isArray(row?.values) ? row.values : []) {
			const option = optionById.get(value?.attributeId);
			const choice = option?.values.find((entry) => entry.id === value?.valueId);
			if (!option || !choice || values.some((entry) => entry.attributeId === option.id)) {
				valid = false;
				break;
			}
			values.push({ attributeId: option.id, valueId: choice.id, name: choice.name });
		}
		if (!valid)
			return { ok: false, message: "Une déclinaison contient une option inconnue.", fieldErrors: {} };
		const missing = type.options.find(
			(option) => option.required && !values.some((value) => value.attributeId === option.id),
		);
		if (missing) {
			errors.variants = `Choisissez au moins une valeur pour « ${missing.name} ».`;
			continue;
		}
		if (values.length === 0 && options.existing.length > 0) {
			errors.variants = "Choisissez les options des nouvelles déclinaisons.";
			continue;
		}
		const combination = combinationKey(values);
		if (taken.has(combination)) {
			errors[`row:${key}`] = "Cette déclinaison existe déjà.";
			continue;
		}
		taken.add(combination);
		const price = parsePrice(str(row.price, 30), options.currency);
		if (price === null) errors[`price:${key}`] = "Prix invalide.";
		const stock = parseQuantity(str(row.stock, 12));
		if (stock === null)
			errors[`stock:${key}`] = `Quantité entière entre 0 et ${LIMITS.maxStock.toLocaleString("fr-FR")}.`;
		const rawSku = str(row.sku, 80).trim();
		let sku: string | null = null;
		if (rawSku) {
			sku = normalizeSku(rawSku);
			if (!sku) errors[`sku:${key}`] = "Lettres, chiffres, tirets ou points (60 caractères au maximum).";
			else if (skus.has(sku)) errors[`sku:${key}`] = "Référence utilisée par une autre déclinaison.";
			else skus.add(sku);
		}
		if (price !== null && stock !== null) created.push({ key, values, price, stock, sku });
	}
	if (options.creating && rows.length === 0) errors.variants = "Ajoutez au moins une déclinaison.";

	if (Object.keys(errors).length > 0) {
		return { ok: false, message: "Vérifiez les champs signalés.", fieldErrors: errors };
	}
	return {
		ok: true,
		data: {
			name,
			description,
			descriptionChanged: options.creating || input.descriptionChanged === true,
			categoryId,
			collectionIds,
			characteristics,
			prices,
			created,
		},
	};
}
