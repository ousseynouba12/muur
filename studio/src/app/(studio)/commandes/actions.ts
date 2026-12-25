"use server";

import { authorize } from "@studio/lib/auth/session";
import type { Capability } from "@studio/lib/auth/permissions";
import { parseAmountInput } from "@studio/lib/orders/money";
import {
	acceptDeliveryArea,
	acceptGapLoss,
	cancelOrder,
	confirmOrder,
	fulfilOrder,
	markOrderReadyForPickup,
	resendOrderNotification,
	recordGapPayment,
	recordGapRefund,
	recordRefund,
	recordSettlement,
	type ActionResult,
} from "@studio/lib/orders/operations";
import { parseOrderNumber } from "@studio/lib/services/order";
import {
	confirmQuote,
	recheckQuote,
	setQuoteFee,
	waiveQuoteFee,
} from "@studio/lib/delivery/quote-operations";
import type { StaffSession } from "@studio/lib/auth/session";
import {
	refundGiftCardPurchase,
	resolveRefund,
	resolveRestoration,
	restoreOrderGiftCards,
} from "@studio/lib/giftcards/operations";

/**
 * Order mutations. Each action authorizes the capability on the server first, takes only
 * the order number and the merchant's input from the client (never ids or amounts it could
 * forge into another order), then re-reads the order from Saleor before acting.
 */
const DENIED: Record<string, string> = {
	unauthenticated: "Votre session a expiré. Reconnectez-vous puis réessayez.",
	missing_permission: "Votre compte n'a pas l'autorisation de faire cette opération.",
	missing_role: "Votre compte n'a pas l'autorisation de faire cette opération.",
	reauthentication_required: "Confirmez votre mot de passe dans « Mon compte » puis réessayez.",
};

async function guarded(
	capability: Capability,
	rawNumber: unknown,
	run: (session: StaffSession, number: number) => Promise<ActionResult>,
): Promise<ActionResult> {
	const auth = await authorize(capability);
	if (!auth.ok) return { ok: false, message: DENIED[auth.reason] ?? DENIED.missing_permission! };
	const number = typeof rawNumber === "string" ? parseOrderNumber(rawNumber) : null;
	if (number === null) return { ok: false, message: "Commande introuvable dans cette boutique." };
	try {
		return await run(auth.session, number);
	} catch (error) {
		console.error("[studio] order action failed:", error instanceof Error ? error.name : "unknown");
		return {
			ok: false,
			message: "Une erreur inattendue est survenue. Rechargez la commande pour vérifier son état.",
		};
	}
}

const text = (value: unknown, max = 200) => (typeof value === "string" ? value.slice(0, max) : "");

export async function confirmOrderAction(number: string): Promise<ActionResult> {
	return guarded("orders.confirm", number, (session, n) => confirmOrder(session, n));
}

export async function acceptDeliveryAreaAction(number: string): Promise<ActionResult> {
	return guarded("orders.deliveryReview", number, (session, n) => acceptDeliveryArea(session, n));
}

export async function cancelOrderAction(number: string): Promise<ActionResult> {
	return guarded("orders.cancel", number, (session, n) => cancelOrder(session, n));
}

export async function fulfilOrderAction(
	number: string,
	input: {
		lines: Record<string, number>;
		trackingNumber: string;
		notifyCustomer: boolean;
		requestId: string;
	},
): Promise<ActionResult> {
	return guarded("orders.fulfill", number, (session, n) => {
		const lines: Record<string, number> = {};
		for (const [id, quantity] of Object.entries(input?.lines ?? {}).slice(0, 200)) {
			if (typeof id === "string" && typeof quantity === "number") lines[id.slice(0, 200)] = quantity;
		}
		return fulfilOrder(session, n, {
			lines,
			trackingNumber: text(input?.trackingNumber, 120),
			notifyCustomer: input?.notifyCustomer === true,
			requestId: text(input?.requestId, 64) || null,
		});
	});
}

export async function recordSettlementAction(
	number: string,
	input: { method: string; amount: string; currency: string; reference: string; verified: boolean },
): Promise<ActionResult> {
	return guarded("orders.confirmPayment", number, (session, n) => {
		const currency = text(input?.currency, 3);
		return recordSettlement(session, n, {
			method: text(input?.method, 20),
			amount: parseAmountInput(text(input?.amount, 30), currency),
			currency,
			reference: text(input?.reference, 80),
			verified: input?.verified === true,
		});
	});
}

export async function recordRefundAction(
	number: string,
	input: {
		method: string;
		amount: string;
		currency: string;
		reference: string;
		reason: string;
		reasonReferenceId: string;
		confirmed: boolean;
	},
): Promise<ActionResult> {
	return guarded("orders.refund", number, (session, n) => {
		const currency = text(input?.currency, 3);
		return recordRefund(session, n, {
			method: text(input?.method, 20),
			amount: parseAmountInput(text(input?.amount, 30), currency),
			currency,
			reference: text(input?.reference, 80),
			reason: text(input?.reason, 300),
			reasonReferenceId: text(input?.reasonReferenceId, 200),
			confirmed: input?.confirmed === true,
		});
	});
}

/* « Tarif sur devis »: the payments role sets, re-checks and confirms a delivery request's fee. */

