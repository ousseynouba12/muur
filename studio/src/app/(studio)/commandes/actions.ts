"use server";

import { authorize } from "@studio/lib/auth/session";
import type { Capability } from "@studio/lib/auth/permissions";
import { parseAmountInput } from "@studio/lib/orders/money";
import {
	acceptDeliveryArea,
	cancelOrder,
	confirmOrder,
	fulfilOrder,
	markOrderReadyForPickup,
	resendOrderNotification,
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
