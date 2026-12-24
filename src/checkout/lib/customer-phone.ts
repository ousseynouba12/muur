/**
 * The customer's phone number (required for delivery and pickup: the merchant coordinates the
 * delivery and announces pickups by phone or WhatsApp).
 *
 * Checked on the server before an address reaches Saleor:
 * - international form: `+` or `00`, then 8 to 15 digits (E.164);
 * - Senegal: the 9-digit national form (77 123 45 67, 33 822 00 00) becomes +221…;
 * - other countries' national forms are passed on: Saleor parses them with the address country
 *   (`06 12 34 56 78` in France → +33612345678) and refuses invalid ones.
 * Saleor then stores the E.164 form on the address, and copies the address onto the order.
 *
 * Pure module.
 */

export type PhoneCheck = { ok: true; value: string } | { ok: false; reason: "required" | "invalid" };

const SEPARATORS = /[\s().\-/]/g;

export function checkCustomerPhone(
	raw: string | null | undefined,
	country: string | null | undefined,
): PhoneCheck {
	const text = (raw ?? "").trim();
	if (!text) return { ok: false, reason: "required" };
	let compact = text.replace(SEPARATORS, "");
	if (compact.startsWith("00")) compact = `+${compact.slice(2)}`;
	if (compact.startsWith("+")) {
		if (!/^\+[1-9]\d{7,14}$/.test(compact)) return { ok: false, reason: "invalid" };
		// Senegalese numbers never start with 0 after the country code.
		if (compact.startsWith("+2210")) return { ok: false, reason: "invalid" };
		return { ok: true, value: compact };
	}
	if (!/^\d+$/.test(compact)) return { ok: false, reason: "invalid" };
	const code = (country ?? "").toUpperCase();
	if (code === "SN") {
		const national = compact.startsWith("221") && compact.length === 12 ? compact.slice(3) : compact;
		return /^[37]\d{8}$/.test(national)
			? { ok: true, value: `+221${national}` }
			: { ok: false, reason: "invalid" };
	}
	// National form of another country: Saleor validates it with that country's rules.
	return compact.length >= 6 && compact.length <= 15
		? { ok: true, value: compact }
		: { ok: false, reason: "invalid" };
}
