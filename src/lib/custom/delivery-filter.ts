/**
 * Saleor CHECKOUT_FILTER_SHIPPING_METHODS (synchronous webhook) → which shipping methods the
 * checkout may use, from the merchant's delivery areas (`murideen.delivery`).
 *
 * Saleor calls this whenever it (re)computes a checkout's delivery options: after an address,
 * cart or voucher change, when the stored options are older than CHECKOUT_DELIVERY_OPTIONS_TTL,
 * on `deliveryOptionsCalculate`, and when completing a checkout whose options are stale. Saleor
 * then refuses an excluded method in `checkoutDeliveryMethodUpdate` and in `checkoutComplete`,
 * whoever calls them (storefront or anyone using the public API directly).
 *
 * Everything needed arrives in the payload (subscription query in docs/murideen/DELIVERY.md):
 * the checkout's channel slug and `murideen.delivery` metadata, the shipping address city and
 * country, the candidate method ids, and the cart lines' original totals and shipping requirement
 * (national free delivery, src/lib/merchant-settings/free-delivery.ts). No Saleor request is made here: no recursion, no token, one fast
 * answer. Channels without delivery areas get no exclusion (default-channel is unchanged).
 *
 * Pure module.
 */
import { excludedShippingMethods, parseDeliverySettings } from "@/lib/merchant-settings/delivery";
import { checkoutEligibilityLines, type EligibilityLine } from "@/lib/merchant-settings/free-delivery";

export type FilterShippingPayload = {
	channel: string | null;
	settingsRaw: string | null;
	city: string | null;
	country: string | null;
	methodIds: string[];
	/** Original line totals; null when the subscription does not carry them (never free then). */
	lines: EligibilityLine[] | null;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === "object" && value !== null && !Array.isArray(value);

/** Read the subscription payload (`{ checkout, shippingMethods }`, possibly wrapped). */
export function readFilterShippingPayload(body: unknown): FilterShippingPayload | null {
	let event: unknown = body;
	if (Array.isArray(event)) event = event[0];
	if (isRecord(event) && isRecord(event.data)) event = event.data;
	if (isRecord(event) && isRecord(event.event)) event = event.event;
	if (!isRecord(event) || !Array.isArray(event.shippingMethods)) return null;
	const checkout = isRecord(event.checkout) ? event.checkout : null;
	if (!checkout) return null;
	const channel = isRecord(checkout.channel) ? checkout.channel : null;
	const address = isRecord(checkout.shippingAddress) ? checkout.shippingAddress : null;
	const methodIds = event.shippingMethods
		.map((method) => (isRecord(method) && typeof method.id === "string" ? method.id : null))
		.filter((id): id is string => id !== null);
	return {
		channel: channel && typeof channel.slug === "string" ? channel.slug : null,
		settingsRaw: channel && typeof channel.metafield === "string" ? channel.metafield : null,
		city: address && typeof address.city === "string" ? address.city : null,
		country:
			address && isRecord(address.country) && typeof address.country.code === "string"
				? address.country.code
				: null,
		methodIds,
		lines: Array.isArray(checkout.lines)
			? checkoutEligibilityLines(
					checkout.lines.map((line) => {
						const value = isRecord(line) ? line : {};
						const money = isRecord(value.undiscountedTotalPrice) ? value.undiscountedTotalPrice : null;
						return {
							requiresShipping: typeof value.requiresShipping === "boolean" ? value.requiresShipping : null,
							undiscountedTotalPrice:
								money && typeof money.amount === "number" ? { amount: money.amount } : null,
						};
					}),
				)
			: null,
	};
}

/** The response body Saleor expects. Unreadable delivery settings exclude every method. */
export function filterShippingResponse(payload: FilterShippingPayload) {
	return excludedShippingMethods(
		parseDeliverySettings(payload.settingsRaw),
		payload.methodIds,
		{ city: payload.city, country: payload.country },
		{ lines: payload.lines },
	);
}
