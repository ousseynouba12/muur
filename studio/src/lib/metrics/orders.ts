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

// Status labels moved to @studio/lib/orders/business-status (one model for badges, filters
// and counters).
