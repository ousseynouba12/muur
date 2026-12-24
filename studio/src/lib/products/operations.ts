import "server-only";

import {
	ProductAllocationsDocument,
	ProductOrderLookupDocument,
	ProductSkuLookupDocument,
	StudioCollectionAddProductsDocument,
	StudioCollectionRemoveProductsDocument,
	StudioProductChannelListingUpdateDocument,
	StudioProductCreateDocument,
	StudioProductDeleteDocument,
	StudioProductMediaCreateDocument,
	StudioProductMediaDeleteDocument,
	StudioProductMediaReorderDocument,
	StudioProductUpdateDocument,
	StudioVariantBulkCreateDocument,
	StudioVariantBulkUpdateDocument,
	StudioVariantDeleteDocument,
	StudioVariantMediaAssignDocument,
	StudioVariantMediaUnassignDocument,
	type AttributeValueInput,
	type ProductVariantBulkCreateInput,
} from "@studio/gql/graphql";
import type { StaffSession } from "@studio/lib/auth/session";
import { audit } from "@studio/lib/audit";
import { onceForRequest, withLock } from "@studio/lib/orders/lock";
import { readStoreChannel, type StoreChannel } from "@studio/lib/services/channel";
import { homepageProductReferences, readHomepageSettings } from "@studio/lib/services/catalogue-references";
import {
	readProduct,
	readProductTypes,
	type AttributeDef,
	type ProductDetail,
	type ProductTypeDef,
} from "@studio/lib/services/products";
import { appendHistory, STOCK_HISTORY_KEY } from "@studio/lib/inventory/rules";
import { checkProductForm, type CleanCharacteristic, type CleanNewVariant } from "./form";
import {
	combinationKey,
	deletionBlocker,
	LIMITS,
	mediaAssociation,
	productIdFromNumber,
	productNumberFromId,
	suggestSku,
	textToRichText,
	uniqueSku,
	variantDeletionBlocker,
} from "./rules";

export type ProductActionResult =
	| { ok: true; message: string; number?: number; warning?: string; mediaId?: string }
	| { ok: false; message: string; fieldErrors?: Record<string, string>; number?: number };

const SALEOR_DOWN: ProductActionResult = {
	ok: false,
	message: "Le service est momentanément indisponible. Rien n'a été modifié ; réessayez.",
};
const NOT_FOUND: ProductActionResult = { ok: false, message: "Produit introuvable dans cette boutique." };
const FORBIDDEN: ProductActionResult = { ok: false, message: "Votre compte n'a pas accès à ce produit." };

type MutationError = { code: string; field?: string | null; message?: string | null };

/** Saleor's messages are English and technical: known codes are translated, others hidden. */
function describe(error: MutationError | undefined, fallback: string): string {
	const messages: Record<string, string> = {
		UNIQUE: "Cette valeur est déjà utilisée par un autre produit.",
		REQUIRED: "Une information obligatoire manque.",
		PRODUCT_WITHOUT_CATEGORY: "Choisissez une catégorie avant de publier.",
		DUPLICATED_INPUT_ITEM: "Deux déclinaisons ont les mêmes options.",
		INVALID_PRICE: "Un prix n'est pas valide.",
		INVALID_FILE_TYPE: "Format de photo non accepté (JPEG, PNG ou WebP).",
		UNSUPPORTED_MIME_TYPE: "Format de photo non accepté (JPEG, PNG ou WebP).",
		FILE_SIZE_LIMIT_EXCEEDED: "Photo trop lourde.",
		NOT_FOUND: "Un élément choisi n'existe plus. Rechargez la page.",
		PRODUCT_NOT_ASSIGNED_TO_CHANNEL: "Le produit n'est pas rattaché à la boutique.",
		CANNOT_MANAGE_PRODUCT_WITHOUT_VARIANT: "Le produit doit garder au moins une déclinaison.",
		ATTRIBUTE_CANNOT_BE_ASSIGNED: "Une option ne correspond pas à ce type de produit.",
	};
	return (error && messages[error.code]) ?? fallback;
}

const firstError = (...lists: (readonly MutationError[] | null | undefined)[]) =>
	lists.flatMap((list) => list ?? [])[0];

function rejected(
	session: StaffSession,
	action: string,
	number: number | null,
	message: string,
): ProductActionResult {
	audit("catalogue.action.rejected", { userId: session.identity.id, action, productNumber: number });
	return { ok: false, message };
}

function failed(session: StaffSession, action: string, number: number | null, step: string) {
	audit("catalogue.action.failed", { userId: session.identity.id, action, productNumber: number, step });
}

/* -------------------------------------------------------------- shared reads */

type Context = { channel: StoreChannel; type: ProductTypeDef };

async function loadContext(
	session: StaffSession,
	productTypeId: string,
): Promise<Context | ProductActionResult> {
	const [channel, types] = await Promise.all([readStoreChannel(session), readProductTypes(session)]);
	if (channel.status === "forbidden" || types.status === "forbidden") return FORBIDDEN;
	if (channel.status !== "ok" || types.status !== "ok") return SALEOR_DOWN;
	const type = types.data.find((entry) => entry.id === productTypeId);
	if (!type) return { ok: false, message: "Ce type de produit n'existe plus. Rechargez la page." };
	if (channel.data.warehouses.length === 0) {
		return {
			ok: false,
			message: "Aucun entrepôt n'est rattaché à la boutique : le stock ne peut pas être enregistré.",
		};
	}
	return { channel: channel.data, type };
}

