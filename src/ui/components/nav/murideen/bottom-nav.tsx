"use client";

import { type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { Heart, Home, ShoppingBag, Store, User } from "lucide-react";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";
import { LinkWithChannel } from "@/ui/atoms/link-with-channel";
import { useCart } from "@/ui/components/cart/cart-context";
import { useFavorites } from "@/lib/favorites/use-favorites";
import { isActivePath, storefrontRelativePath } from "./nav-config";

const itemClasses =
	"relative flex h-full min-w-0 flex-1 flex-col items-center justify-center gap-1 text-[0.6875rem] font-medium tracking-[0.01em] transition-colors duration-fast focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";

function Indicator({ active }: { active: boolean }) {
	return (
		<span
			aria-hidden="true"
			className={cn(
				"absolute top-0 h-0.5 w-8 rounded-full bg-hibiscus transition-opacity duration-fast",
				active ? "opacity-100" : "opacity-0",
			)}
		/>
	);
}

/**
 * Mobile-only bottom navigation (< lg): Accueil · Boutique · Favoris · Panier · Profil.
 * Fixed, safe-area aware; the browse layout reserves its height (`pb-bottom-nav`) so
 * it never covers content. Not rendered on the checkout surface (separate layout).
 * Active tab: Hibiscus indicator + bold label + `aria-current` (not colour alone).
 */
export function BottomNav({ cartBadge }: { cartBadge?: ReactNode }) {
	const t = useTranslations("nav.bottom");
	const current = storefrontRelativePath(usePathname());
	const { openCart, isOpen } = useCart();
	const favoritesCount = useFavorites().length;

	const links = [
		{ key: "home", href: "/", Icon: Home },
		{ key: "shop", href: "/products", Icon: Store },
		{ key: "favorites", href: "/favorites", Icon: Heart },
	] as const;

	const profileActive = ["/account", "/login", "/signup", "/orders"].some((href) =>
		isActivePath(current, href),
	);

	return (
		<nav
			aria-label={t("ariaLabel")}
			className="pb-safe fixed inset-x-0 bottom-0 z-40 border-t border-border bg-card/95 backdrop-blur-sm lg:hidden"
		>
			<ul className="mx-auto flex h-bottom-nav max-w-xl items-stretch">
				{links.map(({ key, href, Icon }) => {
					const active = isActivePath(current, href);
					return (
						<li key={key} className="flex flex-1">
							<LinkWithChannel
								href={href}
								aria-current={active ? "page" : undefined}
								className={cn(itemClasses, active ? "font-semibold text-foreground" : "text-foreground/65")}
							>
								<Indicator active={active} />
								<span className="relative">
									<Icon
										className={cn(
											"h-[1.35rem] w-[1.35rem]",
											active && key === "favorites" && "fill-hibiscus text-hibiscus",
										)}
										strokeWidth={active ? 2 : 1.6}
										aria-hidden="true"
									/>
									{key === "favorites" && favoritesCount > 0 ? (
										<span
											className="absolute -right-1 -top-0.5 h-2 w-2 rounded-full bg-hibiscus ring-2 ring-card"
											aria-hidden="true"
										/>
									) : null}
								</span>
								{t(key)}
							</LinkWithChannel>
						</li>
					);
				})}
				<li className="flex flex-1">
					<button
						type="button"
						onClick={openCart}
						aria-expanded={isOpen}
						className={cn(itemClasses, isOpen ? "font-semibold text-foreground" : "text-foreground/65")}
					>
						<Indicator active={isOpen} />
						<span className="relative">
							<ShoppingBag
								className="h-[1.35rem] w-[1.35rem]"
								strokeWidth={isOpen ? 2 : 1.6}
								aria-hidden="true"
							/>
							{cartBadge}
						</span>
						{t("cart")}
					</button>
				</li>
				<li className="flex flex-1">
					<LinkWithChannel
						href="/account"
						aria-current={profileActive ? "page" : undefined}
						className={cn(
							itemClasses,
							profileActive ? "font-semibold text-foreground" : "text-foreground/65",
						)}
					>
						<Indicator active={profileActive} />
						<User
							className="h-[1.35rem] w-[1.35rem]"
							strokeWidth={profileActive ? 2 : 1.6}
							aria-hidden="true"
						/>
						{t("profile")}
					</LinkWithChannel>
				</li>
			</ul>
		</nav>
	);
}
