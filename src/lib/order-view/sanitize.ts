export type OrderViewAccess = "public" | "verified";

type OrderViewSanitizable = {
	userEmail?: string | null;
	shippingAddress?: unknown;
	billingAddress?: unknown;
	deliveryMethod?: unknown;
	deliveryInfo?: unknown;
	voucher?: { code?: string | null } | null;
	fulfillments?: unknown;
	isPaid?: unknown;
	chargeStatus?: unknown;
	authorizeStatus?: unknown;
	totalBalance?: unknown;
	totalCaptured?: unknown;
};

const QUOTE_FLAG_KEYS = [
	"murideen_delivery_quote",
	"murideen_delivery_quote_confirmed",
	// Gift card order flag and value of gift cards used: amounts, no personal data.
	"murideen_gift_card_order",
	"murideen_gift_card_label",
] as const;

function quoteFlagsOnly(info: unknown): Record<string, string> | null {
	if (typeof info !== "object" || info === null) return null;
	const source = info as Record<string, unknown>;
	const kept: Record<string, string> = {};
	for (const key of QUOTE_FLAG_KEYS) if (typeof source[key] === "string") kept[key] = source[key] as string;
	return Object.keys(kept).length > 0 ? kept : null;
}

/**
 * Strip PII before the order crosses to the client. Public = shop window
 * (lines + totals + status). Verified still drops voucher codes (cash).
 */
export function sanitizeOrderForClient<T extends OrderViewSanitizable>(order: T, access: OrderViewAccess): T {
	if (access === "public") {
		return {
			...order,
			userEmail: null,
			shippingAddress: null,
			billingAddress: null,
			deliveryMethod: null,
			// Only the « fee to be confirmed » and gift card flags (no personal data): the public summary
			// must never show an unconfirmed delivery fee as free, nor a gift card order as shipped.
			deliveryInfo: quoteFlagsOnly(order.deliveryInfo),
			voucher: null,
			fulfillments: [],
			isPaid: null,
			chargeStatus: null,
			authorizeStatus: null,
			totalBalance: null,
			totalCaptured: null,
		};
	}

	return {
		...order,
		voucher: null,
	};
}

export function billingCityCountry(
	address: {
		city?: string | null;
		country?: { country?: string | null } | null;
	} | null,
): string | null {
	if (!address) {
		return null;
	}

	const parts = [address.city, address.country?.country].filter(Boolean);
	return parts.length > 0 ? parts.join(", ") : null;
}
