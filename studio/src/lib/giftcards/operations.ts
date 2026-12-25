import "server-only";

import { randomUUID } from "node:crypto";
import {
	StudioGiftCardActivateDocument,
	StudioGiftCardBalanceAdjustDocument,
	StudioGiftCardByRequestDocument,
	StudioGiftCardCodeDocument,
	StudioGiftCardCreateDocument,
	StudioGiftCardDeactivateDocument,
	StudioGiftCardResendDocument,
	StudioOrderPrivateMetadataUpdateDocument,
} from "@studio/gql/graphql";
import type { StaffSession } from "@studio/lib/auth/session";
import { audit } from "@studio/lib/audit";
import { formatMoney } from "@studio/lib/format";
import { withLock, withOrderLock } from "@studio/lib/orders/lock";
import { readOrder } from "@studio/lib/services/order";
import { readStoreChannel } from "@studio/lib/services/channel";
import { recordRefund } from "@studio/lib/orders/operations";
import type { RefundInput } from "@studio/lib/orders/settlement";
import { readGiftCard, readOrderGiftCards } from "./service";
import {
	DEACTIVATION_SETTLE_MS,
	GIFT_CARD_REFUND_KEY,
	RESEND_GUARD_MS,
	RESTORATIONS_KEY,
	isEmail,
	balanceMovementsAfter,
	lastSentAt,
	latestEventNumber,
	parseRefundClaim,
	parseRestorations,
	restorationPlan,
	RESTORATION_LEASE_MS,
	zeroingOutcome,
	type GiftCardEventLike,
	type GiftCardRefundClaim,
	type Restoration,
} from "./rules";

/**
 * Gift card operations. The caller (server action) authorizes the capability first. Saleor holds
 * every balance and performs every change; Studio adds the safeguards: in-process locks, claims
 * written on the order before a balance is changed, and checks against Saleor's own events.
 * Full codes are never logged or audited.
 */

export type GiftCardResult = { ok: boolean; message: string; id?: string };

const DOWN: GiftCardResult = {
	ok: false,
	message: "Le service est momentanément indisponible. Rien n'a été modifié ; réessayez.",
};
const UNCERTAIN: GiftCardResult = {
	ok: false,
	message: "L'opération n'a pas été confirmée. Rechargez la page pour vérifier avant de réessayer.",
};

type MutationError = { code: string; message?: string | null };
const first = (errors: readonly MutationError[] | null | undefined) => errors?.[0] ?? null;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** The address a card was sent to: Studio's recorded recipient, else the buyer's e-mail. */
export const originalRecipient = (card: { recipient?: string | null; createdByEmail?: string | null }) =>
	card.recipient || card.createdByEmail || null;

// ---------------------------------------------------------------------------------------------
// Owner: manual creation (custom amounts), reveal, deactivate / reactivate, send elsewhere
// ---------------------------------------------------------------------------------------------

export async function createGiftCard(
	session: StaffSession,
	input: { amount: number; email: string; note: string; request: string },
): Promise<GiftCardResult> {
	if (!/^[0-9a-f-]{36}$/.test(input.request))
		return { ok: false, message: "Rechargez la page puis réessayez." };
	if (!isEmail(input.email)) return { ok: false, message: "Indiquez une adresse e-mail valide." };
	const channel = await readStoreChannel(session);
	if (channel.status !== "ok") return DOWN;
	// One card per form submission: an interrupted or repeated submission finds the first one.
	return withLock(`giftcards:create:${input.request}`, async () => {
		const existing = await session.saleor(StudioGiftCardByRequestDocument, {
			variables: { request: input.request },
		});
		if (!existing.ok) return DOWN;
		const found = existing.data.giftCards?.edges[0]?.node.id;
		if (found) {
			audit("giftcards.create.duplicate", { userId: session.identity.id });
			return { ok: true, id: found, message: "Cette carte était déjà créée : aucune autre n'a été ajoutée." };
		}
		const created = await session.saleor(StudioGiftCardCreateDocument, {
			variables: {
				input: {
					balance: { amount: input.amount, currency: channel.data.currency },
					userEmail: input.email.trim(),
					channel: channel.data.slug,
					isActive: true,
					addTags: ["studio"],
					note: input.note.trim() || undefined,
					metadata: [{ key: "murideen_request", value: input.request }],
					privateMetadata: [{ key: "murideen.recipient", value: input.email.trim().toLowerCase() }],
				},
			},
		});
		if (!created.ok) return UNCERTAIN;
		const error = first(created.data.giftCardCreate?.errors);
		if (error || !created.data.giftCardCreate?.giftCard)
			return { ok: false, message: "La carte n'a pas pu être créée. Rien n'a été envoyé." };
		const id = created.data.giftCardCreate.giftCard.id;
		audit("giftcards.created", {
			userId: session.identity.id,
			cardId: id,
			amount: input.amount,
			recipientEmail: input.email,
		});
		return {
			ok: true,
			id,
			message: `Carte cadeau de ${formatMoney(input.amount, channel.data.currency)} créée et envoyée par e-mail.`,
		};
	});
}

