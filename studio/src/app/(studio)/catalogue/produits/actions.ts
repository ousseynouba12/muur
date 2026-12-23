"use server";

import { revalidatePath } from "next/cache";
import { authorize, type StaffSession } from "@studio/lib/auth/session";
import type { Capability } from "@studio/lib/auth/permissions";
import {
	createProduct,
	deletePhoto,
	deleteProduct,
	deleteVariant,
	duplicateProduct,
	reorderPhotos,
	setPhotoColour,
	setPublication,
	updateProduct,
	uploadPhoto,
	type ProductActionResult,
} from "@studio/lib/products/operations";
import { parseProductNumber } from "@studio/lib/products/rules";

/**
 * Product mutations. Each action authorizes on the server first, identifies the product by
 * its number only, and lets the operation re-read the product from Saleor before acting.
 * Everything the browser sends is re-validated there (see lib/products/form.ts).
 */
const DENIED: Record<string, string> = {
	unauthenticated: "Votre session a expiré. Reconnectez-vous puis réessayez.",
	missing_permission: "Votre compte n'a pas l'autorisation de faire cette opération.",
	missing_role: "Votre compte n'a pas l'autorisation de faire cette opération.",
	reauthentication_required: "Confirmez votre mot de passe dans « Mon compte » puis réessayez.",
};
const ID = /^[A-Za-z0-9+/=]{4,120}$/;

async function guarded(
	capability: Capability,
	rawNumber: unknown,
	run: (session: StaffSession, number: number) => Promise<ProductActionResult>,
): Promise<ProductActionResult> {
	const auth = await authorize(capability);
	if (!auth.ok) return { ok: false, message: DENIED[auth.reason] ?? DENIED.missing_permission! };
	const number = typeof rawNumber === "string" ? parseProductNumber(rawNumber) : null;
	if (number === null) return { ok: false, message: "Produit introuvable dans cette boutique." };
	try {
		const result = await run(auth.session, number);
		revalidatePath("/catalogue/produits");
		return result;
	} catch (error) {
		console.error("[studio] product action failed:", error instanceof Error ? error.name : "unknown");
		return {
			ok: false,
			message: "Une erreur inattendue est survenue. Rechargez la page pour vérifier avant de réessayer.",
		};
	}
}

export async function createProductAction(input: unknown): Promise<ProductActionResult> {
	const auth = await authorize("catalogue.manage");
	if (!auth.ok) return { ok: false, message: DENIED[auth.reason] ?? DENIED.missing_permission! };
	try {
		const result = await createProduct(auth.session, input);
		revalidatePath("/catalogue/produits");
		return result;
	} catch (error) {
		console.error("[studio] product action failed:", error instanceof Error ? error.name : "unknown");
		return {
			ok: false,
			message: "Une erreur inattendue est survenue. Vérifiez la liste des produits avant de réessayer.",
		};
	}
}

export async function updateProductAction(number: string, input: unknown): Promise<ProductActionResult> {
	return guarded("catalogue.manage", number, (session, n) => updateProduct(session, n, input));
}

export async function publishProductAction(number: string, publish: boolean): Promise<ProductActionResult> {
	return guarded("catalogue.manage", number, (session, n) => setPublication(session, n, publish === true));
}

export async function duplicateProductAction(
	number: string,
	requestId: string,
): Promise<ProductActionResult> {
	return guarded("catalogue.manage", number, (session, n) =>
		duplicateProduct(session, n, typeof requestId === "string" ? requestId.slice(0, 64) : null),
	);
}

export async function deleteProductAction(number: string): Promise<ProductActionResult> {
	return guarded("catalogue.delete", number, (session, n) => deleteProduct(session, n));
}

export async function deleteVariantAction(number: string, variantId: string): Promise<ProductActionResult> {
	return guarded("catalogue.delete", number, (session, n) =>
		typeof variantId === "string" && ID.test(variantId)
			? deleteVariant(session, n, variantId)
			: Promise.resolve({ ok: false, message: "Déclinaison introuvable." }),
	);
}

export async function uploadPhotoAction(number: string, form: FormData): Promise<ProductActionResult> {
	return guarded("catalogue.manage", number, (session, n) =>
		uploadPhoto(session, n, form instanceof FormData ? form.get("photo") : null),
	);
}

export async function deletePhotoAction(number: string, mediaId: string): Promise<ProductActionResult> {
	return guarded("catalogue.manage", number, (session, n) =>
		typeof mediaId === "string" && ID.test(mediaId)
			? deletePhoto(session, n, mediaId)
			: Promise.resolve({ ok: false, message: "Photo introuvable." }),
	);
}

export async function reorderPhotosAction(number: string, mediaIds: string[]): Promise<ProductActionResult> {
	return guarded("catalogue.manage", number, (session, n) =>
		Array.isArray(mediaIds) &&
		mediaIds.length <= 50 &&
		mediaIds.every((id) => typeof id === "string" && ID.test(id))
			? reorderPhotos(session, n, mediaIds)
			: Promise.resolve({ ok: false, message: "Ordre des photos invalide." }),
	);
}

export async function setPhotoColourAction(
	number: string,
	mediaId: string,
	valueId: string,
): Promise<ProductActionResult> {
	return guarded("catalogue.manage", number, (session, n) =>
		typeof mediaId === "string" &&
		ID.test(mediaId) &&
		typeof valueId === "string" &&
		(valueId === "" || ID.test(valueId))
			? setPhotoColour(session, n, mediaId, valueId)
			: Promise.resolve({ ok: false, message: "Association invalide." }),
	);
}
