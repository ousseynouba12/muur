"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { NAV_ICONS, ICON_STROKE } from "@studio/ui/icons";
import { isActivePath, type NavItem } from "@studio/lib/navigation";
import { cn } from "@/lib/utils";

/** Sidebar link on Deep Bissap. `aria-current="page"` marks the active route. */
export function SidebarLink({ item, nested = false }: { item: NavItem; nested?: boolean }) {
	const pathname = usePathname();
	const active = isActivePath(item.href, pathname);
	const Icon = NAV_ICONS[item.icon];
	return (
		<Link
			href={item.href}
			aria-current={active ? "page" : undefined}
			className={cn(
				"group relative flex items-center gap-3 rounded-md px-3 py-2 text-sm transition-colors",
				"focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-petal",
				nested && "pl-10",
				active
					? "bg-inverse/10 font-medium text-inverse before:absolute before:inset-y-1.5 before:left-0 before:w-0.5 before:rounded-full before:bg-petal"
					: "text-inverse-muted hover:bg-inverse/5 hover:text-inverse",
			)}
		>
			{nested ? null : (
				<Icon className="h-[1.125rem] w-[1.125rem] shrink-0" strokeWidth={ICON_STROKE} aria-hidden="true" />
			)}
			<span className="min-w-0 flex-1 truncate">{item.label}</span>
			{item.deferred ? (
				<span className="rounded-sm border border-inverse/20 px-1.5 py-px text-[0.625rem] uppercase tracking-wide text-inverse-muted">
					Bientôt
				</span>
			) : null}
		</Link>
	);
}