/** Owner only: the full code, returned to the browser for this display alone. */
export async function revealGiftCardCode(
	session: StaffSession,
	id: string,
): Promise<{ ok: true; code: string } | { ok: false; message: string }> {
	const card = await readGiftCard(session, id);
	if (card.status !== "ok" || !card.data) return { ok: false, message: "Carte cadeau introuvable." };
	const result = await session.saleor(StudioGiftCardCodeDocument, { variables: { id } });
	if (!result.ok || !result.data.giftCard?.code) return { ok: false, message: DOWN.message };
	audit("giftcards.code_revealed", { userId: session.identity.id, cardId: id });
	return { ok: true, code: result.data.giftCard.code };
}

export async function setGiftCardActive(
	session: StaffSession,
	id: string,
	active: boolean,
): Promise<GiftCardResult> {
	return withLock(`giftcards:card:${id}`, async () => {
		const card = await readGiftCard(session, id);
		if (card.status !== "ok") return DOWN;
		if (!card.data) return { ok: false, message: "Carte cadeau introuvable." };
		if (card.data.isActive === active)
			return { ok: true, message: active ? "La carte est déjà active." : "La carte est déjà désactivée." };
		let errors: readonly MutationError[] | null | undefined;
		if (active) {
			const result = await session.saleor(StudioGiftCardActivateDocument, { variables: { id } });
			if (!result.ok) return UNCERTAIN;
			errors = result.data.giftCardActivate?.errors;
		} else {
			const result = await session.saleor(StudioGiftCardDeactivateDocument, { variables: { id } });
			if (!result.ok) return UNCERTAIN;
			errors = result.data.giftCardDeactivate?.errors;
		}
		if (first(errors)) return { ok: false, message: "La modification a été refusée. Rien n'a changé." };
		audit(active ? "giftcards.activated" : "giftcards.deactivated", {
			userId: session.identity.id,
			cardId: id,
		});
		return {
			ok: true,
			message: active
				? "Carte réactivée : elle peut de nouveau être utilisée."
				: "Carte désactivée : elle ne peut plus être utilisée. Son solde est conservé.",
		};
	});
}

// ---------------------------------------------------------------------------------------------
// Resend (payment staff: original recipient; owner: another address)
// ---------------------------------------------------------------------------------------------

export async function resendGiftCard(
	session: StaffSession,
	id: string,
	options: { email?: string } = {},
): Promise<GiftCardResult> {
	return withLock(`giftcards:card:${id}`, async () => {
		const loaded = await readGiftCard(session, id);
		if (loaded.status !== "ok") return DOWN;
		const card = loaded.data;
		if (!card) return { ok: false, message: "Carte cadeau introuvable." };
		if (!card.isActive)
			return { ok: false, message: "Cette carte est désactivée : elle ne peut pas être renvoyée." };
		const target = options.email?.trim().toLowerCase() || originalRecipient(card);
		if (!target || !isEmail(target))
			return { ok: false, message: "Aucune adresse e-mail n'est connue pour cette carte." };
		const last = lastSentAt(card.events);
		if (last !== null && Date.now() - last < RESEND_GUARD_MS)
			return {
				ok: false,
				message: "Cette carte vient d'être envoyée : attendez deux minutes avant de recommencer.",
			};
		const channel = await readStoreChannel(session);
		if (channel.status !== "ok") return DOWN;
		const result = await session.saleor(StudioGiftCardResendDocument, {
			variables: { input: { id, email: target, channel: channel.data.slug } },
		});
		if (!result.ok)
			return {
				ok: false,
				message:
					"La demande d'envoi n'a pas reçu de réponse. Vérifiez l'historique de la carte avant de recommencer.",
			};
		if (first(result.data.giftCardResend?.errors))
			return { ok: false, message: "L'envoi a été refusé. Rien n'a été envoyé." };
		audit("giftcards.resent", {
			userId: session.identity.id,
			cardId: id,
			recipientEmail: target,
			otherAddress: Boolean(options.email),
		});
		return { ok: true, message: "Carte cadeau renvoyée : l'envoi est pris en charge." };
	});
}

