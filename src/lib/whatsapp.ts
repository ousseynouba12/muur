/**
 * WhatsApp click-to-chat helpers (https://wa.me). Pure functions — usable on the
 * server and in the browser. The link only opens a chat with a prefilled message;
 * it never attaches files (the customer adds their receipt in WhatsApp).
 */

const E164_DIGITS = /^[1-9]\d{7,14}$/;

/**
 * Normalize a configured number to wa.me digits (international format, no `+`,
 * spaces or dashes). Returns `null` for anything that is not a plausible E.164
 * number, so a typo hides the button instead of opening a chat with a stranger.
 */
export function normalizeWhatsAppNumber(raw: string | null | undefined): string | null {
	if (!raw) return null;
	let digits = raw.trim().replace(/[\s().-]/g, "");
	if (digits.startsWith("+")) digits = digits.slice(1);
	else if (digits.startsWith("00")) digits = digits.slice(2);
	return E164_DIGITS.test(digits) ? digits : null;
}

/** `https://wa.me/{number}?text=…` with the message URL-encoded, or `null` without a number. */
export function buildWhatsAppLink(number: string | null | undefined, message?: string): string | null {
	const digits = normalizeWhatsAppNumber(number);
	if (!digits) return null;
	const text = message?.trim();
	return text ? `https://wa.me/${digits}?text=${encodeURIComponent(text)}` : `https://wa.me/${digits}`;
}
