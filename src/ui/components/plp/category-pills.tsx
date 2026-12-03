import { getTranslations } from "next-intl/server";
import { getCategoryPillNav } from "@/lib/catalog/category-tree";
import { getCategoryTree } from "@/lib/custom/storefront-merch";
import { cn } from "@/lib/utils";
import { LinkWithChannel } from "@/ui/atoms/link-with-channel";

const pillClass =
	"inline-flex h-10 shrink-0 items-center rounded-full border px-4 text-sm font-medium transition-colors duration-fast focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

function Pill({ href, label, active }: { href: string; label: string; active: boolean }) {
	return (
		<li>
			<LinkWithChannel
				href={href}
				aria-current={active ? "page" : undefined}
				className={cn(
					pillClass,
					active
						? "border-primary bg-primary text-primary-foreground"
						: "border-primary/15 bg-card text-foreground hover:border-primary/50",
				)}
			>
				{label}
			</LinkWithChannel>
		</li>
	);
}

/**
 * Catalogue category navigation from the real Saleor tree. Horizontal swipe on mobile.
 * - `/products` (no `activeSlug`): "Toutes" + root categories.
 * - Parent category: "Toutes" (this category, descendants included) + its children.
 * - Child category: "Toutes" (the parent) + siblings, current one active.
 * - Root category without children: hidden.
 */
export async function CategoryPills({
	locale,
	channel,
	activeSlug,
}: {
	locale: string;
	channel: string;
	/** Current category slug; omit on the all-products page. */
	activeSlug?: string;
}) {
	const [tree, t] = await Promise.all([
		getCategoryTree(channel, locale),
		getTranslations({ locale, namespace: "productsListing" }),
	]);

	let all: { href: string; active: boolean };
	let items: { id: string; href: string; name: string; active: boolean }[];
	let label: string;

	if (!activeSlug) {
		if (tree.length === 0) return null;
		all = { href: "/products", active: true };
		items = tree.map((node) => ({ id: node.id, href: node.href, name: node.name, active: false }));
		label = t("categoriesNavLabel");
	} else {
		const nav = getCategoryPillNav(tree, activeSlug);
		if (!nav || nav.items.length === 0) return null;
		all = { href: nav.all.href, active: nav.activeId === nav.all.id };
		items = nav.items.map((node) => ({
			id: node.id,
			href: node.href,
			name: node.name,
			active: node.id === nav.activeId,
		}));
		label = t("subcategoriesNavLabel", { category: nav.all.name });
	}

	return (
		<nav aria-label={label} className="mt-6">
			<ul className="scrollbar-none -mx-4 flex gap-2 overflow-x-auto px-4 pb-1 sm:-mx-6 sm:px-6 lg:mx-0 lg:flex-wrap lg:px-0">
				<Pill href={all.href} label={t("allCategories")} active={all.active} />
				{items.map((item) => (
					<Pill key={item.id} href={item.href} label={item.name} active={item.active} />
				))}
			</ul>
		</nav>
	);
}
