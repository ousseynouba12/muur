"use server";

import { cookies } from "next/headers";
import { refresh } from "next/cache";
import { signOutSession } from "@/lib/auth/bff-server";
import { mutate } from "@/lib/saleor";
import {
	CheckoutAddLineDocument,
	CheckoutDeleteLinesDocument,
	CheckoutLinesUpdateDocument,
} from "@/gql/graphql";
import { emitCommerceEvent } from "@/lib/analytics/emit.server";
import * as Checkout from "@/lib/checkout";
import { cartComposition } from "@/lib/gift-cards/rules";
import { CART_NOTICE_COOKIE, CART_NOTICE_GIFT_CARD_SEPARATE } from "@/lib/gift-cards/cart-notice";
import { syncAutoOffer } from "@/lib/custom/auto-offer-sync";
import { reconcileNationalDelivery } from "@/lib/custom/national-delivery-sync";

/**
 * « Offre sur le panier » and « Livraison offerte partout au Sénégal »: re-evaluated after every cart
 * change (best effort; both are checked again before ordering).
 */
async function refreshAutoOffer(checkoutId: string) {
	try {
		await syncAutoOffer(checkoutId);
	} catch (error) {
		console.warn(
			"[auto-offers] could not re-evaluate the cart offer",
			error instanceof Error ? error.name : "unknown",
		);
	}
	try {
		await reconcileNationalDelivery(checkoutId);
	} catch (error) {
		console.warn(
			"[delivery] could not reconcile the national free delivery",
			error instanceof Error ? error.name : "unknown",
		);
	}
}

// Private state (session/cart cookies) lives in dynamic holes that read cookies at
// request time — it is never in the shared cache, so there is nothing global to
// invalidate. `refresh()` re-renders the acting user's route in the action response;
// `revalidatePath` here would purge shared static shells for every visitor (a
// sitewide regeneration bill per cart click). Cross-tab sync is client-side via
// `bumpChromeVersion()` — see src/lib/chrome-sync.ts and the `paper-vercel-cost` rule.

/**
 * SDK `signOut` only clears cookies for the current NEXT_PUBLIC_SALEOR_API_URL.
 * Cookies minted against a previously configured Saleor instance keep matching
 * `hasAuthSession()`'s marker scan, wedging the header in "unavailable" — sweep
 * every Saleor auth cookie regardless of API URL.
 */
async function clearAllSaleorAuthCookies() {
	const cookieStore = await cookies();
	for (const cookie of cookieStore.getAll()) {
		if (cookie.name.includes("saleor_auth")) {
			cookieStore.delete(cookie.name);
		}
	}
}

/** Callers hard-navigate afterwards (see `useLogout`), which picks up the cleared cookies. */
export async function logout() {
	const cookieStore = await cookies();

	for (const cookie of cookieStore.getAll()) {
		if (!cookie.name.startsWith("checkoutId-") || !cookie.value) {
			continue;
		}
		await Checkout.detachCustomer(cookie.value);
	}

	await signOutSession();
	await clearAllSaleorAuthCookies();
}

export async function saveCheckoutId(channel: string, checkoutId: string) {
	await Checkout.saveIdToCookie(channel, checkoutId);
}

/**
 * Clear the checkout cookie after a successful order.
 * Call after checkoutComplete succeeds — typically after navigating to order confirmation.
 * Never revalidates `/checkout` (that remounts the flow and resets the step mid-payment).
 */
export async function clearCheckout(channel: string) {
	"use server";
	await Checkout.clearCheckoutCookie(channel);
	refresh();
}

export async function deleteCartLine(checkoutId: string, lineId: string) {
	const result = await mutate(CheckoutDeleteLinesDocument, {
		variables: {
			checkoutId,
			lineIds: [lineId],
		},
	});

	if (result.ok) {
		const checkout = result.data.checkoutLinesDelete?.checkout;
		if (checkout && checkout.lines.length === 0) {
			await Checkout.clearCheckoutCookie(checkout.channel.slug);
		} else {
			await refreshAutoOffer(checkoutId);
		}
	}

	refresh();
}

export async function updateCartLineQuantity(checkoutId: string, lineId: string, quantity: number) {
	if (quantity < 1) {
		return deleteCartLine(checkoutId, lineId);
	}

	const updated = await mutate(CheckoutLinesUpdateDocument, {
		variables: {
			checkoutId,
			lines: [{ lineId, quantity }],
		},
	});
	if (updated.ok) await refreshAutoOffer(checkoutId);

	refresh();
}

/** Add a variant to the channel cart. Private refresh only — never busts the shared cache. */
export async function addVariantToCart(input: {
	channel: string;
	localeSlug: string;
	variantId: string;
	value?: number;
	currency?: string;
}) {
	const checkout = await Checkout.findOrCreate({
		checkoutId: await Checkout.getIdFromCookies(input.channel),
		channel: input.channel,
		localeSlug: input.localeSlug,
	});

	if (!checkout) {
		console.error("Add to cart: Failed to create checkout");
		return;
	}

	await Checkout.saveIdToCookie(input.channel, checkout.id);

	const addResult = await mutate(CheckoutAddLineDocument, {
		variables: {
			id: checkout.id,
			productVariantId: decodeURIComponent(input.variantId),
		},
	});

	if (!addResult.ok) {
		console.error("Add to cart failed:", addResult.error.message);
		return;
	}

	if (addResult.data.checkoutLinesAdd?.errors?.length) {
		console.error("Add to cart failed:", addResult.data.checkoutLinesAdd.errors);
		return;
	}

	// Gift cards are bought on their own: an addition that would mix them with other items is
	// taken back, and the button says why (a one-minute notice read in the browser only).
	const lines = addResult.data.checkoutLinesAdd?.checkout?.lines ?? [];
	if (cartComposition(lines).mixed) {
		const variantId = decodeURIComponent(input.variantId);
		const added = lines.find((line) => line.variant.id === variantId);
		if (added && added.quantity > 1) {
			await mutate(CheckoutLinesUpdateDocument, {
				variables: { checkoutId: checkout.id, lines: [{ lineId: added.id, quantity: added.quantity - 1 }] },
			});
		} else if (added) {
			await mutate(CheckoutDeleteLinesDocument, {
				variables: { checkoutId: checkout.id, lineIds: [added.id] },
			});
		}
		(await cookies()).set(CART_NOTICE_COOKIE, CART_NOTICE_GIFT_CARD_SEPARATE, {
			maxAge: 60,
			path: "/",
			sameSite: "lax",
			httpOnly: false,
		});
		refresh();
		return;
	}

	await refreshAutoOffer(checkout.id);

	emitCommerceEvent({
		name: "product_added_to_cart",
		channel: input.channel,
		value: input.value ?? 0,
		currency: input.currency ?? "",
	});

	refresh();
}