export async function setQuoteFeeAction(
	number: string,
	input: { amount: string; requestId: string },
): Promise<ActionResult> {
	return guarded("orders.deliveryQuote", number, (session, n) =>
		setQuoteFee(session, n, text(input?.amount, 30), text(input?.requestId, 64) || null),
	);
}

export async function recheckQuoteAction(number: string): Promise<ActionResult> {
	return guarded("orders.deliveryQuote", number, (session, n) => recheckQuote(session, n));
}

export async function confirmQuoteAction(
	number: string,
	input: { agreed: boolean; requestId: string },
): Promise<ActionResult> {
	return guarded("orders.deliveryQuote", number, (session, n) =>
		confirmQuote(session, n, {
			agreed: input?.agreed === true,
			requestId: text(input?.requestId, 64) || null,
		}),
	);
}

export async function waiveQuoteFeeAction(
	number: string,
	input: { confirm: boolean; reason: string },
): Promise<ActionResult> {
	return guarded("orders.deliveryQuote", number, (session, n) =>
		waiveQuoteFee(session, n, { confirm: input?.confirm === true, reason: text(input?.reason, 300) }),
	);
}

/* « Prête au retrait »: Studio state and one e-mail; the handover stays Saleor's fulfilment. */
export async function markReadyForPickupAction(
	number: string,
	input: { requestId: string },
): Promise<ActionResult> {
	return guarded("orders.fulfill", number, (session, n) =>
		markOrderReadyForPickup(session, n, text(input?.requestId, 64) || null),
	);
}

/* « Notifications de la cliente »: resend one e-mail (nothing else is repeated). Rights checked per kind. */
export async function resendNotificationAction(
	number: string,
	input: { kind: string; ref: string | null; requestId: string },
): Promise<ActionResult> {
	return guarded("orders.view", number, (session, n) =>
		resendOrderNotification(session, n, {
			kind: text(input?.kind, 20),
			ref: input?.ref ? text(input.ref, 120) : null,
			requestId: text(input?.requestId, 64) || null,
		}),
	);
}

/** A cancelled order gives back exactly what it used of each gift card, once (payment staff). */
export async function restoreGiftCardsAction(number: string): Promise<ActionResult> {
	return guarded("giftcards.restore", number, (session, n) => restoreOrderGiftCards(session, n));
}

/** Refund of a purchased gift card: deactivated first, then its unused balance (payment staff). */
export async function refundGiftCardAction(
	number: string,
	input: {
		method: unknown;
		reference: unknown;
		reason: unknown;
		reasonReferenceId: unknown;
		confirmed: unknown;
	},
): Promise<ActionResult> {
	return guarded("giftcards.refund", number, (session, n) =>
		refundGiftCardPurchase(session, n, {
			method: text(input.method, 40),
			currency: "XOF",
			reference: text(input.reference, 100),
			reason: text(input.reason, 200),
			reasonReferenceId: text(input.reasonReferenceId, 100),
			confirmed: input.confirmed === true,
		}),
	);
}

/** Owner: settles a restoration whose outcome the card history does not show without doubt. */
export async function resolveRestorationAction(
	number: string,
	cardId: unknown,
	decision: unknown,
): Promise<ActionResult> {
	if (decision !== "applied" && decision !== "apply")
		return { ok: false, message: "Choisissez une décision." };
	return guarded("giftcards.resolve", number, (session, n) =>
		resolveRestoration(session, n, text(cardId, 100), decision),
	);
}

/** Owner: names the balance change that is the refund's zeroing, or restarts the zeroing. */
export async function resolveRefundAction(
	number: string,
	cardId: unknown,
	choice: unknown,
): Promise<ActionResult> {
	const value =
		choice === "restart" ? "restart" : typeof choice === "number" && Number.isInteger(choice) ? choice : null;
	if (value === null) return { ok: false, message: "Choisissez un mouvement." };
	return guarded("giftcards.resolve", number, (session, n) =>
		resolveRefund(session, n, text(cardId, 100), value),
	);
}

/* « Écart carte cadeau »: the customer paid the uncovered amount (payments role). */
export async function recordGapPaymentAction(
	number: string,
	input: { method: string; amount: string; reference: string; requestId: string },
): Promise<ActionResult> {
	return guarded("giftcards.gap.settle", number, (session, n) =>
		recordGapPayment(session, n, {
			method: text(input?.method, 20),
			amount: text(input?.amount, 30),
			reference: text(input?.reference, 80),
			requestId: text(input?.requestId, 64) || null,
		}),
	);
}

/* « Écart carte cadeau »: the owner accepts the loss (reason required, recent sign-in). */
export async function acceptGapLossAction(
	number: string,
	input: { reason: string; requestId: string },
): Promise<ActionResult> {
	return guarded("giftcards.gap.writeoff", number, (session, n) =>
		acceptGapLoss(session, n, {
			reason: text(input?.reason, 400),
			requestId: text(input?.requestId, 64) || null,
		}),
	);
}

/* « Écart carte cadeau »: the merchant records the refund of a gap payment already made (cancelled order). */
export async function recordGapRefundAction(
	number: string,
	input: { method: string; reference: string; confirmed: boolean; requestId: string },
): Promise<ActionResult> {
	return guarded("orders.refund", number, (session, n) =>
		recordGapRefund(session, n, {
			method: text(input?.method, 20),
			reference: text(input?.reference, 80),
			confirmed: input?.confirmed === true,
			requestId: text(input?.requestId, 64) || null,
		}),
	);
}
