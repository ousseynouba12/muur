import { NextRequest } from "next/server";
import { verifyHmacSignature } from "@/lib/api-auth";
import { handleOrderFullyPaid } from "@/lib/custom/order-payment-notification";
import { extractOrderIdFromWebhookPayload } from "@/lib/order-notifications/payment-confirmation";
import { sanitizeLogValue } from "@/lib/saleor";

/**
 * Saleor ORDER_FULLY_PAID webhook → payment-confirmation e-mail (manual settlement).
 *
 * Saleor owns the e-mail: this route only asks its User emails plugin to send the
 * payment-confirmation template (see src/lib/custom/order-payment-notification.ts).
 * Setup: docs/murideen/EMAILS.md ("Paiement confirmé").
 *
 * Security: HMAC signature with SALEOR_NOTIFICATIONS_WEBHOOK_SECRET (no fallback secret),
 * event header must be order_fully_paid, and the order is re-read from Saleor — the body
 * is only used for the order id. Responses carry no order data.
 */
const EXPECTED_EVENT = "order_fully_paid";

export async function POST(request: NextRequest) {
	const rawBody = await request.text();
	if (
		!verifyHmacSignature(
			rawBody,
			request.headers.get("saleor-signature"),
			process.env.SALEOR_NOTIFICATIONS_WEBHOOK_SECRET,
		)
	) {
		return Response.json({ error: "Unauthorized" }, { status: 401 });
	}

	const event = request.headers.get("saleor-event")?.toLowerCase() ?? "";
	if (event !== EXPECTED_EVENT) {
		console.warn("[order-notifications] ignoring event", sanitizeLogValue(event));
		return Response.json({ ok: true, skipped: "unexpected_event" });
	}

	let orderId: string | null = null;
	try {
		orderId = extractOrderIdFromWebhookPayload(JSON.parse(rawBody));
	} catch {
		orderId = null;
	}
	if (!orderId) {
		return Response.json({ error: "Invalid payload" }, { status: 400 });
	}

	const result = await handleOrderFullyPaid(orderId);
	switch (result.status) {
		case "sent":
			console.log("[order-notifications] payment confirmation triggered for order", result.orderNumber);
			return Response.json({ ok: true, status: "sent" });
		case "skipped":
			console.log("[order-notifications] payment confirmation skipped:", result.reason);
			return Response.json({ ok: true, status: "skipped", reason: result.reason });
		case "failed":
			console.error("[order-notifications] payment confirmation failed:", sanitizeLogValue(result.message));
			// 503 → Saleor retries the delivery (up to 5 times with back-off).
			return Response.json({ ok: false }, { status: 503 });
	}
}