async function loadProduct(
	session: StaffSession,
	number: number,
): Promise<ProductDetail | ProductActionResult> {
	const result = await readProduct(session, number);
	if (result.status === "forbidden") return FORBIDDEN;
	if (result.status !== "ok") return SALEOR_DOWN;
	return result.data ?? NOT_FOUND;
}

const isResult = (value: object): value is ProductActionResult => "ok" in value && "message" in value;

/* ------------------------------------------------------------- Saleor inputs */

function valueInput(
	attribute: AttributeDef | undefined,
	attributeId: string,
	valueId: string,
): AttributeValueInput {
	return attribute?.swatch
		? { id: attributeId, swatch: { id: valueId } }
		: { id: attributeId, dropdown: { id: valueId } };
}

function characteristicInputs(
	type: ProductTypeDef,
	values: readonly CleanCharacteristic[],
): AttributeValueInput[] {
	const byId = new Map(type.characteristics.map((attribute) => [attribute.id, attribute]));
	return values.map((entry): AttributeValueInput => {
		const attribute = byId.get(entry.attributeId);
		switch (entry.kind) {
			case "choice":
				if (!entry.valueId)
					return attribute?.swatch
						? { id: entry.attributeId, swatch: null }
						: { id: entry.attributeId, dropdown: null };
				return valueInput(attribute, entry.attributeId, entry.valueId);
			case "multi":
				return { id: entry.attributeId, multiselect: entry.valueIds.map((id) => ({ id })) };
			case "boolean":
				return { id: entry.attributeId, boolean: entry.value };
			case "text":
				return entry.value
					? { id: entry.attributeId, plainText: entry.value }
					: { id: entry.attributeId, values: [] };
			case "number":
				return { id: entry.attributeId, numeric: entry.value || null };
		}
	});
}

/**
 * Final references for new variants: the merchant's own (refused when Saleor already has
 * them), otherwise a proposal made unique across the whole catalogue.
 */
async function resolveSkus(
	session: StaffSession,
	productName: string,
	rows: readonly CleanNewVariant[],
	existingSkus: readonly string[],
): Promise<{ ok: true; skus: string[] } | { ok: false; result: ProductActionResult }> {
	const lookup = async (skus: string[]) => {
		if (skus.length === 0) return new Set<string>();
		const result = await session.saleor(ProductSkuLookupDocument, { variables: { skus } });
		if (!result.ok) return null;
		return new Set(
			(result.data.productVariants?.edges ?? []).flatMap(({ node }) => (node.sku ? [node.sku] : [])),
		);
	};
	const explicit = rows.flatMap((row) => (row.sku ? [row.sku] : []));
	const takenExplicit = await lookup(explicit);
	if (!takenExplicit) return { ok: false, result: SALEOR_DOWN };
	const fieldErrors: Record<string, string> = {};
	for (const row of rows) {
		if (row.sku && takenExplicit.has(row.sku))
			fieldErrors[`sku:${row.key}`] = "Référence déjà utilisée par un autre produit.";
	}
	if (Object.keys(fieldErrors).length > 0) {
		return { ok: false, result: { ok: false, message: "Vérifiez les champs signalés.", fieldErrors } };
	}

	// Proposals, made unique against Saleor: each round adds the references found taken.
	const reserved = new Set<string>([...existingSkus, ...explicit]);
	const proposals = rows.map((row) =>
		row.sku
			? null
			: suggestSku(
					productName,
					row.values.map((value) => value.name),
				),
	);
	let chosen: (string | null)[] | null = null;
	for (let round = 0; round < 8 && !chosen; round++) {
		const batch = new Set(reserved);
		const candidates = proposals.map((proposal) => {
			if (!proposal) return null;
			const sku = uniqueSku(proposal, batch);
			batch.add(sku);
			return sku;
		});
		const taken = await lookup(candidates.filter((sku): sku is string => Boolean(sku)));
		if (!taken) return { ok: false, result: SALEOR_DOWN };
		if (taken.size === 0) chosen = candidates;
		for (const sku of taken) reserved.add(sku);
	}
	if (!chosen) return { ok: false, result: SALEOR_DOWN };
	const final = chosen;
	return { ok: true, skus: rows.map((row, index) => row.sku ?? final[index]!) };
}

type StockTarget = {
	/** Null only when no row has stock (several warehouses, nothing to put in any of them). */
	warehouse: { id: string; name: string } | null;
	staff: { id: string; name: string };
	productName: string;
	/** Prefix of the « Stock initial » history entries' operation ids. */
	operation: string;
};

/**
 * Where the initial stock of new variants goes: the store channel's only warehouse, or the
 * one the merchant chose when there are several (never an arbitrary pick).
 */
export function initialStockTarget(
	session: StaffSession,
	context: Context,
	requested: unknown,
	rows: readonly CleanNewVariant[],
	productName: string,
): StockTarget | ProductActionResult {
	const warehouses = context.channel.warehouses;
	const staff = {
		id: session.identity.id,
		name: `${session.identity.firstName} ${session.identity.lastName}`.trim() || session.identity.email,
	};
	const operation = crypto.randomUUID();
	if (warehouses.length === 1) return { warehouse: warehouses[0]!, staff, productName, operation };
	if (!rows.some((row) => row.stock > 0)) return { warehouse: null, staff, productName, operation };
	const chosen = warehouses.find((warehouse) => warehouse.id === requested);
	if (!chosen)
		return {
			ok: false,
			message: "Choisissez l'entrepôt qui reçoit le stock initial.",
			fieldErrors: { warehouse: "Choisissez l'entrepôt." },
		};
	return { warehouse: chosen, staff, productName, operation };
}

