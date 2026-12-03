import { Suspense } from "react";
import { Logo } from "@/ui/components/logo";
import { Logo as SharedLogo } from "@/ui/components/shared/logo";
import { FavoritesNavLink } from "@/ui/components/nav/murideen/favorites-nav-link";
import { PrimaryNav } from "@/ui/components/nav/murideen/primary-nav";
import { SearchOverlay } from "@/ui/components/nav/murideen/search-overlay";
import {
	HeaderActionsSlot,
	HeaderMobileMenu,
	HeaderMobileMenuFallback,
	PrimaryNavSlot,
	type BrowseRouteParams,
} from "./browse-chrome-slots";

function HeaderActionsSkeleton() {
	return (
		<>
			<div className="hidden h-11 w-11 lg:block" aria-hidden="true" />
			<div className="h-11 w-11" aria-hidden="true" />
		</>
	);
}

function HeaderLogoFallback() {
	return (
		<div className="flex shrink-0 items-center" aria-hidden="true">
			<SharedLogo ariaLabel="" />
		</div>
	);
}

/**
 * MURIDEEN header.
 * - Desktop (lg+): wordmark · Accueil / Boutique / Collections / À propos · search,
 *   favourites, account, bag.
 * - Mobile: wordmark · search, bag, menu. Favourites + profile live in the bottom nav.
 * Static chrome renders immediately; only the cookie-dependent actions stream.
 */
export function BrowseHeaderFrame({ params }: { params: BrowseRouteParams }) {
	return (
		<header
			id="storefront-header"
			className="sticky top-0 z-40 border-b border-border/70 bg-background/95 backdrop-blur-sm"
		>
			<div className="container-nav">
				<div className="flex h-16 items-center justify-between gap-2">
					<div className="flex min-w-0 items-center lg:flex-1">
						<Suspense fallback={<HeaderLogoFallback />}>
							<Logo />
						</Suspense>
					</div>

					<Suspense fallback={<PrimaryNav className="hidden lg:block" />}>
						<PrimaryNavSlot params={params} className="hidden lg:block" />
					</Suspense>

					<div className="flex items-center justify-end gap-0.5 lg:flex-1">
						<SearchOverlay />
						<FavoritesNavLink className="hidden lg:inline-flex" />
						<Suspense fallback={<HeaderActionsSkeleton />}>
							<HeaderActionsSlot params={params} />
						</Suspense>
						<Suspense fallback={<HeaderMobileMenuFallback />}>
							<HeaderMobileMenu params={params} />
						</Suspense>
					</div>
				</div>
			</div>
		</header>
	);
}