// ---------------------------------------------------------------------------------------------
// Order-linked restoration: a cancelled order gives back exactly what it used, once
// ---------------------------------------------------------------------------------------------

async function writeOrderClaim(session: StaffSession, orderId: string, key: string, value: string) {
	const result = await session.saleor(StudioOrderPrivateMetadataUpdateDocument, {
		variables: { id: orderId, input: [{ key, value }] },
	});
	return result.ok && !(result.data.updatePrivateMetadata?.errors?.length ?? 0);
}

const UNCLEAR_RESTORATION: GiftCardResult = {
	ok: false,
	message:
		"L'historique de la carte ne permet pas de savoir avec certitude si le recrédit interrompu a été appliqué : rien n'a été refait. La propriétaire vérifie l'historique de la carte sur cette commande et décide.",
};

/**
 * Claims one restoration on the order (with the card's latest event number), then asks Saleor.
 * The claim is written before Saleor is asked, so an interrupted request is found again and
 * judged from the card history (`restorationOutcome`), never repeated blindly.
 */
async function applyRestoration(
	session: StaffSession,
	orderId: string,
	number: number,
	claims: Restoration[],
	card: { id: string; events: readonly GiftCardEventLike[] },
	amount: number,
): Promise<{ ok: true; claims: Restoration[] } | { ok: false; result: GiftCardResult }> {
	const claim: Restoration = {
		card: card.id,
		amount,
		at: new Date().toISOString(),
		by: session.identity.email,
		status: "pending",
		after: latestEventNumber(card.events),
	};
	let next = [...claims.filter((item) => item.card !== card.id), claim];
	if (!(await writeOrderClaim(session, orderId, RESTORATIONS_KEY, JSON.stringify(next))))
		return { ok: false, result: DOWN };
	const result = await session.saleor(StudioGiftCardBalanceAdjustDocument, {
		variables: { id: card.id, amount },
	});
	if (!result.ok) {
		audit("giftcards.restore.uncertain", {
			userId: session.identity.id,
			orderNumber: number,
			cardId: card.id,
		});
		return {
			ok: false,
			result: {
				ok: false,
				message:
					"Le recrédit n'a pas été confirmé. Dans deux minutes, rechargez la commande : le Studio lit l'historique de la carte avant de proposer quoi que ce soit.",
			},
		};
	}
	if (first(result.data.giftCardBalanceAdjust?.errors)) {
		// Refused: nothing was applied, the claim is withdrawn.
		next = next.filter((item) => item.card !== card.id);
		await writeOrderClaim(session, orderId, RESTORATIONS_KEY, JSON.stringify(next));
		return { ok: false, result: { ok: false, message: "Le recrédit a été refusé. Rien n'a été modifié." } };
	}
	next = next.map((item) => (item.card === card.id ? { ...item, status: "done" as const } : item));
	await writeOrderClaim(session, orderId, RESTORATIONS_KEY, JSON.stringify(next));
	audit("giftcards.restored", { userId: session.identity.id, orderNumber: number, cardId: card.id, amount });
	return { ok: true, claims: next };
}