function variantInputs(
	rows: readonly CleanNewVariant[],
	skus: readonly string[],
	context: Context,
	target: StockTarget,
): ProductVariantBulkCreateInput[] {
	const optionById = new Map(context.type.options.map((option) => [option.id, option]));
	const at = new Date().toISOString();
	return rows.map((row, index) => {
		const name = row.values
			.map((value) => value.name)
			.join(" / ")
			.slice(0, 255);
		// The initial stock is recorded in the adjustment history, in the same Saleor write.
		const history =
			target.warehouse && row.stock > 0
				? [
						{
							key: STOCK_HISTORY_KEY,
							value: appendHistory(null, {
								v: 1,
								id: `${target.operation}-${index}`,
								at,
								type: "initial",
								reason: "creation",
								warehouse: target.warehouse,
								product: target.productName,
								variant: name,
								before: 0,
								after: row.stock,
								staff: target.staff,
							}),
						},
					]
				: undefined;
		return {
			attributes: row.values.map((value) =>
				valueInput(optionById.get(value.attributeId), value.attributeId, value.valueId),
			),
			sku: skus[index],
			name,
			trackInventory: true,
			channelListings: [{ channelId: context.channel.id, price: row.price }],
			stocks: target.warehouse ? [{ warehouse: target.warehouse.id, quantity: row.stock }] : [],
			...(history ? { privateMetadata: history } : {}),
		};
	});
}

async function deleteQuietly(session: StaffSession, id: string): Promise<boolean> {
	const result = await session.saleor(StudioProductDeleteDocument, { variables: { id } });
	return result.ok && (result.data.productDelete?.errors.length ?? 1) === 0;
}

/* ------------------------------------------------------------------- create */

/**
 * New product, always a draft. Three Saleor steps (product, store listing, variants with
 * prices and initial stock); if a later step fails, the brand-new draft is removed so
 * nothing half-made is left behind — and the merchant is told exactly what happened.
 */
export async function createProduct(session: StaffSession, raw: unknown): Promise<ProductActionResult> {
	const input = (raw ?? {}) as { productTypeId?: unknown; requestId?: unknown };
	const productTypeId = typeof input.productTypeId === "string" ? input.productTypeId.slice(0, 200) : "";
	const requestId = typeof input.requestId === "string" ? input.requestId.slice(0, 64) : null;
	return onceForRequest(requestId ? `product-create:${session.identity.id}:${requestId}` : null, async () => {
		const context = await loadContext(session, productTypeId);
		if (isResult(context)) return context;
		const check = checkProductForm(raw, context.type, {
			currency: context.channel.currency,
			existing: [],
			creating: true,
		});
		if (!check.ok) return check;
		const form = check.data;
		const skus = await resolveSkus(session, form.name, form.created, []);
		if (!skus.ok) return skus.result;
		const target = initialStockTarget(
			session,
			context,
			(raw as { warehouseId?: unknown }).warehouseId,
			form.created,
			form.name,
		);
		if (isResult(target)) return target;

		const created = await session.saleor(StudioProductCreateDocument, {
			variables: {
				input: {
					productType: context.type.id,
					name: form.name,
					description: textToRichText(form.description),
					category: form.categoryId,
					collections: form.collectionIds,
					attributes: characteristicInputs(context.type, form.characteristics),
				},
			},
		});
		if (!created.ok) return created.error.kind === "forbidden" ? FORBIDDEN : SALEOR_DOWN;
		const createErrors = created.data.productCreate?.errors ?? [];
		const productId = created.data.productCreate?.product?.id;
		if (createErrors.length > 0 || !productId) {
			const error = createErrors[0];
			const field = error?.field === "category" ? "category" : error?.field === "name" ? "name" : null;
			return {
				ok: false,
				message: describe(error, "Le produit a été refusé. Rien n'a été créé."),
				...(field ? { fieldErrors: { [field]: describe(error, "Valeur refusée.") } } : {}),
			};
		}
		const number = productNumberFromId(productId);

		const undo = async (step: string, reason: string): Promise<ProductActionResult> => {
			failed(session, "create", number, step);
			const removed = await deleteQuietly(session, productId);
			return removed
				? { ok: false, message: `${reason} Rien n'a été créé ; vous pouvez réessayer.` }
				: {
						ok: false,
						number: number ?? undefined,
						message: `${reason} Le brouillon incomplet n'a pas pu être retiré : ouvrez-le pour le compléter ou le supprimer.`,
					};
		};

		const listing = await session.saleor(StudioProductChannelListingUpdateDocument, {
			variables: {
				id: productId,
				input: {
					updateChannels: [
						{
							channelId: context.channel.id,
							isPublished: false,
							visibleInListings: true,
							isAvailableForPurchase: false,
						},
					],
				},
			},
		});
		if (!listing.ok || (listing.data.productChannelListingUpdate?.errors.length ?? 1) > 0) {
			return undo("listing", "Le produit n'a pas pu être rattaché à la boutique.");
		}

		const variants = await session.saleor(StudioVariantBulkCreateDocument, {
			variables: { product: productId, variants: variantInputs(form.created, skus.skus, context, target) },
		});
		const bulk = variants.ok ? variants.data.productVariantBulkCreate : null;
		const variantError = bulk
			? firstError(bulk.errors, ...bulk.results.map((entry) => entry.errors))
			: undefined;
		if (!bulk || variantError || bulk.count !== form.created.length) {
			return undo(
				"variants",
				`Les déclinaisons n'ont pas pu être créées (${describe(variantError, "elles ont été refusées")}).`,
			);
		}

		audit("catalogue.product.created", {
			userId: session.identity.id,
			productNumber: number,
			variants: bulk.count,
		});
		return {
			ok: true,
			number: number ?? undefined,
			message: "Brouillon créé. Il n'est pas encore visible sur la boutique.",
		};
	});
}

