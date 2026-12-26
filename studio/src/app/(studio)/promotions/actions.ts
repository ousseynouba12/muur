"use server";

import { authorize } from "@studio/lib/auth/session";
import { getStudioEnv } from "@studio/lib/env";
import { zonedDateTimeToInstant } from "@studio/lib/metrics/time";
import {
	activatePromotion,
	createPromotion,
	deletePromotion,
	duplicatePromotion,
	terminatePromotion,
	updatePromotion,
	type PromotionActionResult,
} from "@studio/lib/promotions/operations";
import type { PromotionKind } from "@studio/lib/promotions/rules";

/**
 * « Promotions » mutations (owner only). Each action authorizes on the server first, takes only the
 * merchant's input, and the operation re-reads the promotion from Saleor before acting.
 */
const DENIED: PromotionActionResult = {
	ok: false,
	message: "Seule la propriétaire peut gérer les promotions.",
};
const KINDS: readonly PromotionKind[] = ["articles", "code", "panier"];
const text = (value: unknown, max = 200) => (typeof value === "string" ? value.slice(0, max) : "");
const ids = (value: unknown) =>
	Array.isArray(value) ? value.filter((id): id is string => typeof id === "string").slice(0, 100) : [];
const kindOf = (value: unknown): PromotionKind | null =>
	typeof value === "string" && (KINDS as readonly string[]).includes(value) ? (value as PromotionKind) : null;
const idOf = (value: unknown) =>
	typeof value === "string" && /^[A-Za-z0-9+/=]{4,200}$/.test(value) ? value : null;

/** Form dates are the shop's wall clock (« YYYY-MM-DDTHH:mm »): converted to an instant here. */
function instant(value: unknown): string {
	const raw = text(value, 20);
	if (!raw) return "";
	const date = zonedDateTimeToInstant(raw, getStudioEnv().timeZone);
	return date ? date.toISOString() : "invalid";
}

export type PromotionFormInput = Record<string, unknown>;

function inputFor(kind: PromotionKind, form: PromotionFormInput) {
	const dates = { startsAt: instant(form.startsAt), endsAt: instant(form.endsAt) };
	if (kind === "articles")
		return {
			kind,
			input: {
				...dates,
				name: text(form.name, 120),
				valueType: text(form.valueType, 12),
				value: text(form.value, 20),
				targetKind: text(form.targetKind, 20),
				targetIds: ids(form.targetIds),
			},
		} as const;
	if (kind === "code")
		return {
			kind,
			input: {
				...dates,
				name: text(form.name, 120),
				scope: text(form.scope, 12),
				valueType: text(form.valueType, 12),
				value: text(form.value, 20),
				codes: text(form.codes, 4000),
				minSpent: text(form.minSpent, 20),
				minItems: text(form.minItems, 10),
				usageLimit: text(form.usageLimit, 10),
				oncePerCustomer: form.oncePerCustomer === true,
				singleUse: form.singleUse === true,
				targetKind: text(form.targetKind, 20),
				targetIds: ids(form.targetIds),
			},
		} as const;
	return {
		kind,
		input: {
			...dates,
			name: text(form.name, 120),
			valueType: text(form.valueType, 12),
			value: text(form.value, 20),
			minSpent: text(form.minSpent, 20),
			usageLimit: text(form.usageLimit, 10),
		},
	} as const;
}

async function guarded(
	run: (session: Awaited<ReturnType<typeof authorize>> & { ok: true }) => Promise<PromotionActionResult>,
) {
	const auth = await authorize("promotions.manage");
	if (!auth.ok) return DENIED;
	try {
		return await run(auth);
	} catch (error) {
		console.error("[studio] promotion action failed:", error instanceof Error ? error.name : "unknown");
		return {
			ok: false,
			message: "Une erreur inattendue est survenue. Rechargez la page pour vérifier.",
		} as const;
	}
}

export async function createPromotionAction(
	rawKind: string,
	form: PromotionFormInput,
	activate: boolean,
	requestId: string,
): Promise<PromotionActionResult> {
	const kind = kindOf(rawKind);
	if (!kind) return { ok: false, message: "Type de promotion inconnu." };
	return guarded((auth) =>
		createPromotion(auth.session, inputFor(kind, form), activate === true, text(requestId, 64) || null),
	);
}

export async function updatePromotionAction(
	rawKind: string,
	rawId: string,
	form: PromotionFormInput,
	requestId: string,
): Promise<PromotionActionResult> {
	const kind = kindOf(rawKind);
	const id = idOf(rawId);
	if (!kind || !id) return { ok: false, message: "Promotion introuvable." };
	return guarded((auth) =>
		updatePromotion(auth.session, id, inputFor(kind, form), text(requestId, 64) || null),
	);
}

type Simple = typeof activatePromotion;
const simple = (operation: Simple) =>
	async function (rawKind: string, rawId: string, requestId: string): Promise<PromotionActionResult> {
		const kind = kindOf(rawKind);
		const id = idOf(rawId);
		if (!kind || !id) return { ok: false, message: "Promotion introuvable." };
		return guarded((auth) => operation(auth.session, kind, id, text(requestId, 64) || null));
	};

export async function activatePromotionAction(rawKind: string, rawId: string, requestId: string) {
	return simple(activatePromotion)(rawKind, rawId, requestId);
}
export async function terminatePromotionAction(rawKind: string, rawId: string, requestId: string) {
	return simple(terminatePromotion)(rawKind, rawId, requestId);
}
export async function duplicatePromotionAction(rawKind: string, rawId: string, requestId: string) {
	return simple(duplicatePromotion)(rawKind, rawId, requestId);
}
export async function deletePromotionAction(rawKind: string, rawId: string, requestId: string) {
	return simple(deletePromotion)(rawKind, rawId, requestId);
}