export async function restoreOrderGiftCards(session: StaffSession, number: number): Promise<GiftCardResult> {
	const loaded = await readOrder(session, number, { withMoney: false });
	if (loaded.status !== "ok") return DOWN;
	if (!loaded.data) return { ok: false, message: "Commande introuvable dans cette boutique." };
	const orderId = loaded.data.order.id;
	return withOrderLock(orderId, async () => {
		// Fresh, under the lock.
		const fresh = await readOrder(session, number, { withMoney: false });
		if (fresh.status !== "ok" || !fresh.data) return DOWN;
		const order = fresh.data.order;
		if (order.status !== "CANCELED" && order.status !== "EXPIRED")
			return { ok: false, message: "Seule une commande annulée peut recréditer une carte cadeau." };
		const cards = await readOrderGiftCards(session, order);
		if (cards.status !== "ok") return DOWN;
		let claims = parseRestorations(order.giftCardRestorations);
		const plan = restorationPlan(order.id, cards.data.used, claims);
		if (plan.length === 0)
			return { ok: false, message: "Aucune carte cadeau n'a été utilisée sur cette commande." };
		if (plan.some((line) => line.state === "en-cours"))
			return { ok: false, message: "Un recrédit est en cours : réessayez dans deux minutes." };
		// A claim found applied in Saleor's history is settled first (interrupted request).
		claims = claims.map((claim) =>
			claim.status === "pending" &&
			plan.some((line) => line.cardId === claim.card && line.state === "recreditee")
				? { ...claim, status: "done" as const }
				: claim,
		);
		const todo = plan.filter((line) => line.state === "a-recrediter");
		const unclear = plan.filter((line) => line.state === "a-verifier");
		for (const line of unclear)
			audit("giftcards.restore.unclear", {
				userId: session.identity.id,
				orderNumber: number,
				cardId: line.cardId,
			});
		if (todo.length === 0) {
			await writeOrderClaim(session, order.id, RESTORATIONS_KEY, JSON.stringify(claims));
			if (unclear.length > 0) return UNCLEAR_RESTORATION;
			audit("giftcards.restore.duplicate", { userId: session.identity.id, orderNumber: number });
			return {
				ok: true,
				message: "Les cartes cadeaux de cette commande sont déjà recréditées : rien n'a été ajouté.",
			};
		}
		const currency = cards.data.used[0]?.currentBalance.currency ?? "XOF";
		let restored = 0;
		for (const line of todo) {
			const card = cards.data.used.find((item) => item.id === line.cardId);
			if (!card) return DOWN;
			const applied = await applyRestoration(session, order.id, number, claims, card, line.used);
			if (!applied.ok) return applied.result;
			claims = applied.claims;
			restored += line.used;
		}
		const note =
			unclear.length > 0 ? " Un autre recrédit de cette commande reste à vérifier par la propriétaire." : "";
		return {
			ok: true,
			message: `${formatMoney(restored, currency)} recrédités sur la carte cadeau. Le montant réglé par Wave ou Orange Money se rembourse à part.${note}`,
		};
	});
}

/**
 * Owner's decision on a restoration whose outcome is unclear, after reading the card history
 * shown on the order: « applied » settles the claim without any change; « apply » gives the
 * amount back now, once, under a new claim.
 */
export async function resolveRestoration(
	session: StaffSession,
	number: number,
	cardId: string,
	decision: "applied" | "apply",
): Promise<GiftCardResult> {
	const loaded = await readOrder(session, number, { withMoney: false });
	if (loaded.status !== "ok") return DOWN;
	if (!loaded.data) return { ok: false, message: "Commande introuvable dans cette boutique." };
	const orderId = loaded.data.order.id;
	return withOrderLock(orderId, async () => {
		const fresh = await readOrder(session, number, { withMoney: false });
		if (fresh.status !== "ok" || !fresh.data) return DOWN;
		const order = fresh.data.order;
		if (order.status !== "CANCELED" && order.status !== "EXPIRED")
			return { ok: false, message: "Seule une commande annulée peut recréditer une carte cadeau." };
		const cards = await readOrderGiftCards(session, order);
		if (cards.status !== "ok") return DOWN;
		const claims = parseRestorations(order.giftCardRestorations);
		const line = restorationPlan(order.id, cards.data.used, claims).find((item) => item.cardId === cardId);
		const card = cards.data.used.find((item) => item.id === cardId);
		if (!line || !card || line.state !== "a-verifier")
			return { ok: false, message: "Ce recrédit n'est plus à vérifier : rechargez la commande." };
		const currency = card.currentBalance.currency;
		if (decision === "applied") {
			const next = claims.map((item) =>
				item.card === cardId
					? { ...item, status: "done" as const, resolvedBy: session.identity.email }
					: item,
			);
			if (!(await writeOrderClaim(session, order.id, RESTORATIONS_KEY, JSON.stringify(next)))) return DOWN;
			audit("giftcards.resolve.restore_confirmed", {
				userId: session.identity.id,
				orderNumber: number,
				cardId,
				amount: line.used,
			});
			return {
				ok: true,
				message: `Recrédit de ${formatMoney(line.used, currency)} confirmé d'après l'historique de la carte : rien n'a été ajouté.`,
			};
		}
		const applied = await applyRestoration(session, order.id, number, claims, card, line.used);
		if (!applied.ok) return applied.result;
		audit("giftcards.resolve.restore_applied", {
			userId: session.identity.id,
			orderNumber: number,
			cardId,
			amount: line.used,
		});
		return {
			ok: true,
			message: `${formatMoney(line.used, currency)} recrédités sur la carte cadeau, une seule fois.`,
		};
	});
}

