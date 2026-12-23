"use server";

import { revalidatePath } from "next/cache";
import { authorize, type StaffSession } from "@studio/lib/auth/session";
import { parseCatalogueNumber } from "@studio/lib/catalogue/ids";
import {
	addCollectionProducts,
	createCollection,
	deleteCollection,
	moveCollectionProduct,
	removeCollectionImage,
	removeCollectionProducts,
	resyncCollection,
	setCollectionImage,
	setCollectionPublication,
	updateCollection,
	type CollectionActionResult,
} from "@studio/lib/collections/operations";
import { searchProductsToAdd } from "@studio/lib/services/collections";
import type { ProductRow } from "@studio/lib/services/products";

/**
 * Collection mutations. Each action authorizes on the server first (MANAGE_PRODUCTS), takes the
 * collection by its number only and lets the operation re-read Saleor before acting.
 */
const DENIED: Record<string, string> = {
	unauthenticated: "Votre session a expiré. Reconnectez-vous puis réessayez.",
	missing_permission: "Votre compte n'a pas l'autorisation de faire cette opération.",
	missing_role: "Votre compte n'a pas l'autorisation de faire cette opération.",
	reauthentication_required: "Confirmez votre mot de passe dans « Mon compte » puis réessayez.",
};
const UNEXPECTED: CollectionActionResult = {
	ok: false,
	message: "Une erreur inattendue est survenue. Rechargez la page pour vérifier avant de réessayer.",
};

async function run(
	rawNumber: unknown,
	task: (session: StaffSession, number: number) => Promise<CollectionActionResult>,
): Promise<CollectionActionResult> {
	const auth = await authorize("catalogue.manage");
	if (!auth.ok) return { ok: false, message: DENIED[auth.reason] ?? DENIED.missing_permission! };
	const number = parseCatalogueNumber(rawNumber);
	if (number === null) return { ok: false, message: "Collection introuvable." };
	try {
		const result = await task(auth.session, number);
		revalidatePath("/catalogue/collections", "layout");
		return result;
	} catch (error) {
		console.error("[studio] collection action failed:", error instanceof Error ? error.name : "unknown");
		return UNEXPECTED;
	}
}

const fileFrom = (form: unknown) => (form instanceof FormData ? form.get("image") : null);

export async function createCollectionAction(
	input: unknown,
	image: unknown,
): Promise<CollectionActionResult> {
	const auth = await authorize("catalogue.manage");
	if (!auth.ok) return { ok: false, message: DENIED[auth.reason] ?? DENIED.missing_permission! };
	try {
		const result = await createCollection(auth.session, input, fileFrom(image));
		revalidatePath("/catalogue/collections", "layout");
		return result;
	} catch (error) {
		console.error("[studio] collection action failed:", error instanceof Error ? error.name : "unknown");
		return {
			ok: false,
			message: "Une erreur inattendue est survenue. Vérifiez la liste des collections avant de réessayer.",
		};
	}
}

export async function updateCollectionAction(
	number: string,
	input: unknown,
): Promise<CollectionActionResult> {
	return run(number, (session, n) => updateCollection(session, n, input));
}

export async function setCollectionImageAction(
	number: string,
	form: unknown,
): Promise<CollectionActionResult> {
	return run(number, (session, n) => setCollectionImage(session, n, fileFrom(form)));
}

export async function removeCollectionImageAction(number: string): Promise<CollectionActionResult> {
	return run(number, (session, n) => removeCollectionImage(session, n));
}

export async function publishCollectionAction(
	number: string,
	publish: unknown,
): Promise<CollectionActionResult> {
	return run(number, (session, n) => setCollectionPublication(session, n, publish === true));
}

export async function resyncCollectionAction(number: string): Promise<CollectionActionResult> {
	return run(number, (session, n) => resyncCollection(session, n));
}

export async function deleteCollectionAction(number: string): Promise<CollectionActionResult> {
	return run(number, (session, n) => deleteCollection(session, n));
}

export async function addCollectionProductsAction(
	number: string,
	productIds: unknown,
): Promise<CollectionActionResult> {
	return run(number, (session, n) => addCollectionProducts(session, n, productIds));
}

export async function removeCollectionProductsAction(
	number: string,
	productIds: unknown,
): Promise<CollectionActionResult> {
	return run(number, (session, n) => removeCollectionProducts(session, n, productIds));
}

export async function moveCollectionProductAction(
	number: string,
	productId: unknown,
	direction: unknown,
	expectedIds: unknown,
): Promise<CollectionActionResult> {
	return run(number, (session, n) => moveCollectionProduct(session, n, productId, direction, expectedIds));
}

/** Product search for « Ajouter des produits » (read-only, same authorization). */
export async function searchProductsAction(
	query: unknown,
): Promise<{ ok: true; products: ProductRow[] } | { ok: false; message: string }> {
	const auth = await authorize("catalogue.manage");
	if (!auth.ok) return { ok: false, message: DENIED[auth.reason] ?? DENIED.missing_permission! };
	try {
		const result = await searchProductsToAdd(auth.session, typeof query === "string" ? query : "");
		if (result.status === "ok") return { ok: true, products: result.data };
		return {
			ok: false,
			message: result.status === "forbidden" ? DENIED.missing_permission! : result.message,
		};
	} catch {
		return { ok: false, message: "La recherche n'a pas abouti. Réessayez." };
	}
}
