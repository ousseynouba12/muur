"use server";

import { authorize } from "@studio/lib/auth/session";
import type { Capability } from "@studio/lib/auth/permissions";
import {
	createGiftCard,
	resendGiftCard,
	revealGiftCardCode,
	setGiftCardActive,
	type GiftCardResult,
} from "@studio/lib/giftcards/operations";
import { giftCardIdFromParam } from "@studio/lib/giftcards/service";
import { isEmail, validateManualAmount } from "@studio/lib/giftcards/rules";

/**
 * Gift card actions. Each authorizes its capability on the server first and takes the card by
 * the number shown in the URL (never an id or an amount the browser could forge onto another
 * card). Full codes never appear in an action's answer except « Afficher le code » (owner).
 */
const DENIED: Record<string, string> = {
	unauthenticated: "Votre session a expiré. Reconnectez-vous puis réessayez.",
	missing_permission: "Votre compte n'a pas l'autorisation de faire cette opération.",
	missing_role: "Votre compte n'a pas l'autorisation de faire cette opération.",
	reauthentication_required: "Confirmez votre mot de passe dans « Mon compte » puis réessayez.",
};

const FAILED = "Une erreur inattendue est survenue. Rechargez la page pour vérifier l'état de la carte.";

async function guarded<T extends { ok: boolean }>(
	capability: Capability,
	run: (session: Awaited<ReturnType<typeof authorize>> & { ok: true }) => Promise<T | GiftCardResult>,
): Promise<T | GiftCardResult> {
	const auth = await authorize(capability);
	if (!auth.ok) return { ok: false, message: DENIED[auth.reason] ?? DENIED.missing_permission! };
	try {
		return await run(auth);
	} catch (error) {
		console.error("[studio] gift card action failed:", error instanceof Error ? error.name : "unknown");
		return { ok: false, message: FAILED };
	}
}

const cardId = (raw: unknown) => (typeof raw === "string" ? giftCardIdFromParam(raw) : null);
const NOT_FOUND: GiftCardResult = { ok: false, message: "Carte cadeau introuvable." };

export async function createGiftCardAction(input: {
	amount: string;
	email: string;
	note: string;
	request: string;
}): Promise<GiftCardResult & { fieldErrors?: Record<string, string> }> {
	return guarded("giftcards.create", async ({ session }) => {
		const amount = validateManualAmount(String(input.amount ?? ""));
		const email = String(input.email ?? "").trim();
		const fieldErrors: Record<string, string> = {};
		if (!amount.ok) fieldErrors.amount = amount.message;
		if (!isEmail(email)) fieldErrors.email = "Indiquez une adresse e-mail valide.";
		if (Object.keys(fieldErrors).length > 0)
			return { ok: false, message: "Vérifiez les champs signalés.", fieldErrors };
		return createGiftCard(session, {
			amount: amount.ok ? amount.amount : 0,
			email,
			note: String(input.note ?? "").slice(0, 500),
			request: String(input.request ?? ""),
		});
	});
}

export async function resendGiftCardAction(raw: string): Promise<GiftCardResult> {
	return guarded("giftcards.resend", async ({ session }) => {
		const id = cardId(raw);
		return id ? resendGiftCard(session, id) : NOT_FOUND;
	});
}

export async function resendGiftCardElsewhereAction(raw: string, email: string): Promise<GiftCardResult> {
	return guarded("giftcards.resendOther", async ({ session }) => {
		const id = cardId(raw);
		if (!id) return NOT_FOUND;
		if (!isEmail(String(email ?? ""))) return { ok: false, message: "Indiquez une adresse e-mail valide." };
		return resendGiftCard(session, id, { email: String(email) });
	});
}

export async function setGiftCardActiveAction(raw: string, active: boolean): Promise<GiftCardResult> {
	return guarded("giftcards.toggle", async ({ session }) => {
		const id = cardId(raw);
		return id ? setGiftCardActive(session, id, active === true) : NOT_FOUND;
	});
}

export async function revealGiftCardCodeAction(
	raw: string,
): Promise<{ ok: true; code: string } | { ok: false; message: string }> {
	const result = await guarded("giftcards.revealCode", async ({ session }) => {
		const id = cardId(raw);
		return id ? revealGiftCardCode(session, id) : NOT_FOUND;
	});
	return result.ok && "code" in result ? result : { ok: false, message: (result as GiftCardResult).message };
}
