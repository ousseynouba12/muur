"use client";

import { useId, useState } from "react";
import { usePathname } from "next/navigation";
import { ChevronDown } from "lucide-react";
import { useTranslations } from "next-intl";
import { findCategoryPath, type CategoryNode } from "@/lib/catalog/category-tree";
import { cn } from "@/lib/utils";
import { LinkWithChannel } from "@/ui/atoms/link-with-channel";
import { isActivePath, PRIMARY_NAV, storefrontRelativePath } from "./nav-config";

const chevronButtonClass =
	"inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-foreground/70 transition-colors duration-fast hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

function Chevron({ open }: { open: boolean }) {
	return (
		<ChevronDown
			aria-hidden="true"
			className={cn(
				"h-5 w-5 transition-transform duration-base motion-reduce:transition-none",
				open && "rotate-180",
			)}
		/>
	);
}

/**
 * One category row: the label is a link (navigates to the category catalogue); a separate
 * chevron button — only when there are children — expands/collapses them. No nested
 * interactive elements; applied recursively.
 */
function CategoryItem({
	node,
	depth,
	current,
	expanded,
	onToggle,
}: {
	node: CategoryNode;
	depth: number;
	current: string;
	expanded: ReadonlySet<string>;
	onToggle: (id: string) => void;
}) {
	const t = useTranslations("nav.shopMenu");
	const panelId = useId();
	const hasChildren = node.children.length > 0;
	const open = expanded.has(node.id);
	const active = current === node.href;

	return (
		<li>
			<div className="flex min-h-11 items-center justify-between gap-2">
				<LinkWithChannel
					href={node.href}
					aria-current={active ? "page" : undefined}
					className={cn(
						"flex min-h-11 min-w-0 flex-1 items-center rounded-md py-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
						depth === 0 ? "text-base font-medium" : "text-[0.9375rem]",
						active ? "text-hibiscus" : depth === 0 ? "text-foreground" : "text-foreground/75",
					)}
				>
					<span className="truncate">{node.name}</span>
				</LinkWithChannel>
				{hasChildren ? (
					<button
						type="button"
						className={chevronButtonClass}
						aria-expanded={open}
						aria-controls={panelId}
						aria-label={t(open ? "collapse" : "expand", { category: node.name })}
						onClick={() => onToggle(node.id)}
					>
						<Chevron open={open} />
					</button>
				) : null}
			</div>
			{hasChildren ? (
				<ul id={panelId} hidden={!open} className="mb-1 ml-1 space-y-0.5 border-l border-border pl-4">
					{node.children.map((child) => (
						<CategoryItem
							key={child.id}
							node={child}
							depth={depth + 1}
							current={current}
							expanded={expanded}
							onToggle={onToggle}
						/>
					))}
				</ul>
			) : null}
		</li>
	);
}

/**
 * Mobile drawer navigation (inside `MobileMenu`, which provides focus trap, Escape,
 * scroll lock and close-on-navigation). "Boutique" expands to "Toutes les créations" +
 * the Saleor category tree. The active category's ancestors start expanded.
 */
export function MobileNavigation({ categories }: { categories: readonly CategoryNode[] }) {
	const t = useTranslations("nav.primary");
	const tShop = useTranslations("nav.shopMenu");
	const current = storefrontRelativePath(usePathname());
	const shopPanelId = useId();

	const inShop = current === "/products" || current.startsWith("/categories/");
	const activeSlug = current.startsWith("/categories/")
		? decodeURIComponent(current.slice("/categories/".length).split("/")[0] ?? "")
		: null;

	const [shopOpen, setShopOpen] = useState(inShop);
	const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => {
		if (!activeSlug) return new Set();
		// Expand the ancestors and the active category itself (to reveal its children).
		return new Set(findCategoryPath(categories, activeSlug).map((node) => node.id));
	});

	const toggle = (id: string) =>
		setExpanded((previous) => {
			const next = new Set(previous);
			if (next.has(id)) next.delete(id);
			else next.add(id);
			return next;
		});

	const topLinkClass = (active: boolean) =>
		cn(
			"flex min-h-12 flex-1 items-center rounded-md font-display text-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
			active ? "text-hibiscus" : "text-foreground",
		);

	return (
		<>
			{PRIMARY_NAV.map((item) => {
				if (item.key === "shop" && categories.length > 0) {
					return (
						<li key={item.key}>
							<button
								type="button"
								aria-expanded={shopOpen}
								aria-controls={shopPanelId}
								onClick={() => setShopOpen((value) => !value)}
								className={cn(topLinkClass(inShop), "w-full justify-between text-left")}
							>
								{t(item.key)}
								<Chevron open={shopOpen} />
							</button>
							<ul id={shopPanelId} hidden={!shopOpen} className="mb-3 mt-1 space-y-0.5 pl-1">
								<li>
									<LinkWithChannel
										href="/products"
										aria-current={current === "/products" ? "page" : undefined}
										className={cn(
											"flex min-h-11 items-center rounded-md text-base font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
											current === "/products" ? "text-hibiscus" : "text-foreground",
										)}
									>
										{tShop("allCreations")}
									</LinkWithChannel>
								</li>
								{categories.map((node) => (
									<CategoryItem
										key={node.id}
										node={node}
										depth={0}
										current={current}
										expanded={expanded}
										onToggle={toggle}
									/>
								))}
							</ul>
						</li>
					);
				}

				const active = isActivePath(current, item.href);
				return (
					<li key={item.key}>
						<LinkWithChannel
							href={item.href}
							aria-current={active ? "page" : undefined}
							className={topLinkClass(active)}
						>
							{t(item.key)}
						</LinkWithChannel>
					</li>
				);
			})}
		</>
	);
}
