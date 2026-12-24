import "server-only";

import {
	StudioCategoryCreateDocument,
	StudioCategoryDeleteDocument,
	StudioCategoryImageRemoveDocument,
	StudioCategoryImageSetDocument,
	StudioCategoryUpdateDocument,
	StudioProductSetCategoryDocument,
} from "@studio/gql/graphql";
import type { StaffSession } from "@studio/lib/auth/session";
import { audit } from "@studio/lib/audit";
import { idFromNumber, numberFromId } from "@studio/lib/catalogue/ids";
import { readImageUpload } from "@studio/lib/catalogue/image";
import { onceForRequest, withLock } from "@studio/lib/orders/lock";
import { textToRichText } from "@studio/lib/products/rules";
import { readProtectedReferences } from "@studio/lib/services/catalogue-references";
import { readCategoryDetail, readCategoryTree, type CategoryDetail } from "@studio/lib/services/categories";
import { categoryDeletionBlockers, checkCategoryForm, planProductMove, walkTree } from "./rules";

export type CategoryActionResult =
	| { ok: true; message: string; number?: number; moved?: string[] }
	| {
			ok: false;
			message: string;
			fieldErrors?: Record<string, string>;
			/** Partial move: products moved and products still to move (kept selected). */
			moved?: string[];
			failed?: string[];
			blockers?: string[];
	  };

const SALEOR_DOWN: CategoryActionResult = {
	ok: false,
	message: "Le service est momentanément indisponible. Rien n'a été modifié ; réessayez.",
};
const NOT_FOUND: CategoryActionResult = { ok: false, message: "Catégorie introuvable." };
const FORBIDDEN: CategoryActionResult = { ok: false, message: "Votre compte n'a pas accès aux catégories." };

type MutationError = { code: string; field?: string | null };

function describe(error: MutationError | undefined, fallback: string): string {
	const messages: Record<string, string> = {
		UNIQUE: "Ce nom est déjà utilisé par une autre catégorie.",
		REQUIRED: "Une information obligatoire manque.",
		NOT_FOUND: "Un élément choisi n'existe plus. Rechargez la page.",
		INVALID: "Une valeur n'est pas acceptée.",
		UNSUPPORTED_MIME_TYPE: "Format d'image non accepté (JPEG, PNG ou WebP).",
		INVALID_FILE_TYPE: "Format d'image non accepté (JPEG, PNG ou WebP).",
		FILE_SIZE_LIMIT_EXCEEDED: "Image trop lourde.",
	};
	return (error && messages[error.code]) ?? fallback;
}

const rejected = (session: StaffSession, action: string, number: number | null, message: string) => {
	audit("catalogue.action.rejected", { userId: session.identity.id, action, categoryNumber: number });
	return { ok: false as const, message };
};
const failed = (session: StaffSession, action: string, number: number | null, step: string) =>
	audit("catalogue.action.failed", { userId: session.identity.id, action, categoryNumber: number, step });

async function load(session: StaffSession, number: number): Promise<CategoryDetail | CategoryActionResult> {
	const result = await readCategoryDetail(session, number);
	if (result.status === "forbidden") return FORBIDDEN;
	if (result.status !== "ok") return SALEOR_DOWN;
	return result.data ?? NOT_FOUND;
}
const isResult = (value: object): value is CategoryActionResult => "ok" in value && "message" in value;

/* --------------------------------------------------------------------- create */

/**
 * New category, optionally under a parent and with its image, in one Saleor mutation (so
 * there is no half-created category). The parent cannot be changed afterwards.
 */
export async function createCategory(
	session: StaffSession,
	raw: unknown,
	imageFile: unknown,
): Promise<CategoryActionResult> {
	const form = checkCategoryForm(raw, "create");
	if (!form.ok) return { ok: false, message: "Vérifiez les champs signalés.", fieldErrors: form.fieldErrors };
	const value = form.value;
	let image: { file: Blob; filename: string } | null = null;
	if (imageFile) {
		const checked = await readImageUpload(imageFile);
		if (!checked.ok) return { ok: false, message: checked.message, fieldErrors: { image: checked.message } };
		image = checked.image;
	}
	return onceForRequest(value.requestId, async () => {
		if (value.parentId) {
			const tree = await readCategoryTree(session);
			if (tree.status === "forbidden") return FORBIDDEN;
			if (tree.status !== "ok") return SALEOR_DOWN;
			if (![...walkTree(tree.data)].some((node) => node.id === value.parentId))
				return rejected(
					session,
					"category-create",
					null,
					"La catégorie parente n'existe plus. Rechargez la page.",
				);
		}
		const result = await session.saleor(StudioCategoryCreateDocument, {
			variables: {
				name: value.name,
				description: textToRichText(value.description),
				parent: value.parentId,
				image: null,
				imageAlt: image ? value.name.slice(0, 250) : null,
			},
			...(image ? { uploads: { image } } : {}),
		});
		const error = result.ok ? result.data.categoryCreate?.errors[0] : undefined;
		const id = result.ok ? result.data.categoryCreate?.category?.id : undefined;
		const number = id ? numberFromId("Category", id) : null;
		if (!result.ok || error || number === null) {
			failed(session, "category-create", null, "create");
			return {
				ok: false,
				message: describe(error, "La catégorie n'a pas pu être créée. Vérifiez la liste avant de réessayer."),
			};
		}
		audit("catalogue.category.created", {
			userId: session.identity.id,
			categoryNumber: number,
			parent: value.parentId ? numberFromId("Category", value.parentId) : null,
			image: Boolean(image),
		});
		return { ok: true, message: "Catégorie créée.", number };
	});
}

