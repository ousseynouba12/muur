import { NextRequest } from "next/server";
import { verifyHmacSignature } from "@/lib/api-auth";
import { filterShippingResponse, readFilterShippingPayload } from "@/lib/custom/delivery-filter";
import { sanitizeLogValue } from "@/lib/saleor";

/**
 * Saleor CHECKOUT_FILTER_SHIPPING_METHODS (synchronous) → delivery areas enforced by Saleor.
 * Logic and limits: src/lib/custom/delivery-filter.ts and docs/murideen/DELIVERY.md.
 *
 * Security: HMAC signature with SALEOR_SHIPPING_FILTER_WEBHOOK_SECRET (no fallback secret) and
 * the event header. The response only lists method ids to exclude; it carries no customer data
 * and nothing is logged about the address.
 */
const EXPECTED_EVENT = "checkout_filter_shipping_methods";

export async function POST(request: NextRequest) {
	const rawBody = await request.text();
	if (
		!verifyHmacSignature(
			rawBody,
			request.headers.get("saleor-signature"),
			process.env.SALEOR_SHIPPING_FILTER_WEBHOOK_SECRET,
		)
	) {
		return Response.json({ error: "Unauthorized" }, { status: 401 });
	}
	const event = request.headers.get("saleor-event")?.toLowerCase() ?? "";
	if (event !== EXPECTED_EVENT) {
		console.warn("[delivery-filter] ignoring event", sanitizeLogValue(event));
		return Response.json({ excluded_methods: [] });
	}
	let body: unknown;
	try {
		body = JSON.parse(rawBody);
	} catch {
		return Response.json({ error: "Invalid payload" }, { status: 400 });
	}
	const payload = readFilterShippingPayload(body);
	if (!payload) {
		console.error(
			"[delivery-filter] payload without checkout or shipping methods (check the subscription query)",
		);
		return Response.json({ error: "Invalid payload" }, { status: 400 });
	}
	return Response.json(filterShippingResponse(payload));
}
