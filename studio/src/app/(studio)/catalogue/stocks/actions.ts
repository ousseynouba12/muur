"use server";

import { revalidatePath } from "next/cache";
import { authorize } from "@studio/lib/auth/session";
import {
	acknowledgePending,
	adjustStock,
	bulkRestock,
	setLowStockThreshold,
	type AdjustResult,
	type RestockResult,
} from "@studio/lib/inventory/operations";

/**
 * Stock mutations. Each action authorizes on the server (MANAGE_PRODUCTS; the threshold also
 * needs MANAGE_CHANNELS), and the operation re-reads Saleor before writing anything.
 */
const DENIED: Record<string, string> = {
	unauthenticated: "Votre session a expiré. Reconnectez-vous puis réessayez.",
	missing_permission: "Votre compte n'a pas l'autorisation de faire cette opération.",
	missing_role: "Votre compte n'a pas l'autorisation de faire cette opération.",
	reauthentication_required: "Confirmez votre mot de passe dans « Mon compte » puis réessayez.",
};

function refresh() {
	revalidatePath("/catalogue/stocks", "layout");
	revalidatePath("/catalogue/produits", "layout");
	revalidatePath("/");
}

export async function adjustStockAction(input: unknown): Promise<AdjustResult> {
	const auth = await authorize("inventory.manage");
	if (!auth.ok) return { ok: false, message: DENIED[auth.reason] ?? DENIED.missing_permission! };
	try {
		const result = await adjustStock(auth.session, input);
		refresh();
		return result;
	} catch (error) {
		console.error("[studio] stock action failed:", error instanceof Error ? error.name : "unknown");
		// The write may have happened: never invite a blind repeat of an additive change.
		return {
			ok: false,
			uncertain: true,
			message:
				"Une erreur inattendue est survenue. Rechargez la page pour vérifier le stock avant de réessayer.",
		};
	}
}

export async function bulkRestockAction(input: unknown): Promise<RestockResult> {
	const auth = await authorize("inventory.manage");
	if (!auth.ok) return { ok: false, message: DENIED[auth.reason] ?? DENIED.missing_permission! };
	try {
		const result = await bulkRestock(auth.session, input);
		refresh();
		return result;
	} catch (error) {
		console.error("[studio] stock action failed:", error instanceof Error ? error.name : "unknown");
		return {
			ok: false,
			uncertain: true,
			message:
				"Une erreur inattendue est survenue. Rechargez la page pour vérifier les stocks avant de réessayer.",
		};
	}
}

export async function setLowStockThresholdAction(value: unknown): Promise<{ ok: boolean; message: string }> {
	const auth = await authorize("inventory.settings");
	if (!auth.ok) return { ok: false, message: DENIED[auth.reason] ?? DENIED.missing_permission! };
	try {
		const result = await setLowStockThreshold(auth.session, value);
		refresh();
		return result;
	} catch (error) {
		console.error("[studio] stock action failed:", error instanceof Error ? error.name : "unknown");
		return { ok: false, message: "Une erreur inattendue est survenue. Réessayez." };
	}
}

export async function acknowledgePendingAction(input: unknown): Promise<AdjustResult> {
	const auth = await authorize("inventory.manage");
	if (!auth.ok) return { ok: false, message: DENIED[auth.reason] ?? DENIED.missing_permission! };
	try {
		const result = await acknowledgePending(auth.session, input);
		refresh();
		return result;
	} catch (error) {
		console.error("[studio] stock action failed:", error instanceof Error ? error.name : "unknown");
		return { ok: false, message: "Une erreur inattendue est survenue. Rechargez la page puis réessayez." };
	}
}