/* --------------------------------------------------------------------- update */

/** Name and description. The slug (storefront address) and the parent stay as they are. */
export async function updateCategory(
	session: StaffSession,
	number: number,
	raw: unknown,
): Promise<CategoryActionResult> {
	const form = checkCategoryForm(raw, "update");
	if (!form.ok) return { ok: false, message: "Vérifiez les champs signalés.", fieldErrors: form.fieldErrors };
	const value = form.value;
	return withLock(idFromNumber("Category", number), async () => {
		const category = await load(session, number);
		if (isResult(category)) return category;
		const input: { name?: string; description?: string | null } = {};
		if (value.name !== category.name) input.name = value.name;
		if (value.descriptionChanged && value.description !== category.description)
			input.description = textToRichText(value.description);
		if (Object.keys(input).length === 0) return { ok: true, message: "Aucune modification à enregistrer." };
		const result = await session.saleor(StudioCategoryUpdateDocument, {
			variables: { id: category.id, input },
		});
		const error = result.ok ? result.data.categoryUpdate?.errors[0] : undefined;
		if (!result.ok || error) {
			failed(session, "category-update", number, "update");
			return { ok: false, message: describe(error, "Les modifications n'ont pas pu être enregistrées.") };
		}
		audit("catalogue.category.updated", {
			userId: session.identity.id,
			categoryNumber: number,
			fields: Object.keys(input),
		});
		return { ok: true, message: "Catégorie enregistrée." };
	});
}

export async function setCategoryImage(
	session: StaffSession,
	number: number,
	file: unknown,
): Promise<CategoryActionResult> {
	const checked = await readImageUpload(file);
	if (!checked.ok) return { ok: false, message: checked.message };
	return withLock(idFromNumber("Category", number), async () => {
		const category = await load(session, number);
		if (isResult(category)) return category;
		const result = await session.saleor(StudioCategoryImageSetDocument, {
			variables: { id: category.id, image: null, alt: category.name.slice(0, 250) },
			uploads: { image: checked.image },
		});
		const error = result.ok ? result.data.categoryUpdate?.errors[0] : undefined;
		if (!result.ok || error) {
			failed(session, "category-image", number, "upload");
			return { ok: false, message: describe(error, "L'image n'a pas pu être enregistrée. Réessayez.") };
		}
		audit("catalogue.media.changed", {
			userId: session.identity.id,
			categoryNumber: number,
			change: category.image ? "replaced" : "added",
		});
		return { ok: true, message: category.image ? "Image remplacée." : "Image ajoutée." };
	});
}

export async function removeCategoryImage(
	session: StaffSession,
	number: number,
): Promise<CategoryActionResult> {
	return withLock(idFromNumber("Category", number), async () => {
		const category = await load(session, number);
		if (isResult(category)) return category;
		if (!category.image) return { ok: true, message: "La catégorie n'a déjà plus d'image." };
		const result = await session.saleor(StudioCategoryImageRemoveDocument, {
			variables: { id: category.id, none: null },
		});
		const error = result.ok ? result.data.categoryUpdate?.errors[0] : undefined;
		if (!result.ok || error) {
			failed(session, "category-image", number, "remove");
			return { ok: false, message: describe(error, "L'image n'a pas pu être retirée. Réessayez.") };
		}
		audit("catalogue.media.changed", {
			userId: session.identity.id,
			categoryNumber: number,
			change: "removed",
		});
		return { ok: true, message: "Image retirée." };
	});
}

/* --------------------------------------------------------------------- delete */

