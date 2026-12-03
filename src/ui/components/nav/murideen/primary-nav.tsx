"use client";

import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";
import { LinkWithChannel } from "@/ui/atoms/link-with-channel";
import type { CategoryNode } from "@/lib/catalog/category-tree";
import { isActivePath, PRIMARY_NAV, storefrontRelativePath } from "./nav-config";
import { ShopMenuDesktop } from "./shop-menu-desktop";

/**
 * Desktop primary navigation (lg+). Active route: Hibiscus underline + aria-current.
 * "Boutique" becomes a category dropdown when the Saleor category tree is non-empty.
 */
export function PrimaryNav({
	className,
	categories = [],
}: {
	className?: string;
	categories?: readonly CategoryNode[];
}) {
	const t = useTranslations("nav.primary");
	const tHeader = useTranslations("nav.header");
	const current = storefrontRelativePath(usePathname());

	return (
		<nav className={className} aria-label={tHeader("mainAriaLabel")}>
			<ul className="flex items-center gap-1 xl:gap-2">
				{PRIMARY_NAV.map((item) => {
					const active =
						item.key === "shop"
							? current === "/products" || current.startsWith("/categories/")
							: isActivePath(current, item.href);
					if (item.key === "shop" && categories.length > 0) {
						return (
							<li key={item.key}>
								<ShopMenuDesktop
									categories={categories}
									current={current}
									label={t(item.key)}
									active={active}
								/>
							</li>
						);
					}
					return (
						<li key={item.key}>
							<LinkWithChannel
								href={item.href}
								aria-current={active ? "page" : undefined}
								className={cn(
									"relative inline-flex h-11 items-center rounded-full px-4 text-sm font-medium transition-colors duration-fast focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
									active ? "text-foreground" : "text-foreground/70 hover:text-foreground",
								)}
							>
								{t(item.key)}
								<span
									aria-hidden="true"
									className={cn(
										"absolute inset-x-4 bottom-2 h-px origin-left bg-hibiscus transition-transform duration-base motion-reduce:transition-none",
										active ? "scale-x-100" : "scale-x-0",
									)}
								/>
							</LinkWithChannel>
						</li>
					);
				})}
			</ul>
		</nav>
	);
}