/* --------------------------------------------------------------------- update */

/**
 * Saves the editor: product information, collections, prices of existing variants and new
 * variants. Existing variants keep their id, reference and stock; none is ever removed
 * here. Steps run in order and stop at the first failure, which is reported with what was
 * already saved (never a success when only part of it went through).
 */
export async function updateProduct(
	session: StaffSession,
	number: number,
	raw: unknown,
): Promise<ProductActionResult> {
	const requestId =
		typeof (raw as { requestId?: unknown })?.requestId === "string"
			? (raw as { requestId: string }).requestId.slice(0, 64)
			: null;
	return onceForRequest(requestId ? `product-update:${session.identity.id}:${requestId}` : null, () =>
		withLock(productIdFromNumber(number), async () => {
			const product = await loadProduct(session, number);
			if (isResult(product)) return product;
			const context = await loadContext(session, product.productType.id);
			if (isResult(context)) return context;
			const check = checkProductForm(raw, context.type, {
				currency: context.channel.currency,
				existing: product.variants.map((variant) => ({
					id: variant.id,
					values: variant.values,
					price: variant.price,
					sku: variant.sku,
				})),
				creating: false,
			});
			if (!check.ok) return check;
			const form = check.data;
			const done: string[] = [];
			const stop = (step: string, what: string): ProductActionResult => {
				failed(session, "update", number, step);
				return {
					ok: false,
					message: `${done.length > 0 ? `Enregistré : ${done.join(", ")}. ` : "Rien n'a été modifié. "}Non enregistré : ${what}. Rechargez la page pour vérifier avant de réessayer.`,
				};
			};

			let skus: string[] = [];
			if (form.created.length > 0) {
				const resolved = await resolveSkus(
					session,
					form.name,
					form.created,
					product.variants.flatMap((variant) => (variant.sku ? [variant.sku] : [])),
				);
				if (!resolved.ok) return resolved.result;
				skus = resolved.skus;
			}
			const target = initialStockTarget(
				session,
				context,
				(raw as { warehouseId?: unknown }).warehouseId,
				form.created,
				form.name,
			);
			if (isResult(target)) return target;

			// 1. Product information.
			const updated = await session.saleor(StudioProductUpdateDocument, {
				variables: {
					id: product.id,
					input: {
						name: form.name,
						category: form.categoryId,
						...(form.descriptionChanged ? { description: textToRichText(form.description) } : {}),
						...(form.characteristics.length > 0
							? { attributes: characteristicInputs(context.type, form.characteristics) }
							: {}),
					},
				},
			});
			const updateError = updated.ok ? firstError(updated.data.productUpdate?.errors) : undefined;
			if (!updated.ok || updateError)
				return stop(
					"product",
					`les informations du produit (${describe(updateError, "enregistrement refusé")})`,
				);
			done.push("les informations");

			// 2. Collections (differences only).
			const before = new Set(product.collectionIds);
			const after = new Set(form.collectionIds);
			for (const id of form.collectionIds.filter((collection) => !before.has(collection))) {
				const added = await session.saleor(StudioCollectionAddProductsDocument, {
					variables: { collection: id, products: [product.id] },
				});
				if (!added.ok || (added.data.collectionAddProducts?.errors.length ?? 1) > 0)
					return stop("collections", "les collections");
			}
			for (const id of product.collectionIds.filter((collection) => !after.has(collection))) {
				const removed = await session.saleor(StudioCollectionRemoveProductsDocument, {
					variables: { collection: id, products: [product.id] },
				});
				if (!removed.ok || (removed.data.collectionRemoveProducts?.errors.length ?? 1) > 0)
					return stop("collections", "les collections");
			}
			if (before.size !== after.size || [...after].some((id) => !before.has(id)))
				done.push("les collections");

			// 3. Prices of existing variants (only those that changed).
			if (form.prices.length > 0) {
				const byId = new Map(product.variants.map((variant) => [variant.id, variant]));
				const prices = await session.saleor(StudioVariantBulkUpdateDocument, {
					variables: {
						product: product.id,
						variants: form.prices.map(({ id, price }) => {
							const listingId = byId.get(id)?.listingId;
							return {
								id,
								channelListings: listingId
									? { update: [{ channelListing: listingId, price }] }
									: { create: [{ channelId: context.channel.id, price }] },
							};
						}),
					},
				});
				const bulk = prices.ok ? prices.data.productVariantBulkUpdate : null;
				const priceError = bulk
					? firstError(bulk.errors, ...bulk.results.map((entry) => entry.errors))
					: undefined;
				if (!bulk || priceError)
					return stop("prices", `les nouveaux prix (${describe(priceError, "enregistrement refusé")})`);
				done.push(form.prices.length > 1 ? "les nouveaux prix" : "le nouveau prix");
			}

			// 4. New variants, with their price and initial stock.
			let warning: string | undefined;
			if (form.created.length > 0) {
				const variants = await session.saleor(StudioVariantBulkCreateDocument, {
					variables: { product: product.id, variants: variantInputs(form.created, skus, context, target) },
				});
				const bulk = variants.ok ? variants.data.productVariantBulkCreate : null;
				const variantError = bulk
					? firstError(bulk.errors, ...bulk.results.map((entry) => entry.errors))
					: undefined;
				if (!bulk || variantError || bulk.count !== form.created.length) {
					return stop(
						"variants",
						`les nouvelles déclinaisons (${describe(variantError, "enregistrement refusé")})`,
					);
				}
				done.push(bulk.count > 1 ? `${bulk.count} nouvelles déclinaisons` : "1 nouvelle déclinaison");

				// Photos already linked to a colour follow the new variants of that colour.
				const colour = context.type.colourOptionId;
				if (colour) {
					const created = bulk.results.map((entry, index) => ({
						id: entry.productVariant?.id,
						valueId: form.created[index]?.values.find((value) => value.attributeId === colour)?.valueId,
					}));
					let missed = 0;
					for (const media of product.media) {
						const association = mediaAssociation(media.id, product.variants, colour);
						if (association.kind !== "colour") continue;
						for (const variant of created) {
							if (!variant.id || variant.valueId !== association.valueId) continue;
							const assigned = await session.saleor(StudioVariantMediaAssignDocument, {
								variables: { variant: variant.id, media: media.id },
							});
							if (!assigned.ok || (assigned.data.variantMediaAssign?.errors.length ?? 1) > 0) missed++;
						}
					}
					if (missed > 0)
						warning =
							"Certaines photos n'ont pas pu être associées aux nouvelles déclinaisons : vérifiez-les dans « Photos ».";
				}
			}

			audit("catalogue.product.updated", {
				userId: session.identity.id,
				productNumber: number,
				prices: form.prices.length,
				newVariants: form.created.length,
			});
			return warning
				? { ok: true, message: "Modifications enregistrées.", warning }
				: { ok: true, message: "Modifications enregistrées." };
		}),
	);
}

