import { describe, expect, it } from "vitest";
import {
	decidePaymentConfirmation,
	extractOrderIdFromWebhookPayload,
	type PaymentNotificationOrderState,
} from "./payment-confirmation";

const paid: PaymentNotificationOrderState = {
	id: "T3JkZXI6MQ==",
	chargeStatus: "FULL",
	userEmail: "client@example.com",
	channel: { slug: "default-channel" },
	claim: null,
	events: [{ type: "PLACED", emailType: null }],
};

describe("decidePaymentConfirmation", () => {
	it("sends for a fully paid order with a recipient", () => {
		expect(decidePaymentConfirmation(paid)).toEqual({ send: true, channel: "default-channel" });
		expect(decidePaymentConfirmation({ ...paid, chargeStatus: "OVERCHARGED" }).send).toBe(true);
	});

	it("never sends for an unpaid or partially paid order, whatever the webhook said", () => {
		expect(decidePaymentConfirmation({ ...paid, chargeStatus: "NONE" })).toEqual({
			send: false,
			reason: "not_fully_paid",
		});
		expect(decidePaymentConfirmation({ ...paid, chargeStatus: "PARTIAL" }).send).toBe(false);
	});

	it("does not send twice", () => {
		expect(
			decidePaymentConfirmation({
				...paid,
				events: [{ type: "EMAIL_SENT", emailType: "PAYMENT_CONFIRMATION" }],
			}),
		).toEqual({ send: false, reason: "already_sent" });
		expect(decidePaymentConfirmation({ ...paid, claim: '{"at":"2026-12-02T00:00:00Z"}' })).toEqual({
			send: false,
			reason: "already_triggered",
		});
		// Another e-mail type does not count.
		expect(
			decidePaymentConfirmation({
				...paid,
				events: [{ type: "EMAIL_SENT", emailType: "ORDER_CONFIRMATION" }],
			}).send,
		).toBe(true);
	});

	it("skips missing orders and recipients", () => {
		expect(decidePaymentConfirmation(null)).toEqual({ send: false, reason: "order_not_found" });
		expect(decidePaymentConfirmation({ ...paid, userEmail: " " })).toEqual({
			send: false,
			reason: "no_recipient",
		});
	});
});

describe("extractOrderIdFromWebhookPayload", () => {
	it("reads subscription and legacy payloads", () => {
		expect(extractOrderIdFromWebhookPayload({ order: { id: "T3JkZXI6MQ==" } })).toBe("T3JkZXI6MQ==");
		expect(extractOrderIdFromWebhookPayload([{ id: "T3JkZXI6MQ==", type: "Order" }])).toBe("T3JkZXI6MQ==");
	});

	it("rejects anything else", () => {
		expect(extractOrderIdFromWebhookPayload(null)).toBeNull();
		expect(extractOrderIdFromWebhookPayload({ order: { id: 42 } })).toBeNull();
		expect(extractOrderIdFromWebhookPayload({ order: { id: "<script>" } })).toBeNull();
	});
});
