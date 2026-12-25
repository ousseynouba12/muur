/**
 * One-minute notice set by the add-to-cart action when it takes back an addition (gift cards are
 * bought on their own). Read and cleared in the browser only, so no cached page reads cookies.
 */
export const CART_NOTICE_COOKIE = "murideen_cart_notice";
export const CART_NOTICE_GIFT_CARD_SEPARATE = "gift-card-separate";

/** Reads and clears the notice (browser only); null when there is none. */
export function takeCartNotice(): string | null {
	if (typeof document === "undefined") return null;
	const entry = document.cookie.split("; ").find((part) => part.startsWith(`${CART_NOTICE_COOKIE}=`));
	if (!entry) return null;
	document.cookie = `${CART_NOTICE_COOKIE}=; Max-Age=0; Path=/; SameSite=Lax`;
	return decodeURIComponent(entry.slice(CART_NOTICE_COOKIE.length + 1));
}