/* ---------------------------------------------------------------- publication */

export async function setPublication(
	session: StaffSession,
	number: number,
	publish: boolean,
): Promise<ProductActionResult> {
	return withLock(productIdFromNumber(number), async () => {
		const product = await loadProduct(session, number);
		if (isResult(product)) return product;
		const channel = await readStoreChannel(session);
		if (channel.status !== "ok") return SALEOR_DOWN;
		if (publish) {
			if (product.publication === "publie") return { ok: true, message: "Le produit est déjà publié." };
			if (!product.category)
				return rejected(session, "publish", number, "Choisissez une catégorie avant de publier.");
			if (product.variants.length === 0 || product.variants.every((variant) => variant.price === null)) {
				return rejected(session, "publish", number, "Indiquez un prix de vente avant de publier.");
			}
			if (product.variants.some((variant) => variant.price === null)) {
				return rejected(
					session,
					"publish",
					number,
					"Chaque déclinaison doit avoir un prix avant la publication.",
				);
			}
		} else if (!product.listingPublished) {
			return { ok: true, message: "Le produit est déjà en brouillon." };
		}
		const result = await session.saleor(StudioProductChannelListingUpdateDocument, {
			variables: {
				id: product.id,
				input: {
					updateChannels: [
						publish
							? {
									channelId: channel.data.id,
									isPublished: true,
									visibleInListings: true,
									isAvailableForPurchase: true,
								}
							: { channelId: channel.data.id, isPublished: false, isAvailableForPurchase: false },
					],
				},
			},
		});
		const error = result.ok ? firstError(result.data.productChannelListingUpdate?.errors) : undefined;
		if (!result.ok || error) {
			failed(session, publish ? "publish" : "unpublish", number, "listing");
			return {
				ok: false,
				message: describe(error, "L'opération n'a pas été confirmée. Rechargez la page pour vérifier."),
			};
		}
		audit(publish ? "catalogue.product.published" : "catalogue.product.unpublished", {
			userId: session.identity.id,
			productNumber: number,
		});
		// Unpublishing stays allowed; the merchant is told when the homepage loses a pick.
		const onHomepage =
			!publish &&
			homepageProductReferences(product.id, (await readHomepageSettings(session)) ?? { revision: null })
				.length > 0;
		return {
			ok: true,
			message: publish
				? "Produit publié : il est visible sur la boutique."
				: onHomepage
					? "Produit repassé en brouillon. Il était choisi dans « À découvrir » (Ma vitrine) : il n'y apparaît plus, sans être remplacé."
					: "Produit repassé en brouillon : il n'est plus visible sur la boutique.",
		};
	});
}

/* ------------------------------------------------------------------ duplicate */

/**
 * Copy as a new draft: same type, description (formatting kept), category, collections,
 * characteristics, options and prices; new references; zero stock; no photos.
 */
