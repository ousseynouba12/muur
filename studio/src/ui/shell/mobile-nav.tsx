"use client";

import Link from "next/link";
import { useState } from "react";
import { usePathname } from "next/navigation";
import { ChevronRight, CircleUser, Ellipsis, ExternalLink, LogOut, X } from "lucide-react";
import { Sheet, SheetClose, SheetContent, SheetTitle, SheetTrigger } from "@/ui/components/ui/sheet";
import { cn } from "@/lib/utils";
import { isActivePath, splitMobileNavigation, type NavItem } from "@studio/lib/navigation";
import { NAV_ICONS, ICON_STROKE } from "@studio/ui/icons";
import type { ShellProps } from "./types";

const barItem =
	"flex min-w-0 flex-1 flex-col items-center gap-1 px-1 pb-1.5 pt-2 text-[0.6875rem] font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";

function SheetRow({ item, onNavigate }: { item: NavItem; onNavigate: () => void }) {
	const pathname = usePathname();
	const Icon = NAV_ICONS[item.icon];
	const active = isActivePath(item.href, pathname);
	return (
		<Link
			href={item.href}
			onClick={onNavigate}
			aria-current={active ? "page" : undefined}
			className={cn(
				"flex items-center gap-3 rounded-md px-3 py-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
				active ? "bg-accent font-medium text-foreground" : "text-foreground hover:bg-accent/60",
			)}
		>
			<Icon className="h-5 w-5 text-muted-foreground" strokeWidth={ICON_STROKE} aria-hidden="true" />
			<span className="flex-1">{item.label}</span>
			{item.deferred ? <span className="text-xs text-muted-foreground">Bientôt</span> : null}
			<ChevronRight className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
		</Link>
	);
}

/** Bottom navigation for phones and tablets (below lg): Accueil, Commandes, Catalogue, Plus. */
export function MobileNav({ navigation, staffName, storefrontUrl, signOutAction }: ShellProps) {
	const pathname = usePathname();
	const [open, setOpen] = useState(false);
	const [lastPathname, setLastPathname] = useState(pathname);
	const { primary, more } = splitMobileNavigation(navigation);
	// Any navigation closes the "Plus" sheet.
	if (pathname !== lastPathname) {
		setLastPathname(pathname);
		setOpen(false);
	}
	const moreActive =
		more.some((item) => isActivePath(item.href, pathname)) || isActivePath("/compte", pathname);

	return (
		<nav
			aria-label="Navigation principale"
			className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-card pb-[env(safe-area-inset-bottom)] lg:hidden"
		>
			<ul className="mx-auto flex max-w-xl">
				{primary.map((item) => {
					const Icon = NAV_ICONS[item.icon];
					const active = isActivePath(item.href, pathname);
					return (
						<li key={item.key} className="flex min-w-0 flex-1">
							<Link
								href={item.href}
								aria-current={active ? "page" : undefined}
								className={cn(
									barItem,
									active ? "text-foreground" : "text-muted-foreground hover:text-foreground",
								)}
							>
								<span
									className={cn(
										"flex h-7 w-12 items-center justify-center rounded-md",
										active && "bg-accent",
									)}
								>
									<Icon className="h-5 w-5" strokeWidth={ICON_STROKE} aria-hidden="true" />
								</span>
								<span className="truncate">{item.shortLabel ?? item.label}</span>
							</Link>
						</li>
					);
				})}
				<li className="flex min-w-0 flex-1">
					<Sheet open={open} onOpenChange={setOpen}>
						<SheetTrigger
							className={cn(
								barItem,
								moreActive ? "text-foreground" : "text-muted-foreground hover:text-foreground",
							)}
						>
							<span
								className={cn(
									"flex h-7 w-12 items-center justify-center rounded-md",
									moreActive && "bg-accent",
								)}
							>
								<Ellipsis className="h-5 w-5" strokeWidth={ICON_STROKE} aria-hidden="true" />
							</span>
							<span>Plus</span>
						</SheetTrigger>
						<SheetContent
							side="bottom"
							aria-describedby={undefined}
							className="max-h-[85dvh] overflow-y-auto rounded-t-lg bg-card px-4 pb-[calc(1rem+env(safe-area-inset-bottom))] pt-4"
						>
							<div className="mb-2 flex items-center justify-between">
								<SheetTitle className="text-base">Plus</SheetTitle>
								<SheetClose className="rounded-md p-2 text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
									<X className="h-5 w-5" aria-hidden="true" />
									<span className="sr-only">Fermer</span>
								</SheetClose>
							</div>
							<ul className="space-y-0.5">
								{more.map((item) => (
									<li key={item.key}>
										<SheetRow item={item} onNavigate={() => setOpen(false)} />
									</li>
								))}
							</ul>
							<div className="mt-3 space-y-0.5 border-t border-border pt-3">
								{storefrontUrl ? (
									<a
										href={storefrontUrl}
										target="_blank"
										rel="noopener noreferrer"
										className="flex items-center gap-3 rounded-md px-3 py-3 text-sm text-foreground hover:bg-accent/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
									>
										<ExternalLink
											className="h-5 w-5 text-muted-foreground"
											strokeWidth={ICON_STROKE}
											aria-hidden="true"
										/>
										Voir ma boutique
										<span className="sr-only">(nouvel onglet)</span>
									</a>
								) : null}
								<SheetRow
									item={{ key: "account", label: "Mon compte", href: "/compte", icon: "account", anyOf: [] }}
									onNavigate={() => setOpen(false)}
								/>
								<form action={signOutAction}>
									<button
										type="submit"
										className="flex w-full items-center gap-3 rounded-md px-3 py-3 text-sm text-foreground hover:bg-accent/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
									>
										<LogOut
											className="h-5 w-5 text-muted-foreground"
											strokeWidth={ICON_STROKE}
											aria-hidden="true"
										/>
										Se déconnecter
									</button>
								</form>
								<p className="flex items-center gap-2 px-3 pt-2 text-xs text-muted-foreground">
									<CircleUser className="h-4 w-4" aria-hidden="true" />
									{staffName}
								</p>
							</div>
						</SheetContent>
					</Sheet>
				</li>
			</ul>
		</nav>
	);
}
