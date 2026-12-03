/** Order-based metrics (pure). Statuses come straight from Saleor; nothing is re-derived. */
import type { MoneyValue } from "./payments";

export type OutstandingInput = { chargeStatus: string; totalBalance: MoneyValue };

export type Outstanding = {
	amount: number;
	orders: number;
	partiallyPaid: number;
	otherCurrencyOrders: number;
};

/**
 * Amount still owed: Saleor's `totalBalance` is charged − total (negative while money is
 * owed, taking granted refunds into account), so outstanding = max(0, −totalBalance).
 */
export function outstandingAmount(orders: ReadonlyArray<OutstandingInput>, currency: string): Outstanding {
	const result: Outstanding = { amount: 0, orders: 0, partiallyPaid: 0, otherCurrencyOrders: 0 };
	for (const order of orders) {
		if (order.totalBalance.currency !== currency) {
			result.otherCurrencyOrders++;
			continue;
		}
		const owed = Math.max(0, -order.totalBalance.amount);
		if (owed <= 0) continue;
		result.amount += owed;
		result.orders++;
		if (order.chargeStatus === "PARTIAL") result.partiallyPaid++;
	}
	result.amount = Math.round(result.amount * 100) / 100;
	return result;
}

export type PaymentTone = "pending" | "warning" | "success" | "info" | "neutral";
export type FulfilmentTone = "neutral" | "warning" | "info" | "success" | "danger";

export const PAYMENT_STATUS: Record<string, { label: string; tone: PaymentTone }> = {
	NONE: { label: "En attente de règlement", tone: "pending" },
	PARTIAL: { label: "Partiellement réglée", tone: "warning" },
	FULL: { label: "Réglée", tone: "success" },
	OVERCHARGED: { label: "Trop-perçu", tone: "info" },
};

/** Orders that will never be paid or prepared: nothing is expected from the customer. */
const CLOSED_STATUSES = new Set(["CANCELED", "EXPIRED"]);

/**
 * Payment status as shown in context. Saleor's charge status is kept as is; only an unpaid
 * order that is cancelled or expired is presented neutrally ("Aucun règlement"), since no
 * payment is awaited. Any money actually received on such an order keeps its normal status,
 * because it may still need a refund.
 */
export function paymentStatusFor(
	chargeStatus: string,
	orderStatus: string,
): { label: string; tone: PaymentTone; chargeStatus: string } | null {
	if (chargeStatus === "NONE" && CLOSED_STATUSES.has(orderStatus)) {
		return { label: "Aucun règlement", tone: "neutral", chargeStatus };
	}
	const status = PAYMENT_STATUS[chargeStatus];
	return status ? { ...status, chargeStatus } : null;
}

export const FULFILMENT_STATUS: Record<string, { label: string; tone: FulfilmentTone }> = {
	DRAFT: { label: "Brouillon", tone: "neutral" },
	UNCONFIRMED: { label: "À confirmer", tone: "warning" },
	UNFULFILLED: { label: "À préparer", tone: "warning" },
	PARTIALLY_FULFILLED: { label: "Partiellement expédiée", tone: "info" },
	FULFILLED: { label: "Expédiée", tone: "success" },
	PARTIALLY_RETURNED: { label: "Partiellement retournée", tone: "neutral" },
	RETURNED: { label: "Retournée", tone: "neutral" },
	CANCELED: { label: "Annulée", tone: "danger" },
	EXPIRED: { label: "Expirée", tone: "neutral" },
};