export async function duplicateProduct(
	session: StaffSession,
	number: number,
	requestId: string | null,
): Promise<ProductActionResult> {
	return onceForRequest(
		requestId ? `product-duplicate:${session.identity.id}:${requestId}` : null,
		async () => {
			const source = await loadProduct(session, number);
			if (isResult(source)) return source;
			const context = await loadContext(session, source.productType.id);
			if (isResult(context)) return context;
			if (!source.category)
				return rejected(
					session,
					"duplicate",
					number,
					"Le produit d'origine n'a pas de catégorie : complétez-le avant de le dupliquer.",
				);

			const name = `${source.name} (copie)`.slice(0, LIMITS.name);
			const optionIds = new Set(context.type.options.map((option) => option.id));
			const rows: CleanNewVariant[] = source.variants.map((variant, index) => ({
				key: String(index),
				values: variant.values.filter((value) => optionIds.has(value.attributeId)),
				price: variant.price ?? 0,
				stock: 0,
				sku: null,
			}));
			if (rows.length === 0 || rows.some((row) => row.price <= 0)) {
				return rejected(
					session,
					"duplicate",
					number,
					"Chaque déclinaison doit avoir un prix pour être dupliquée.",
				);
			}
			if (new Set(rows.map((row) => combinationKey(row.values))).size !== rows.length) {
				return rejected(
					session,
					"duplicate",
					number,
					"Les déclinaisons de ce produit ne peuvent pas être recopiées à l'identique.",
				);
			}
			const characteristics: CleanCharacteristic[] = context.type.characteristics.flatMap(
				(attribute): CleanCharacteristic[] => {
					const value = source.characteristics[attribute.id];
					if (!value) return [];
					switch (attribute.kind) {
						case "choice":
							return value.valueIds[0]
								? [{ attributeId: attribute.id, kind: "choice", valueId: value.valueIds[0] }]
								: [];
						case "multi":
							return value.valueIds.length
								? [{ attributeId: attribute.id, kind: "multi", valueIds: value.valueIds }]
								: [];
						case "boolean":
							return value.bool === null
								? []
								: [{ attributeId: attribute.id, kind: "boolean", value: value.bool }];
						case "text":
						case "number":
							return value.text
								? [{ attributeId: attribute.id, kind: attribute.kind, value: value.text }]
								: [];
					}
				},
			);
			const skus = await resolveSkus(session, name, rows, []);
			if (!skus.ok) return skus.result;
			// A copy starts with zero stock: no warehouse choice is needed.
			const target = initialStockTarget(session, context, null, rows, name);
			if (isResult(target)) return target;

			const created = await session.saleor(StudioProductCreateDocument, {
				variables: {
					input: {
						productType: context.type.id,
						name,
						description: source.descriptionRaw,
						category: source.category.id,
						collections: source.collectionIds,
						attributes: characteristicInputs(context.type, characteristics),
					},
				},
			});
			const productId = created.ok ? created.data.productCreate?.product?.id : undefined;
			if (!created.ok || !productId || (created.data.productCreate?.errors.length ?? 0) > 0) {
				failed(session, "duplicate", number, "product");
				return {
					ok: false,
					message: describe(
						created.ok ? created.data.productCreate?.errors[0] : undefined,
						"La copie a été refusée. Rien n'a été créé.",
					),
				};
			}
			const copyNumber = productNumberFromId(productId);
			const undo = async (step: string): Promise<ProductActionResult> => {
				failed(session, "duplicate", number, step);
				return (await deleteQuietly(session, productId))
					? {
							ok: false,
							message: "La copie n'a pas pu être terminée. Rien n'a été créé ; vous pouvez réessayer.",
						}
					: {
							ok: false,
							number: copyNumber ?? undefined,
							message:
								"La copie est incomplète et n'a pas pu être retirée : ouvrez-la pour la compléter ou la supprimer.",
						};
			};
			const listing = await session.saleor(StudioProductChannelListingUpdateDocument, {
				variables: {
					id: productId,
					input: {
						updateChannels: [
							{
								channelId: context.channel.id,
								isPublished: false,
								visibleInListings: true,
								isAvailableForPurchase: false,
							},
						],
					},
				},
			});
			if (!listing.ok || (listing.data.productChannelListingUpdate?.errors.length ?? 1) > 0)
				return undo("listing");
			const variants = await session.saleor(StudioVariantBulkCreateDocument, {
				variables: { product: productId, variants: variantInputs(rows, skus.skus, context, target) },
			});
			const bulk = variants.ok ? variants.data.productVariantBulkCreate : null;
			if (
				!bulk ||
				firstError(bulk.errors, ...bulk.results.map((entry) => entry.errors)) ||
				bulk.count !== rows.length
			)
				return undo("variants");

			audit("catalogue.product.duplicated", {
				userId: session.identity.id,
				productNumber: number,
				copyNumber,
			});
			return {
				ok: true,
				number: copyNumber ?? undefined,
				message: "Copie créée en brouillon, avec un stock à zéro. Ajoutez ses photos avant de la publier.",
			};
		},
	);
}

/* -------------------------------------------------------------------- delete */

/** Orders whose lines carry one of these references (exact match on the line's SKU). */
async function ordersMentioning(
	session: StaffSession,
	skus: readonly string[],
	variantIds: ReadonlySet<string>,
): Promise<number | null> {
	const orders = new Set<string>();
	for (const sku of skus) {
		const result = await session.saleor(ProductOrderLookupDocument, { variables: { search: sku } });
		if (!result.ok) return null;
		for (const { node } of result.data.orders?.edges ?? []) {
			if (
				node.lines.some(
					(line) => line.productSku === sku || (line.variant && variantIds.has(line.variant.id)),
				)
			) {
				orders.add(node.id);
			}
		}
	}
	return orders.size;
}

async function allocationsOf(session: StaffSession, productId: string) {
	const result = await session.saleor(ProductAllocationsDocument, { variables: { id: productId } });
	if (!result.ok || !result.data.product) return null;
	return (result.data.product.variants ?? []).map((variant) => ({
		id: variant.id,
		sku: variant.sku ?? null,
		allocated: (variant.stocks ?? []).reduce((sum, stock) => sum + stock.quantityAllocated, 0),
	}));
}

