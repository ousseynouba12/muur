"use client";

import Link from "next/link";
import { useId, useState } from "react";
import { usePathname } from "next/navigation";
import { ChevronDown, CircleUser, ExternalLink, LogOut } from "lucide-react";
import { BrandSignature, BrandWordmark } from "@/ui/components/brand";
import { cn } from "@/lib/utils";
import { isActivePath, type NavItem } from "@studio/lib/navigation";
import { NAV_ICONS, ICON_STROKE } from "@studio/ui/icons";
import { SidebarLink } from "./nav-link";
import type { ShellProps } from "./types";

function CatalogueGroup({ item }: { item: NavItem }) {
	const pathname = usePathname();
	const inside = isActivePath(item.href, pathname);
	const [open, setOpen] = useState(inside);
	const [wasInside, setWasInside] = useState(inside);
	const listId = useId();
	// Entering a catalogue route opens the group (state adjusted during render, not in an effect).
	if (inside !== wasInside) {
		setWasInside(inside);
		if (inside) setOpen(true);
	}
	const Icon = NAV_ICONS[item.icon];
	const hubActive = pathname === item.href;

	return (
		<li>
			<div
				className={cn(
					"flex items-center rounded-md transition-colors",
					inside ? "text-inverse" : "text-inverse-muted hover:bg-inverse/5 hover:text-inverse",
				)}
			>
				<Link
					href={item.href}
					aria-current={hubActive ? "page" : undefined}
					className={cn(
						"relative flex min-w-0 flex-1 items-center gap-3 rounded-md px-3 py-2 text-sm",
						"focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-petal",
						inside && "font-medium",
						hubActive &&
							"bg-inverse/10 before:absolute before:inset-y-1.5 before:left-0 before:w-0.5 before:rounded-full before:bg-petal",
					)}
				>
					<Icon className="h-[1.125rem] w-[1.125rem] shrink-0" strokeWidth={ICON_STROKE} aria-hidden="true" />
					<span className="truncate">{item.label}</span>
				</Link>
				<button
					type="button"
					aria-expanded={open}
					aria-controls={listId}
					onClick={() => setOpen((value) => !value)}
					className="mr-1 rounded-md p-1.5 hover:bg-inverse/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-petal"
				>
					<ChevronDown
						className={cn("h-4 w-4 transition-transform", open && "rotate-180")}
						strokeWidth={ICON_STROKE}
						aria-hidden="true"
					/>
					<span className="sr-only">
						{open ? "Replier" : "Déplier"} {item.label}
					</span>
				</button>
			</div>
			<ul id={listId} hidden={!open} className="mt-0.5 space-y-0.5">
				{item.children?.map((child) => (
					<li key={child.key}>
						<SidebarLink item={child} nested />
					</li>
				))}
			</ul>
		</li>
	);
}

const footerItem =
	"flex w-full items-center gap-3 rounded-md px-3 py-2 text-sm text-inverse-muted transition-colors hover:bg-inverse/5 hover:text-inverse focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-petal";

/** Persistent desktop sidebar (lg and up). */
export function Sidebar({ navigation, staffName, storefrontUrl, signOutAction }: ShellProps) {
	const pathname = usePathname();
	return (
		<aside className="fixed inset-y-0 left-0 z-30 hidden w-64 flex-col bg-primary text-inverse lg:flex">
			<Link
				href="/"
				className="flex items-center gap-3 px-5 pb-6 pt-7 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-petal"
			>
				<BrandSignature tone="inverse" className="h-10 w-10 shrink-0" />
				<span className="flex flex-col items-start gap-1.5 text-warm-white">
					<BrandWordmark size="sm" decorative />
					<span className="text-[0.625rem] font-semibold uppercase tracking-[0.3em] text-inverse-muted">
						Studio
					</span>
				</span>
				<span className="sr-only">MURIDEEN Studio — Vue d&apos;ensemble</span>
			</Link>

			<nav aria-label="Navigation principale" className="min-h-0 flex-1 overflow-y-auto px-3">
				<ul className="space-y-0.5">
					{navigation.map((item) =>
						item.children ? (
							<CatalogueGroup key={item.key} item={item} />
						) : (
							<li key={item.key}>
								<SidebarLink item={item} />
							</li>
						),
					)}
				</ul>
			</nav>

			<div className="space-y-0.5 border-t border-inverse/10 px-3 py-4">
				{storefrontUrl ? (
					<a href={storefrontUrl} target="_blank" rel="noopener noreferrer" className={footerItem}>
						<ExternalLink
							className="h-[1.125rem] w-[1.125rem]"
							strokeWidth={ICON_STROKE}
							aria-hidden="true"
						/>
						Voir ma boutique
						<span className="sr-only">(nouvel onglet)</span>
					</a>
				) : null}
				<Link
					href="/compte"
					aria-current={isActivePath("/compte", pathname) ? "page" : undefined}
					className={cn(footerItem, isActivePath("/compte", pathname) && "bg-inverse/10 text-inverse")}
				>
					<CircleUser className="h-[1.125rem] w-[1.125rem]" strokeWidth={ICON_STROKE} aria-hidden="true" />
					<span className="min-w-0 flex-1 truncate">Mon compte</span>
				</Link>
				<form action={signOutAction}>
					<button type="submit" className={footerItem}>
						<LogOut className="h-[1.125rem] w-[1.125rem]" strokeWidth={ICON_STROKE} aria-hidden="true" />
						Se déconnecter
					</button>
				</form>
				<p className="truncate px-3 pt-2 text-xs text-inverse-muted" title={staffName}>
					{staffName}
				</p>
			</div>
		</aside>
	);
}
