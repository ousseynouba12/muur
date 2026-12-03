import "server-only";

import {
	OrderPaymentConfirmationTriggerDocument,
	OrderPaymentNotificationClaimDocument,
	OrderPaymentNotificationReleaseDocument,
	OrderPaymentNotificationStateDocument,
} from "@/gql/graphql";
import { liveQuery, mutate } from "@/lib/saleor";
import {
	PAYMENT_CONFIRMATION_CLAIM_KEY,
	decidePaymentConfirmation,
	type PaymentConfirmationDecision,
} from "@/lib/order-notifications/payment-confirmation";

/**
 * Handles one ORDER_FULLY_PAID delivery: re-reads the order, and when the rules say so,
 * claims it (private metadata) and asks Saleor's User emails plugin to send its
 * payment-confirmation template. Saleor's Celery worker does the SMTP delivery; this
 * server holds no SMTP credentials.
 *
 * Authenticated with SALEOR_NOTIFICATIONS_APP_TOKEN (a dedicated Saleor App with
 * MANAGE_ORDERS only — required by externalNotificationTrigger). Server-only; never
 * reachable from the browser except through the signed webhook route.
 *
 * Retry contract with Saleor (5 retries with back-off on a non-2xx answer):
 * - `retry: true` → the route answers 5xx and Saleor delivers again;
 * - skips and successful triggers answer 2xx; the claim makes a retry a no-op.
 */
export type OrderPaidNotificationResult =
	| { status: "sent"; orderNumber: string }
	| { status: "skipped"; reason: Extract<PaymentConfirmationDecision, { send: false }>["reason"] }
	| { status: "failed"; retry: boolean; message: string };

export async function handleOrderFullyPaid(orderId: string): Promise<OrderPaidNotificationResult> {
	const token = process.env.SALEOR_NOTIFICATIONS_APP_TOKEN;
	if (!token) {
		return { status: "failed", retry: true, message: "SALEOR_NOTIFICATIONS_APP_TOKEN is not set" };
	}
	const headers = { Authorization: `Bearer ${token}` };

	const state = await liveQuery(OrderPaymentNotificationStateDocument, {
		variables: { id: orderId, claimKey: PAYMENT_CONFIRMATION_CLAIM_KEY },
		headers,
	});
	if (!state.ok) {
		return { status: "failed", retry: true, message: state.error.message };
	}
	const order = state.data.order;
	const decision = decidePaymentConfirmation(order);
	if (!decision.send || !order) {
		return { status: "skipped", reason: decision.send ? "order_not_found" : decision.reason };
	}

	const claimed = await mutate(OrderPaymentNotificationClaimDocument, {
		variables: {
			id: order.id,
			input: [
				{
					key: PAYMENT_CONFIRMATION_CLAIM_KEY,
					value: JSON.stringify({ at: new Date().toISOString(), via: "order_fully_paid_webhook" }),
				},
			],
		},
		headers,
		maxRetries: 0,
	});
	if (!claimed.ok || (claimed.data.updatePrivateMetadata?.errors?.length ?? 0) > 0) {
		return { status: "failed", retry: true, message: "could not record the notification claim" };
	}

	const triggered = await mutate(OrderPaymentConfirmationTriggerDocument, {
		variables: { channel: decision.channel, orderId: order.id },
		headers,
		maxRetries: 0,
	});
	const triggerErrors = triggered.ok ? (triggered.data.externalNotificationTrigger?.errors ?? []) : [];
	if (!triggered.ok || triggerErrors.length > 0) {
		// Release the claim so Saleor's retry can try again.
		await mutate(OrderPaymentNotificationReleaseDocument, {
			variables: { id: order.id, keys: [PAYMENT_CONFIRMATION_CLAIM_KEY] },
			headers,
			maxRetries: 0,
		}).catch(() => undefined);
		return {
			status: "failed",
			retry: true,
			message: triggered.ok ? (triggerErrors[0]?.message ?? "trigger refused") : triggered.error.message,
		};
	}

	return { status: "sent", orderNumber: order.number };
}