export async function deleteProduct(session: StaffSession, number: number): Promise<ProductActionResult> {
	return withLock(productIdFromNumber(number), async () => {
		const product = await loadProduct(session, number);
		if (isResult(product)) return product;
		// Read just before deleting (never trust a disabled button): « Ma vitrine » references.
		const homepage = await readHomepageSettings(session);
		if (!homepage) return SALEOR_DOWN;
		if (homepageProductReferences(product.id, homepage).length > 0)
			return rejected(
				session,
				"delete",
				number,
				"Ce produit est mis en avant sur la page d'accueil (« À découvrir »). Retirez-le d'abord dans Ma vitrine → À découvrir, puis supprimez-le.",
			);
		const variants = await allocationsOf(session, product.id);
		if (!variants) return SALEOR_DOWN;
		const skus = variants.flatMap((variant) => (variant.sku ? [variant.sku] : []));
		const orderCount = await ordersMentioning(session, skus, new Set(variants.map((variant) => variant.id)));
		if (orderCount === null) return SALEOR_DOWN;
		const blocker = deletionBlocker({
			published: product.listingPublished,
			allocated: variants.reduce((sum, variant) => sum + variant.allocated, 0),
			variantsWithoutSku: variants.filter((variant) => !variant.sku).length,
			orderCount,
		});
		if (blocker) return rejected(session, "delete", number, blocker);
		const result = await session.saleor(StudioProductDeleteDocument, { variables: { id: product.id } });
		const error = result.ok ? firstError(result.data.productDelete?.errors) : undefined;
		if (!result.ok || error) {
			failed(session, "delete", number, "delete");
			return {
				ok: false,
				message: describe(error, "La suppression n'a pas été confirmée. Rechargez la page pour vérifier."),
			};
		}
		audit("catalogue.product.deleted", {
			userId: session.identity.id,
			productNumber: number,
			variants: variants.length,
		});
		return { ok: true, message: "Produit supprimé." };
	});
}

export async function deleteVariant(
	session: StaffSession,
	number: number,
	variantId: string,
): Promise<ProductActionResult> {
	return withLock(productIdFromNumber(number), async () => {
		const product = await loadProduct(session, number);
		if (isResult(product)) return product;
		if (!product.variants.some((variant) => variant.id === variantId)) {
			return rejected(session, "delete-variant", number, "Cette déclinaison n'appartient pas au produit.");
		}
		const variants = await allocationsOf(session, product.id);
		const target = variants?.find((variant) => variant.id === variantId);
		if (!variants || !target) return SALEOR_DOWN;
		const orderCount = target.sku ? await ordersMentioning(session, [target.sku], new Set([target.id])) : 0;
		if (orderCount === null) return SALEOR_DOWN;
		const blocker = variantDeletionBlocker({
			allocated: target.allocated,
			orderCount,
			hasSku: Boolean(target.sku),
			lastVariant: variants.length <= 1,
		});
		if (blocker) return rejected(session, "delete-variant", number, blocker);
		const result = await session.saleor(StudioVariantDeleteDocument, { variables: { id: variantId } });
		const error = result.ok ? firstError(result.data.productVariantDelete?.errors) : undefined;
		if (!result.ok || error) {
			failed(session, "delete-variant", number, "delete");
			return {
				ok: false,
				message: describe(error, "La suppression n'a pas été confirmée. Rechargez la page pour vérifier."),
			};
		}
		audit("catalogue.variant.deleted", { userId: session.identity.id, productNumber: number });
		return { ok: true, message: "Déclinaison supprimée." };
	});
}

/* --------------------------------------------------------------------- media */

export const MAX_PHOTO_BYTES = 8 * 1024 * 1024;
export const MAX_PHOTOS = 20;

/** The file's real format from its first bytes (never from its name or declared type). */
export function sniffImage(bytes: Uint8Array): "jpeg" | "png" | "webp" | null {
	if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "jpeg";
	if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "png";
	const ascii = (from: number, to: number) => String.fromCharCode(...bytes.slice(from, to));
	if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return "webp";
	return null;
}

export async function uploadPhoto(
	session: StaffSession,
	number: number,
	file: unknown,
): Promise<ProductActionResult> {
	if (!(file instanceof Blob) || file.size === 0) return { ok: false, message: "Choisissez une photo." };
	if (file.size > MAX_PHOTO_BYTES) return { ok: false, message: "Photo trop lourde (8 Mo au maximum)." };
	const bytes = new Uint8Array(await file.arrayBuffer());
	const format = sniffImage(bytes);
	if (!format) return { ok: false, message: "Format de photo non accepté : utilisez JPEG, PNG ou WebP." };
	return withLock(productIdFromNumber(number), async () => {
		const product = await loadProduct(session, number);
		if (isResult(product)) return product;
		if (product.media.length >= MAX_PHOTOS)
			return { ok: false, message: `${MAX_PHOTOS} photos au maximum par produit.` };
		const type = { jpeg: "image/jpeg", png: "image/png", webp: "image/webp" }[format];
		const result = await session.saleor(StudioProductMediaCreateDocument, {
			variables: { product: product.id, image: null, alt: product.name.slice(0, 250) },
			uploads: {
				image: { file: new Blob([bytes], { type }), filename: `photo.${format === "jpeg" ? "jpg" : format}` },
			},
		});
		const error = result.ok ? firstError(result.data.productMediaCreate?.errors) : undefined;
		if (!result.ok || error || !result.data.productMediaCreate?.media) {
			failed(session, "photo-upload", number, "upload");
			return { ok: false, message: describe(error, "La photo n'a pas pu être enregistrée. Réessayez.") };
		}
		audit("catalogue.media.changed", { userId: session.identity.id, productNumber: number, change: "added" });
		return { ok: true, message: "Photo ajoutée.", mediaId: result.data.productMediaCreate.media.id };
	});
}

