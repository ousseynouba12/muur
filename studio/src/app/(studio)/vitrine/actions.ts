"use server";

import { revalidatePath } from "next/cache";
import { authorize } from "@studio/lib/auth/session";
import type { Capability } from "@studio/lib/auth/permissions";
import { onceForRequest } from "@studio/lib/orders/lock";
import {
	checkStorefrontRefresh,
	previewSettlementChanges,
	resetSection,
	retryStorefrontRefresh,
	saveAbout,
	saveAnnouncement,
	saveContact,
	saveFeaturedCollections,
	saveFeaturedProducts,
	saveHero,
	saveSettlement,
	uploadVitrineImage,
	type RefreshStatus,
	type SettlementChange,
	type UploadResult,
	type VitrineResult,
} from "@studio/lib/vitrine/operations";
import {
	readVitrineState,
	searchVitrineProducts,
	type VitrineProductView,
} from "@studio/lib/vitrine/service";

/**
 * « Ma vitrine » mutations. Every action authorizes on the server; the operation re-reads Saleor,
 * re-validates the whole input and refuses a form older than what Saleor holds.
 */
const DENIED: Record<string, string> = {
	unauthenticated: "Votre session a expiré. Reconnectez-vous puis réessayez.",
	missing_permission: "Votre compte n'a pas l'autorisation de modifier cette section.",
	missing_role: "Cette section est réservée à la propriétaire de la boutique.",
	reauthentication_required:
		"Par sécurité, confirmez votre mot de passe dans « Mon compte » (valable 5 minutes), puis enregistrez à nouveau.",
};

const FAILED: VitrineResult = {
	ok: false,
	message: "Une erreur inattendue est survenue. Rechargez la page pour vérifier ce qui est enregistré.",
};

const requestIdOf = (input: unknown) =>
	input && typeof input === "object" && typeof (input as { requestId?: unknown }).requestId === "string"
		? (input as { requestId: string }).requestId
		: null;

async function run<T extends { ok: boolean; message: string }>(
	capability: Capability,
	input: unknown,
	operation: (session: Awaited<ReturnType<typeof authorize>> & { ok: true }) => Promise<T>,
	fallback: T,
): Promise<T> {
	const auth = await authorize(capability);
	if (!auth.ok) return { ...fallback, ok: false, message: DENIED[auth.reason] ?? DENIED.missing_permission! };
	try {
		const result = await onceForRequest(requestIdOf(input), () => operation(auth));
		if (result.ok) {
			revalidatePath("/vitrine", "layout");
		}
		return result;
	} catch (error) {
		console.error("[studio] vitrine action failed:", error instanceof Error ? error.name : "unknown");
		return fallback;
	}
}

export async function saveHeroAction(input: unknown): Promise<VitrineResult> {
	return run("vitrine.merchandising", input, (auth) => saveHero(auth.session, input), FAILED);
}
export async function saveAnnouncementAction(input: unknown): Promise<VitrineResult> {
	return run("vitrine.edit", input, (auth) => saveAnnouncement(auth.session, input), FAILED);
}
export async function saveFeaturedCollectionsAction(input: unknown): Promise<VitrineResult> {
	return run("vitrine.merchandising", input, (auth) => saveFeaturedCollections(auth.session, input), FAILED);
}
export async function saveFeaturedProductsAction(input: unknown): Promise<VitrineResult> {
	return run("vitrine.merchandising", input, (auth) => saveFeaturedProducts(auth.session, input), FAILED);
}
export async function saveAboutAction(input: unknown): Promise<VitrineResult> {
	return run("vitrine.edit", input, (auth) => saveAbout(auth.session, input), FAILED);
}
export async function resetSectionAction(input: unknown): Promise<VitrineResult> {
	return run("vitrine.edit", input, (auth) => resetSection(auth.session, input), FAILED);
}
export async function saveContactAction(input: unknown): Promise<VitrineResult> {
	return run("vitrine.contact", input, (auth) => saveContact(auth.session, input), FAILED);
}
export async function saveSettlementAction(input: unknown): Promise<VitrineResult> {
	return run("settlement.manage", input, (auth) => saveSettlement(auth.session, input), FAILED);
}

export async function previewSettlementAction(
	input: unknown,
): Promise<{ ok: true; changes: SettlementChange[] } | VitrineResult> {
	const auth = await authorize("settlement.view");
	if (!auth.ok) return { ok: false, message: DENIED[auth.reason] ?? DENIED.missing_permission! };
	try {
		return await previewSettlementChanges(auth.session, input);
	} catch (error) {
		console.error("[studio] vitrine action failed:", error instanceof Error ? error.name : "unknown");
		return FAILED;
	}
}

export async function uploadVitrineImageAction(formData: FormData): Promise<UploadResult> {
	const auth = await authorize("vitrine.edit");
	if (!auth.ok) return { ok: false, message: DENIED[auth.reason] ?? DENIED.missing_permission! };
	try {
		return await uploadVitrineImage(auth.session, formData.get("file"), formData.get("layout"));
	} catch (error) {
		console.error("[studio] vitrine action failed:", error instanceof Error ? error.name : "unknown");
		return { ok: false, message: "L'image n'a pas pu être envoyée. Réessayez." };
	}
}

export async function searchProductsAction(
	search: unknown,
): Promise<{ ok: true; products: VitrineProductView[] } | { ok: false; message: string }> {
	const auth = await authorize("vitrine.merchandising");
	if (!auth.ok) return { ok: false, message: DENIED[auth.reason] ?? DENIED.missing_permission! };
	try {
		const state = await readVitrineState(auth.session);
		if (state.status !== "ok")
			return { ok: false, message: "Le service est momentanément indisponible. Réessayez." };
		const found = await searchVitrineProducts(
			auth.session,
			state.data.channel,
			typeof search === "string" ? search : "",
		);
		return found.status === "ok"
			? { ok: true, products: found.data }
			: { ok: false, message: "La recherche a échoué. Réessayez." };
	} catch {
		return { ok: false, message: "La recherche a échoué. Réessayez." };
	}
}

export async function checkRefreshAction(revision: unknown): Promise<RefreshStatus> {
	const auth = await authorize("studio.access");
	if (!auth.ok) return "unknown";
	return checkStorefrontRefresh(auth.session, revision);
}

export async function retryRefreshAction(): Promise<VitrineResult> {
	const auth = await authorize("studio.access");
	if (!auth.ok) return { ok: false, message: DENIED[auth.reason] ?? DENIED.missing_permission! };
	try {
		return await retryStorefrontRefresh(auth.session);
	} catch {
		return FAILED;
	}
}
