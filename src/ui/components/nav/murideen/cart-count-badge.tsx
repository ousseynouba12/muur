import * as Checkout from "@/lib/checkout";

/**
 * Server-rendered cart quantity badge for the bottom navigation (cookie-dynamic,
 * render inside Suspense). Decorative — the tab's accessible name says "Panier".
 */
export async function CartCountBadge({ channel, localeSlug }: { channel: string; localeSlug: string }) {
	const checkoutId = await Checkout.getIdFromCookies(channel);
	const checkout = checkoutId ? await Checkout.find(checkoutId, localeSlug) : null;
	const count = checkout ? checkout.lines.reduce((sum, line) => sum + line.quantity, 0) : 0;
	if (count === 0) return null;

	return (
		<span
			key={count}
			aria-hidden="true"
			className="absolute -right-2 -top-1.5 flex h-4 min-w-4 animate-cart-badge-pop items-center justify-center rounded-full bg-primary px-1 text-[0.625rem] font-semibold text-primary-foreground"
		>
			{count > 9 ? "9+" : count}
		</span>
	);
}