export async function deletePhoto(
	session: StaffSession,
	number: number,
	mediaId: string,
): Promise<ProductActionResult> {
	return withLock(productIdFromNumber(number), async () => {
		const product = await loadProduct(session, number);
		if (isResult(product)) return product;
		if (!product.media.some((media) => media.id === mediaId)) {
			return rejected(session, "photo-delete", number, "Cette photo n'appartient pas au produit.");
		}
		const result = await session.saleor(StudioProductMediaDeleteDocument, { variables: { id: mediaId } });
		const error = result.ok ? firstError(result.data.productMediaDelete?.errors) : undefined;
		if (!result.ok || error)
			return { ok: false, message: describe(error, "La photo n'a pas pu être retirée. Réessayez.") };
		audit("catalogue.media.changed", {
			userId: session.identity.id,
			productNumber: number,
			change: "removed",
		});
		return { ok: true, message: "Photo retirée." };
	});
}

/** New photo order; the first photo is the main one (Saleor's thumbnail). */
export async function reorderPhotos(
	session: StaffSession,
	number: number,
	mediaIds: readonly string[],
): Promise<ProductActionResult> {
	return withLock(productIdFromNumber(number), async () => {
		const product = await loadProduct(session, number);
		if (isResult(product)) return product;
		const current = product.media.map((media) => media.id);
		const sameSet =
			mediaIds.length === current.length &&
			new Set(mediaIds).size === current.length &&
			mediaIds.every((id) => current.includes(id));
		if (!sameSet) return { ok: false, message: "Les photos ont changé entre-temps. Rechargez la page." };
		const result = await session.saleor(StudioProductMediaReorderDocument, {
			variables: { product: product.id, media: [...mediaIds] },
		});
		const error = result.ok ? firstError(result.data.productMediaReorder?.errors) : undefined;
		if (!result.ok || error)
			return {
				ok: false,
				message: describe(error, "Le nouvel ordre n'a pas pu être enregistré. Réessayez."),
			};
		audit("catalogue.media.changed", {
			userId: session.identity.id,
			productNumber: number,
			change: "reordered",
		});
		return { ok: true, message: "Ordre des photos enregistré." };
	});
}

/**
 * Links a photo to one colour (shown when a shopper picks that colour) or to all
 * variants (`valueId` empty). Every variant of that colour gets the photo, the others lose
 * it; if Saleor stops part-way, the merchant is told the link is incomplete.
 */
export async function setPhotoColour(
	session: StaffSession,
	number: number,
	mediaId: string,
	valueId: string,
): Promise<ProductActionResult> {
	return withLock(productIdFromNumber(number), async () => {
		const product = await loadProduct(session, number);
		if (isResult(product)) return product;
		if (!product.media.some((media) => media.id === mediaId)) {
			return rejected(session, "photo-colour", number, "Cette photo n'appartient pas au produit.");
		}
		const types = await readProductTypes(session);
		if (types.status !== "ok") return SALEOR_DOWN;
		const colour = types.data.find((type) => type.id === product.productType.id)?.colourOptionId;
		if (!colour) return { ok: false, message: "Ce produit n'a pas d'option de couleur." };
		if (
			valueId &&
			!product.variants.some((variant) =>
				variant.values.some((value) => value.attributeId === colour && value.valueId === valueId),
			)
		) {
			return { ok: false, message: "Aucune déclinaison n'a cette couleur." };
		}
		let changed = 0;
		for (const variant of product.variants) {
			const wanted =
				Boolean(valueId) &&
				variant.values.some((value) => value.attributeId === colour && value.valueId === valueId);
			const has = variant.mediaIds.includes(mediaId);
			if (wanted === has) continue;
			const result = wanted
				? await session.saleor(StudioVariantMediaAssignDocument, {
						variables: { variant: variant.id, media: mediaId },
					})
				: await session.saleor(StudioVariantMediaUnassignDocument, {
						variables: { variant: variant.id, media: mediaId },
					});
			const errors = result.ok
				? wanted
					? (result.data as { variantMediaAssign?: { errors: MutationError[] } | null }).variantMediaAssign
							?.errors
					: (result.data as { variantMediaUnassign?: { errors: MutationError[] } | null })
							.variantMediaUnassign?.errors
				: undefined;
			if (!result.ok || (errors?.length ?? 1) > 0) {
				failed(session, "photo-colour", number, "assign");
				return {
					ok: false,
					message: `${changed > 0 ? "Association incomplète : " : ""}la photo n'a pas pu être associée à toutes les déclinaisons. Rechargez la page puis réessayez.`,
				};
			}
			changed++;
		}
		audit("catalogue.media.changed", {
			userId: session.identity.id,
			productNumber: number,
			change: "colour",
		});
		return {
			ok: true,
			message: valueId ? "Photo associée à la couleur." : "Photo affichée pour toutes les couleurs.",
		};
	});
}
