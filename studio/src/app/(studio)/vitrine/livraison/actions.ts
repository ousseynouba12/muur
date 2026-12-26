"use server";

import { revalidatePath } from "next/cache";
import { authorize } from "@studio/lib/auth/session";
import type { Capability } from "@studio/lib/auth/permissions";
import {
	createArea,
	deleteArea,
	moveArea,
	savePickup,
	setAreaActive,
	updateArea,
	type DeliveryResult,
	canRecoverPricing,
	recoverPricingListings,
	saveFreeDelivery,
} from "@studio/lib/delivery/operations";
import { onceForRequest } from "@studio/lib/orders/lock";

/**
 * « Livraison » mutations. Each one authorizes on the server; the operation re-reads Saleor under
 * a lock, re-validates everything and refuses a form older than what Saleor holds. Prices are
 * always written by Studio from the merchant's input, never read back from the browser at checkout.
 */
const DENIED: Record<string, string> = {
	unauthenticated: "Votre session a expiré. Reconnectez-vous puis réessayez.",
	missing_permission: "Votre compte n'a pas l'autorisation de modifier la livraison.",
	missing_role: "Votre compte n'a pas l'autorisation de modifier la livraison.",
	reauthentication_required: "Confirmez votre mot de passe dans « Mon compte », puis réessayez.",
};

const FAILED: DeliveryResult = {
	ok: false,
	message: "Une erreur inattendue est survenue. Rechargez la page pour vérifier ce qui est enregistré.",
};

type Input = { rev?: unknown; requestId?: unknown };
const requestIdOf = (input: unknown) =>
	input && typeof input === "object" && typeof (input as Input).requestId === "string"
		? ((input as Input).requestId as string)
		: null;
const revOf = (input: unknown) => (input && typeof input === "object" ? (input as Input).rev : undefined);
const field = (input: unknown, key: string) =>
	input && typeof input === "object" ? (input as Record<string, unknown>)[key] : undefined;

async function run(
	capability: Capability,
	input: unknown,
	operation: (
		session: Extract<Awaited<ReturnType<typeof authorize>>, { ok: true }>["session"],
	) => Promise<DeliveryResult>,
): Promise<DeliveryResult> {
	const auth = await authorize(capability);
	if (!auth.ok) return { ok: false, message: DENIED[auth.reason] ?? DENIED.missing_permission! };
	try {
		const result = await onceForRequest(requestIdOf(input), () => operation(auth.session));
		if (result.ok) revalidatePath("/vitrine", "layout");
		return result;
	} catch (error) {
		console.error("[studio] livraison action failed:", error instanceof Error ? error.name : "unknown");
		return FAILED;
	}
}

export async function createAreaAction(input: unknown): Promise<DeliveryResult> {
	return run("livraison.manage", input, (session) =>
		createArea(session, field(input, "value"), revOf(input)),
	);
}

export async function updateAreaAction(input: unknown): Promise<DeliveryResult> {
	const id = field(input, "id");
	if (typeof id !== "string") return FAILED;
	return run("livraison.manage", input, (session) =>
		updateArea(session, id, field(input, "value"), revOf(input)),
	);
}

export async function setAreaActiveAction(input: unknown): Promise<DeliveryResult> {
	const id = field(input, "id");
	if (typeof id !== "string") return FAILED;
	return run("livraison.manage", input, (session) =>
		setAreaActive(session, id, field(input, "active") === true, revOf(input)),
	);
}

export async function deleteAreaAction(input: unknown): Promise<DeliveryResult> {
	const id = field(input, "id");
	if (typeof id !== "string") return FAILED;
	return run("livraison.manage", input, (session) => deleteArea(session, id, revOf(input)));
}

export async function moveAreaAction(input: unknown): Promise<DeliveryResult> {
	const id = field(input, "id");
	const direction = field(input, "direction");
	if (typeof id !== "string" || (direction !== "up" && direction !== "down")) return FAILED;
	return run("livraison.manage", input, (session) => moveArea(session, id, direction, revOf(input)));
}

/** « Livraison offerte partout au Sénégal » (on, amount, off). */
export async function saveFreeDeliveryAction(input: unknown): Promise<DeliveryResult> {
	return run("livraison.manage", input, (session) =>
		saveFreeDelivery(session, field(input, "value"), revOf(input)),
	);
}

export async function savePickupAction(input: unknown): Promise<DeliveryResult> {
	return run("livraison.pickup", input, (session) =>
		savePickup(session, field(input, "value"), revOf(input)),
	);
}

/**
 * « Retirer le tarif temporaire »: withdraw leftover pricing listings now (same lock and lease rules
 * as the automatic recovery; an operation in progress is never touched). Audited.
 */
export async function cleanupPricingListingsAction(): Promise<{ ok: boolean; message: string }> {
	const auth = await authorize("livraison.view");
	if (!auth.ok) return { ok: false, message: DENIED[auth.reason] ?? DENIED.missing_permission! };
	if (!canRecoverPricing(auth.session)) return { ok: false, message: DENIED.missing_permission! };
	try {
		const result = await recoverPricingListings(auth.session, "manual");
		if (result.status !== "ok")
			return {
				ok: false,
				message: "Le service est momentanément indisponible. Rien n'a été modifié : réessayez.",
			};
		revalidatePath("/", "layout");
		if (result.failed.length > 0)
			return {
				ok: false,
				message: `Le tarif temporaire de « ${result.failed.join(", ")} » n'a pas pu être retiré : réessayez.`,
			};
		if (result.inProgress.length > 0)
			return { ok: false, message: "Une tarification est en cours : réessayez dans une minute." };
		return {
			ok: true,
			message: result.removed.length
				? `Tarif temporaire retiré (${result.removed.join(", ")}). Aucune commande n'a été modifiée.`
				: "Aucun tarif temporaire actif : rien à retirer.",
		};
	} catch {
		return { ok: false, message: FAILED.message };
	}
}
