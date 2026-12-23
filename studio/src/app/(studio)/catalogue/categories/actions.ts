"use server";

import { revalidatePath } from "next/cache";
import { authorize, type StaffSession } from "@studio/lib/auth/session";
import { parseCatalogueNumber } from "@studio/lib/catalogue/ids";
import {
	createCategory,
	deleteCategory,
	moveCategoryProducts,
	removeCategoryImage,
	setCategoryImage,
	updateCategory,
	type CategoryActionResult,
} from "@studio/lib/categories/operations";

/**
 * Category mutations. Each action authorizes on the server first (MANAGE_PRODUCTS), takes the
 * category by its number only and lets the operation re-read Saleor before acting.
 */
const DENIED: Record<string, string> = {
	unauthenticated: "Votre session a expiré. Reconnectez-vous puis réessayez.",
	missing_permission: "Votre compte n'a pas l'autorisation de faire cette opération.",
	missing_role: "Votre compte n'a pas l'autorisation de faire cette opération.",
	reauthentication_required: "Confirmez votre mot de passe dans « Mon compte » puis réessayez.",
};
const UNEXPECTED: CategoryActionResult = {
	ok: false,
	message: "Une erreur inattendue est survenue. Rechargez la page pour vérifier avant de réessayer.",
};

async function run(
	rawNumber: unknown,
	task: (session: StaffSession, number: number) => Promise<CategoryActionResult>,
): Promise<CategoryActionResult> {
	const auth = await authorize("catalogue.manage");
	if (!auth.ok) return { ok: false, message: DENIED[auth.reason] ?? DENIED.missing_permission! };
	const number = parseCatalogueNumber(rawNumber);
	if (number === null) return { ok: false, message: "Catégorie introuvable." };
	try {
		const result = await task(auth.session, number);
		revalidatePath("/catalogue/categories", "layout");
		revalidatePath("/catalogue/produits", "layout");
		return result;
	} catch (error) {
		console.error("[studio] category action failed:", error instanceof Error ? error.name : "unknown");
		return UNEXPECTED;
	}
}

const fileFrom = (form: unknown) => (form instanceof FormData ? form.get("image") : null);

export async function createCategoryAction(input: unknown, image: unknown): Promise<CategoryActionResult> {
	const auth = await authorize("catalogue.manage");
	if (!auth.ok) return { ok: false, message: DENIED[auth.reason] ?? DENIED.missing_permission! };
	try {
		const result = await createCategory(auth.session, input, fileFrom(image));
		revalidatePath("/catalogue/categories", "layout");
		return result;
	} catch (error) {
		console.error("[studio] category action failed:", error instanceof Error ? error.name : "unknown");
		return {
			ok: false,
			message: "Une erreur inattendue est survenue. Vérifiez la liste des catégories avant de réessayer.",
		};
	}
}

export async function updateCategoryAction(number: string, input: unknown): Promise<CategoryActionResult> {
	return run(number, (session, n) => updateCategory(session, n, input));
}

export async function setCategoryImageAction(number: string, form: unknown): Promise<CategoryActionResult> {
	return run(number, (session, n) => setCategoryImage(session, n, fileFrom(form)));
}

export async function removeCategoryImageAction(number: string): Promise<CategoryActionResult> {
	return run(number, (session, n) => removeCategoryImage(session, n));
}

export async function deleteCategoryAction(number: string): Promise<CategoryActionResult> {
	return run(number, (session, n) => deleteCategory(session, n));
}

export async function moveCategoryProductsAction(
	number: string,
	destinationId: unknown,
	productIds: unknown,
): Promise<CategoryActionResult> {
	return run(number, (session, n) => moveCategoryProducts(session, n, destinationId, productIds));
}