// ---------------------------------------------------------------------------------------------
// Refund of a purchased card: deactivate, zero the balance, record what the zeroing removed
// ---------------------------------------------------------------------------------------------

const REFUND_REVIEW: GiftCardResult = {
	ok: false,
	message:
		"L'historique de la carte ne permet pas d'établir avec certitude le montant retiré par le remboursement : rien n'a été enregistré. La propriétaire vérifie l'historique de la carte sur cette commande.",
};

type PreparedRefund = {
	amount: number;
	read: number;
	currency: string;
	reference: string;
	method: string;
	resumed: boolean;
};

export async function refundGiftCardPurchase(
	session: StaffSession,
	number: number,
	input: Omit<RefundInput, "amount">,
): Promise<GiftCardResult> {
	const loaded = await readOrder(session, number, { withMoney: true });
	if (loaded.status !== "ok") return DOWN;
	if (!loaded.data) return { ok: false, message: "Commande introuvable dans cette boutique." };
	const orderId = loaded.data.order.id;
	const prepared = await withOrderLock(orderId, async (): Promise<GiftCardResult | PreparedRefund> => {
		const fresh = await readOrder(session, number, { withMoney: true });
		if (fresh.status !== "ok" || !fresh.data) return DOWN;
		const order = fresh.data.order;
		if (!order.lines.some((line) => line.variant?.product?.productType?.kind === "GIFT_CARD"))
			return { ok: false, message: "Cette commande ne contient pas de carte cadeau." };
		const cards = await readOrderGiftCards(session, order);
		if (cards.status !== "ok") return DOWN;
		if (cards.data.bought.length === 0)
			return {
				ok: false,
				message:
					"Aucune carte n'a encore été émise pour cette commande. Si elle n'est pas réglée, annulez-la à la place.",
			};
		const currency = cards.data.bought[0]!.currentBalance.currency;
		const existing = parseRefundClaim(order.giftCardRefund);
		const claim: GiftCardRefundClaim = existing ?? {
			at: new Date().toISOString(),
			by: session.identity.email,
			cards: cards.data.bought.map((card) => ({ id: card.id, deactivated: false, zeroed: null })),
			amount: null,
			recorded: false,
		};
		if (claim.recorded)
			return { ok: true, message: "Ce remboursement était déjà enregistré : rien n'a été ajouté." };
		if (claim.cards.some((entry) => entry.review)) return REFUND_REVIEW;
		const save = () => writeOrderClaim(session, order.id, GIFT_CARD_REFUND_KEY, JSON.stringify(claim));
		if (!(await save())) return DOWN;

		// 1. Deactivate every card first: no checkout can add it any more.
		let waited = false;
		for (const entry of claim.cards) {
			const card = cards.data.bought.find((item) => item.id === entry.id);
			if (!card || entry.deactivated) continue;
			if (card.isActive) {
				const result = await session.saleor(StudioGiftCardDeactivateDocument, { variables: { id: card.id } });
				if (!result.ok || first(result.data.giftCardDeactivate?.errors)) return UNCERTAIN;
				audit("giftcards.refund.card_deactivated", {
					userId: session.identity.id,
					orderNumber: number,
					cardId: card.id,
				});
				waited = true;
			}
			entry.deactivated = true;
			if (!(await save())) return DOWN;
		}
		// 2. An order validated just before the deactivation usually finishes within this wait.
		//    Not relied upon: the refunded amount is what step 3 actually removed.
		if (waited) await sleep(DEACTIVATION_SETTLE_MS);

		// 3. Zero each balance (native adjustment under Saleor's row lock; a deduction larger than
		//    the balance stops at zero) and read what it removed from Saleor's history entry.
		let read = 0;
		for (const entry of claim.cards) {
			if (entry.zeroed !== null) continue;
			const before = await readOrderGiftCards(session, order);
			if (before.status !== "ok") return DOWN;
			let card = before.data.bought.find((item) => item.id === entry.id);
			if (!card) return DOWN;
			if (entry.after === undefined || entry.after === null) {
				// The history mark is written before Saleor is asked.
				entry.after = latestEventNumber(card.events);
				entry.afterAt = new Date().toISOString();
				if (!(await save())) return DOWN;
			} else if (zeroingOutcome(card.events, entry.after).kind === "none") {
				// Resumed: nothing in the history yet. A request still running would show soon.
				if (Date.now() - Date.parse(entry.afterAt ?? claim.at) < RESTORATION_LEASE_MS)
					return {
						ok: false,
						message: "Un remboursement est en cours sur cette carte : réessayez dans deux minutes.",
					};
			}
			if (zeroingOutcome(card.events, entry.after).kind === "none" && card.currentBalance.amount > 0.0005) {
				read += card.currentBalance.amount;
				const result = await session.saleor(StudioGiftCardBalanceAdjustDocument, {
					variables: { id: card.id, amount: -card.currentBalance.amount },
				});
				if (!result.ok) return UNCERTAIN;
				if (first(result.data.giftCardBalanceAdjust?.errors))
					return { ok: false, message: "La mise à zéro du solde a été refusée. Rien n'a été remboursé." };
				const after = await readOrderGiftCards(session, order);
				if (after.status !== "ok") return UNCERTAIN;
				card = after.data.bought.find((item) => item.id === entry.id);
				if (!card) return UNCERTAIN;
			}
			const outcome = zeroingOutcome(card.events, entry.after);
			if (outcome.kind === "unclear") {
				entry.review = true;
				await save();
				audit("giftcards.refund.unclear", {
					userId: session.identity.id,
					orderNumber: number,
					cardId: card.id,
				});
				return REFUND_REVIEW;
			}
			if (outcome.kind === "none" && card.currentBalance.amount > 0.0005) return UNCERTAIN;
			// « none » with a zero balance: the card was entirely spent, nothing to remove.
			entry.zeroed = outcome.kind === "zeroed" ? outcome.removed : 0;
			audit("giftcards.refund.card_zeroed", {
				userId: session.identity.id,
				orderNumber: number,
				cardId: card.id,
				amount: entry.zeroed,
			});
			if (!(await save())) return DOWN;
		}
		claim.amount = claim.cards.reduce((sum, entry) => sum + (entry.zeroed ?? 0), 0);
		// 4. The reference is fixed at the first recording attempt: a retry (after a failure or a
		//    lost response) records under the same one, which Saleor and Studio de-duplicate.
		const resumed = Boolean(claim.reference);
		if (!claim.reference) {
			claim.reference = input.reference.trim();
			claim.method = input.method;
		}
		if (!(await save())) return DOWN;
		return {
			amount: claim.amount,
			read,
			currency,
			reference: claim.reference,
			method: claim.method ?? input.method,
			resumed,
		};
	});
	if ("ok" in prepared) return prepared;
	if (prepared.amount <= 0.0005) {
		return {
			ok: false,
			message:
				"La carte est désactivée et son solde est déjà entièrement utilisé : il n'y a rien à rembourser.",
		};
	}
	if (prepared.read > prepared.amount + 0.0005)
		audit("giftcards.refund.amount_reduced", {
			userId: session.identity.id,
			orderNumber: number,
			read: prepared.read,
			amount: prepared.amount,
		});
	// 5. The refund itself, for exactly what the zeroing removed (Studio's usual recording).
	const refund = await recordRefund(
		session,
		number,
		{
			...input,
			method: prepared.method,
			reference: prepared.reference,
			amount: prepared.amount,
			currency: prepared.currency,
		},
		{ giftCardRefund: prepared.amount },
	);
	const fresh = await readOrder(session, number, { withMoney: false });
	const claim = fresh.status === "ok" ? parseRefundClaim(fresh.data?.order.giftCardRefund) : null;
	if (refund.ok) {
		const already = /déjà enregistré/.test(refund.message);
		if (fresh.status === "ok" && fresh.data && claim)
			await writeOrderClaim(
				session,
				fresh.data.order.id,
				GIFT_CARD_REFUND_KEY,
				JSON.stringify({ ...claim, recorded: true }),
			);
		audit("giftcards.refund.recorded", {
			userId: session.identity.id,
			orderNumber: number,
			amount: prepared.amount,
		});
		const reduced =
			prepared.read > prepared.amount + 0.0005
				? ` Une commande a utilisé ${formatMoney(prepared.read - prepared.amount, prepared.currency)} de la carte pendant le remboursement : seul le reste a été enregistré.`
				: "";
		const reused =
			prepared.resumed && prepared.reference !== input.reference.trim()
				? ` Enregistré sous la référence ${prepared.reference}, saisie lors de la première tentative.`
				: "";
		if (already)
			return {
				ok: true,
				message: `Ce remboursement de ${formatMoney(prepared.amount, prepared.currency)} était déjà enregistré (référence ${prepared.reference}) : rien n'a été ajouté.`,
			};
		return {
			ok: true,
			message: `Carte désactivée et solde non utilisé de ${formatMoney(prepared.amount, prepared.currency)} remboursé.${reduced}${reused}`,
		};
	}
	// Refused on a field (nothing recorded): the reference may be corrected on the next attempt.
	if ("fieldErrors" in refund && refund.fieldErrors && fresh.status === "ok" && fresh.data && claim)
		await writeOrderClaim(
			session,
			fresh.data.order.id,
			GIFT_CARD_REFUND_KEY,
			JSON.stringify({ ...claim, reference: null, method: null }),
		);
	return refund;
}