/**
 * Deletes an empty category only. Saleor itself would delete the whole subtree, unpublish its
 * products in every channel and drop menu links, so everything is re-read and re-checked
 * right before the deletion, inside the category's lock.
 */
export async function deleteCategory(session: StaffSession, number: number): Promise<CategoryActionResult> {
	return withLock(idFromNumber("Category", number), async () => {
		const category = await load(session, number);
		if (isResult(category)) return category;
		const references = await readProtectedReferences(session, {
			kind: "category",
			id: category.id,
			slug: category.slug,
		});
		if (references.status === "forbidden") return FORBIDDEN;
		if (references.status !== "ok") return SALEOR_DOWN;
		const blockers = categoryDeletionBlockers({
			totalProducts: category.total,
			subcategories: category.children.length,
			references: references.data,
		});
		if (blockers.length > 0) {
			audit("catalogue.action.rejected", {
				userId: session.identity.id,
				action: "category-delete",
				categoryNumber: number,
				blockers: blockers.length,
			});
			return { ok: false, message: "Cette catégorie ne peut pas être supprimée pour l'instant.", blockers };
		}
		const result = await session.saleor(StudioCategoryDeleteDocument, { variables: { id: category.id } });
		const error = result.ok ? result.data.categoryDelete?.errors[0] : undefined;
		if (!result.ok || error) {
			failed(session, "category-delete", number, "delete");
			return {
				ok: false,
				message: describe(
					error,
					"La suppression n'a pas abouti. Rechargez la page pour vérifier avant de réessayer.",
				),
			};
		}
		audit("catalogue.category.deleted", { userId: session.identity.id, categoryNumber: number });
		return { ok: true, message: `Catégorie « ${category.name} » supprimée.` };
	});
}

/* -------------------------------------------------------------- move products */

/**
 * « Déplacer les produits vers… »: each selected product gets the destination as its
 * category — nothing else changes (same product, variants, stock, prices, photos,
 * collections). Products are moved one by one; a partial failure says exactly which ones
 * remain, and retrying only moves those still in this category.
 */
export async function moveCategoryProducts(
	session: StaffSession,
	number: number,
	destinationId: unknown,
	productIds: unknown,
): Promise<CategoryActionResult> {
	return withLock(idFromNumber("Category", number), async () => {
		const category = await load(session, number);
		if (isResult(category)) return category;
		const tree = await readCategoryTree(session);
		if (tree.status === "forbidden") return FORBIDDEN;
		if (tree.status !== "ok") return SALEOR_DOWN;
		const plan = planProductMove({
			sourceId: category.id,
			destinationId,
			requested: productIds,
			directProductIds: category.products.map((product) => product.id),
			existingCategoryIds: new Set([...walkTree(tree.data)].map((node) => node.id)),
		});
		if (!plan.ok) return rejected(session, "category-move", number, plan.message);
		if (plan.toMove.length === 0)
			return {
				ok: true,
				message: "Ces produits ne sont déjà plus dans cette catégorie : rien à déplacer.",
				moved: [],
			};

		const moved: string[] = [];
		const remaining: string[] = [];
		for (const id of plan.toMove) {
			const result = await withLock(id, () =>
				session.saleor(StudioProductSetCategoryDocument, { variables: { id, category: plan.destinationId } }),
			);
			const ok =
				result.ok &&
				result.data.productUpdate?.errors.length === 0 &&
				result.data.productUpdate.product?.category?.id === plan.destinationId;
			(ok ? moved : remaining).push(id);
		}
		audit("catalogue.category.products_moved", {
			userId: session.identity.id,
			categoryNumber: number,
			destination: numberFromId("Category", plan.destinationId),
			moved: moved.length,
			failed: remaining.length,
		});
		const gone =
			plan.gone > 0
				? ` ${plan.gone === 1 ? "Un produit n'était" : `${plan.gone} produits n'étaient`} déjà plus dans cette catégorie.`
				: "";
		if (remaining.length > 0) {
			failed(session, "category-move", number, "partial");
			return {
				ok: false,
				message:
					(moved.length > 0
						? `${moved.length} sur ${plan.toMove.length} produits déplacés. `
						: "Aucun produit n'a été déplacé. ") +
					`${remaining.length === 1 ? "Un produit n'a pas pu l'être" : `${remaining.length} produits n'ont pas pu l'être`} : ils restent sélectionnés, réessayez.` +
					gone,
				moved,
				failed: remaining,
			};
		}
		return {
			ok: true,
			message: `${moved.length === 1 ? "Produit déplacé" : `${moved.length} produits déplacés`}.${gone}`,
			moved,
		};
	});
}
