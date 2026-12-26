/**
 * Studio navigation (pure). One definition drives the desktop sidebar, the mobile bar and
 * the "Plus" sheet. Visibility follows the staff member's capabilities; every route still
 * enforces its own authorization on the server (see lib/auth/guard.ts) — hiding an item
 * is never the protection.
 */
import type { Capability } from "@studio/lib/auth/permissions";

export type NavIcon =
	| "overview"
	| "orders"
	| "catalogue"
	| "products"
	| "categories"
	| "collections"
	| "stocks"
	| "customers"
	| "vitrine"
	| "giftcards"
	| "promotions"
	| "statistics"
	| "account";

export type NavItem = {
	key: string;
	label: string;
	/** Shorter label for the mobile bar. */
	shortLabel?: string;
	href: string;
	icon: NavIcon;
	/** Visible when the staff member holds at least one of these capabilities. */
	anyOf: readonly Capability[];
	/** Planned module, shown as "Bientôt" and not navigable. */
	deferred?: boolean;
	children?: readonly NavItem[];
};

export const NAVIGATION: readonly NavItem[] = [
	{
		key: "overview",
		label: "Vue d'ensemble",
		shortLabel: "Accueil",
		href: "/",
		icon: "overview",
		anyOf: ["overview.view"],
	},
	{ key: "orders", label: "Commandes", href: "/commandes", icon: "orders", anyOf: ["orders.view"] },
	{
		key: "catalogue",
		label: "Catalogue",
		href: "/catalogue",
		icon: "catalogue",
		anyOf: ["catalogue.manage", "inventory.manage"],
		children: [
			{
				key: "products",
				label: "Produits",
				href: "/catalogue/produits",
				icon: "products",
				anyOf: ["catalogue.manage"],
			},
			{
				key: "categories",
				label: "Catégories",
				href: "/catalogue/categories",
				icon: "categories",
				anyOf: ["catalogue.manage"],
			},
			{
				key: "collections",
				label: "Collections",
				href: "/catalogue/collections",
				icon: "collections",
				anyOf: ["catalogue.manage"],
			},
			{
				key: "stocks",
				label: "Stocks",
				href: "/catalogue/stocks",
				icon: "stocks",
				anyOf: ["inventory.manage"],
			},
		],
	},
	{ key: "customers", label: "Clients", href: "/clients", icon: "customers", anyOf: ["customers.view"] },
	{
		key: "vitrine",
		label: "Ma vitrine",
		href: "/vitrine",
		icon: "vitrine",
		anyOf: ["vitrine.view", "settlement.view", "livraison.view"],
	},
	{
		key: "giftcards",
		label: "Cartes cadeaux",
		href: "/cartes-cadeaux",
		icon: "giftcards",
		anyOf: ["giftcards.view"],
	},
	{
		key: "promotions",
		label: "Promotions",
		href: "/promotions",
		icon: "promotions",
		anyOf: ["promotions.manage"],
	},
	{
		key: "statistics",
		label: "Statistiques",
		href: "/statistiques",
		icon: "statistics",
		anyOf: ["overview.view"],
		deferred: true,
	},
];

/** Keys shown in the mobile bar before "Plus" (in order). */
export const MOBILE_PRIMARY_KEYS = ["overview", "orders", "catalogue"] as const;

function allowed(item: NavItem, capabilities: ReadonlySet<Capability>): boolean {
	return item.anyOf.some((capability) => capabilities.has(capability));
}

export function filterNavigation(items: readonly NavItem[], capabilities: Iterable<Capability>): NavItem[] {
	const granted = new Set(capabilities);
	return items.flatMap((item) => {
		if (!allowed(item, granted)) return [];
		if (!item.children) return [item];
		const children = item.children.filter((child) => allowed(child, granted));
		return children.length > 0 ? [{ ...item, children }] : [];
	});
}

/** Exact match for "/", prefix match on segment boundaries elsewhere. */
export function isActivePath(href: string, pathname: string): boolean {
	if (href === "/") return pathname === "/";
	return pathname === href || pathname.startsWith(`${href}/`);
}

export function splitMobileNavigation(items: readonly NavItem[]): { primary: NavItem[]; more: NavItem[] } {
	const keys: readonly string[] = MOBILE_PRIMARY_KEYS;
	return {
		primary: keys.flatMap((key) => items.filter((item) => item.key === key)),
		more: items.filter((item) => !keys.includes(item.key)),
	};
}

export type Crumb = { label: string; href?: string };

/** Breadcrumbs for a path from the full navigation tree (labels only; no data lookups). */
export function breadcrumbsFor(pathname: string, items: readonly NavItem[] = NAVIGATION): Crumb[] {
	const trail: Crumb[] = [];
	for (const item of items) {
		if (item.href === "/" || !isActivePath(item.href, pathname)) continue;
		trail.push({ label: item.label, href: item.href });
		const child = item.children?.find((candidate) => isActivePath(candidate.href, pathname));
		if (child) trail.push({ label: child.label, href: child.href });
		break;
	}
	return trail;
}
