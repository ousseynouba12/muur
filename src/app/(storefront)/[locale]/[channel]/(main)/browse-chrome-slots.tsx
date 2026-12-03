import { Suspense } from "react";
import { cookies } from "next/headers";
import { io } from "next/cache";
import { getAnnouncementBarProps, getStorefrontContent } from "@/lib/content/server";
import { CartDrawerWrapper } from "@/ui/components/cart/cart-drawer-wrapper";
import { CartNavItem } from "@/ui/components/nav/components/cart-nav-item";
import { MobileMenu } from "@/ui/components/nav/components/mobile-menu";
import { BottomNav } from "@/ui/components/nav/murideen/bottom-nav";
import { CartCountBadge } from "@/ui/components/nav/murideen/cart-count-badge";
import { MobileNavigation } from "@/ui/components/nav/murideen/mobile-navigation";
import { PrimaryNav } from "@/ui/components/nav/murideen/primary-nav";
import { getCategoryTree } from "@/lib/custom/storefront-merch";
import { HeaderChromeSync } from "@/ui/components/nav/components/user-menu/header-chrome-sync";
import { UserMenuServer } from "@/ui/components/nav/components/user-menu/user-menu-server";
import { AnnouncementBar } from "@/ui/sections/announcement-bar/announcement-bar";
import { DismissibleAnnouncementBar } from "@/ui/sections/announcement-bar/announcement-bar-slot";

export type BrowseRouteParams = Promise<{ locale: string; channel: string }>;

/** Cached announcement copy + policy interpolation; nested Suspense for dismiss cookie. */
export async function AnnouncementBarSlot({ params }: { params: BrowseRouteParams }) {
	const { locale, channel } = await params;
	const announcement = await getAnnouncementBarProps(channel, locale);

	if (announcement.enabled === false || !announcement.message.trim()) {
		return null;
	}

	const props = {
		id: announcement.id,
		message: announcement.message,
		href: announcement.href,
		linkLabel: announcement.linkLabel,
		dismissible: announcement.dismissible,
	};

	if (!props.dismissible) {
		return <AnnouncementBar {...props} />;
	}

	return (
		<Suspense fallback={<AnnouncementBar {...props} />}>
			<DismissibleAnnouncementBar {...props} />
		</Suspense>
	);
}

/**
 * Cart drawer surface copy (cached) + live checkout (cookies).
 * `getStorefrontContent` is also called in Header/Footer/getAnnouncementBarProps — all
 * `"use cache"` with the same key; Next.js dedupes per request, not four Saleor round-trips.
 */
export async function CartDrawerSlot({ params }: { params: BrowseRouteParams }) {
	const { locale: localeSlug, channel } = await params;
	const content = await getStorefrontContent(channel, localeSlug);

	return (
		<CartDrawerWrapper
			channel={channel}
			localeSlug={localeSlug}
			cart={content.surfaces.cart}
			policies={content.policies}
		/>
	);
}

/**
 * Cookie/session header actions (user menu + cart badge) in one dynamic slot.
 * Auth SDK expiry uses `Date.now()` — a single `io()` boundary before both avoids PPF
 * misattributing the clock read to a sibling Suspense (e.g. cart badge vs user menu).
 */
export async function HeaderActionsSlot({ params }: { params: BrowseRouteParams }) {
	await cookies();
	await io();

	const { locale, channel } = await params;

	return (
		<>
			{/* Profile lives in the bottom navigation below lg. */}
			<div className="hidden lg:block">
				<HeaderChromeSync>
					<UserMenuServer locale={locale} channel={channel} />
				</HeaderChromeSync>
			</div>
			<CartNavItem channel={channel} localeSlug={locale} />
		</>
	);
}

/**
 * Mobile menu sheet (< lg): primary navigation + the Saleor category tree under
 * "Boutique". The tree is a cached read (`getCategoryTree`), shared with the desktop
 * dropdown and the catalogue pills.
 */
export async function HeaderMobileMenu({ params }: { params: BrowseRouteParams }) {
	const { locale, channel } = await params;
	const categories = await getCategoryTree(channel, locale);
	return (
		<MobileMenu>
			<MobileNavigation categories={categories} />
		</MobileMenu>
	);
}

/** Fallback while the tree streams: same menu, Boutique as a plain link. */
export function HeaderMobileMenuFallback() {
	return (
		<MobileMenu>
			<MobileNavigation categories={[]} />
		</MobileMenu>
	);
}

/** Desktop primary navigation with the category dropdown under "Boutique". */
export async function PrimaryNavSlot({
	params,
	className,
}: {
	params: BrowseRouteParams;
	className?: string;
}) {
	const { locale, channel } = await params;
	const categories = await getCategoryTree(channel, locale);
	return <PrimaryNav className={className} categories={categories} />;
}

/** Bottom navigation (< lg) with the live cart quantity in its own dynamic hole. */
export function BottomNavSlot({ params }: { params: BrowseRouteParams }) {
	return (
		<BottomNav
			cartBadge={
				<Suspense fallback={null}>
					<BottomNavCartBadge params={params} />
				</Suspense>
			}
		/>
	);
}

async function BottomNavCartBadge({ params }: { params: BrowseRouteParams }) {
	await cookies();
	const { locale, channel } = await params;
	return <CartCountBadge channel={channel} localeSlug={locale} />;
}
