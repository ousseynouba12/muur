/**
 * Fulfilment / lifecycle label from Saleor `OrderStatus`. Payment is a separate axis —
 * see `@/lib/order-payment-status` (`chargeStatus`).
 */
export type CustomerOrderStatusKey =
	| "UNFULFILLED"
	| "UNCONFIRMED"
	| "PARTIALLY_FULFILLED"
	| "FULFILLED"
	| "CANCELED"
	| "EXPIRED"
	| "RETURNED"
	| "PARTIALLY_RETURNED";

const CUSTOMER_ORDER_STATUS_KEYS: Record<string, CustomerOrderStatusKey> = {
	UNFULFILLED: "UNFULFILLED",
	UNCONFIRMED: "UNCONFIRMED",
	PARTIALLY_FULFILLED: "PARTIALLY_FULFILLED",
	FULFILLED: "FULFILLED",
	CANCELED: "CANCELED",
	EXPIRED: "EXPIRED",
	RETURNED: "RETURNED",
	PARTIALLY_RETURNED: "PARTIALLY_RETURNED",
};

export function getCustomerOrderStatusLabel(
	t: (key: CustomerOrderStatusKey) => string,
	status: string,
	statusDisplay: string,
): string {
	const key = CUSTOMER_ORDER_STATUS_KEYS[status];
	return key ? t(key) : statusDisplay;
}