/**
 * Owner's decision on a refund whose zeroing is unclear, after reading the card's balance
 * changes shown on the order: `movement` names the change that is the refund's zeroing (its
 * value is what gets recorded); « restart » says none is, and the zeroing starts again from now.
 */
export async function resolveRefund(
	session: StaffSession,
	number: number,
	cardId: string,
	choice: number | "restart",
): Promise<GiftCardResult> {
	const loaded = await readOrder(session, number, { withMoney: false });
	if (loaded.status !== "ok") return DOWN;
	if (!loaded.data) return { ok: false, message: "Commande introuvable dans cette boutique." };
	const orderId = loaded.data.order.id;
	return withOrderLock(orderId, async () => {
		const fresh = await readOrder(session, number, { withMoney: false });
		if (fresh.status !== "ok" || !fresh.data) return DOWN;
		const order = fresh.data.order;
		const claim = parseRefundClaim(order.giftCardRefund);
		const entry = claim?.cards.find((item) => item.id === cardId);
		if (!claim || !entry?.review || claim.recorded)
			return { ok: false, message: "Ce remboursement n'est plus à vérifier : rechargez la commande." };
		const cards = await readOrderGiftCards(session, order);
		if (cards.status !== "ok") return DOWN;
		const card = cards.data.bought.find((item) => item.id === cardId);
		if (!card) return DOWN;
		if (choice === "restart") {
			entry.after = null;
			entry.afterAt = null;
			entry.review = false;
			if (!(await writeOrderClaim(session, order.id, GIFT_CARD_REFUND_KEY, JSON.stringify(claim))))
				return DOWN;
			audit("giftcards.resolve.refund_restart", { userId: session.identity.id, orderNumber: number, cardId });
			return {
				ok: true,
				message:
					"Aucun retrait retenu : relancez « Rembourser la carte cadeau » pour remettre le solde actuel à zéro.",
			};
		}
		const movement = balanceMovementsAfter(card.events, entry.after ?? 0).find(
			(item) => item.number === choice && item.type === "BALANCE_ADJUSTED" && item.delta < 0,
		);
		if (!movement) return { ok: false, message: "Ce mouvement ne figure pas dans l'historique de la carte." };
		if (card.currentBalance.amount > 0.0005)
			return {
				ok: false,
				message:
					"La carte a encore un solde : choisissez « Aucun de ces mouvements » pour la remettre à zéro avant de rembourser.",
			};
		entry.zeroed = Math.round(-movement.delta * 100) / 100;
		entry.review = false;
		if (!(await writeOrderClaim(session, order.id, GIFT_CARD_REFUND_KEY, JSON.stringify(claim)))) return DOWN;
		audit("giftcards.resolve.refund_movement", {
			userId: session.identity.id,
			orderNumber: number,
			cardId,
			amount: entry.zeroed,
		});
		return {
			ok: true,
			message: `Retrait de ${formatMoney(entry.zeroed, card.currentBalance.currency)} retenu : relancez « Rembourser la carte cadeau » pour enregistrer ce montant.`,
		};
	});
}

export const newCreationRequest = () => randomUUID();
