"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import { useTranslations } from "next-intl";
import type { CategoryNode } from "@/lib/catalog/category-tree";
import { cn } from "@/lib/utils";
import { LinkWithChannel } from "@/ui/atoms/link-with-channel";

/**
 * Desktop "Boutique" dropdown — disclosure pattern (button + panel in DOM order, not a
 * `role="menu"`), so Tab walks the links naturally. Opens on click / Enter / Space, never
 * on hover alone. Escape closes and returns focus to the trigger; clicking outside or
 * following a link closes it. Sized for a small catalogue — no mega menu.
 */
export function ShopMenuDesktop({
	categories,
	current,
	label,
	active,
}: {
	categories: readonly CategoryNode[];
	/** Path below `/{locale}/{channel}`. */
	current: string;
	label: string;
	active: boolean;
}) {
	const t = useTranslations("nav.shopMenu");
	const [open, setOpen] = useState(false);
	const panelId = useId();
	const rootRef = useRef<HTMLDivElement>(null);
	const triggerRef = useRef<HTMLButtonElement>(null);

	const close = useCallback((restoreFocus: boolean) => {
		setOpen(false);
		if (restoreFocus) triggerRef.current?.focus();
	}, []);

	useEffect(() => {
		if (!open) return;
		const onPointerDown = (event: PointerEvent) => {
			if (!rootRef.current?.contains(event.target as Node)) close(false);
		};
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key === "Escape") {
				event.preventDefault();
				close(true);
			}
		};
		document.addEventListener("pointerdown", onPointerDown);
		document.addEventListener("keydown", onKeyDown);
		return () => {
			document.removeEventListener("pointerdown", onPointerDown);
			document.removeEventListener("keydown", onKeyDown);
		};
	}, [open, close]);

	const linkClass = (href: string) =>
		cn(
			"rounded-md transition-colors duration-fast hover:text-hibiscus focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
			current === href ? "text-hibiscus" : undefined,
		);

	return (
		<div
			ref={rootRef}
			className="relative"
			onBlur={(event) => {
				// Tabbing past the last link closes the panel.
				if (open && !rootRef.current?.contains(event.relatedTarget as Node | null)) setOpen(false);
			}}
		>
			<button
				ref={triggerRef}
				type="button"
				aria-expanded={open}
				aria-controls={panelId}
				onClick={() => setOpen((value) => !value)}
				className={cn(
					"relative inline-flex h-11 items-center gap-1 rounded-full px-4 text-sm font-medium transition-colors duration-fast focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
					active || open ? "text-foreground" : "text-foreground/70 hover:text-foreground",
				)}
			>
				{label}
				<ChevronDown
					aria-hidden="true"
					className={cn(
						"h-4 w-4 transition-transform duration-base motion-reduce:transition-none",
						open && "rotate-180",
					)}
				/>
				<span
					aria-hidden="true"
					className={cn(
						"absolute inset-x-4 bottom-2 h-px origin-left bg-hibiscus transition-transform duration-base motion-reduce:transition-none",
						active ? "scale-x-100" : "scale-x-0",
					)}
				/>
			</button>

			<div
				id={panelId}
				hidden={!open}
				className="absolute left-1/2 top-full z-50 mt-2 w-[min(40rem,calc(100vw-3rem))] -translate-x-1/2 rounded-card bg-card p-6 shadow-overlay"
			>
				<div
					onClick={(event) => {
						if ((event.target as HTMLElement).closest("a")) setOpen(false);
					}}
				>
					<LinkWithChannel
						href="/products"
						aria-current={current === "/products" ? "page" : undefined}
						className={cn("font-display text-lg text-foreground", linkClass("/products"))}
					>
						{t("allCreations")}
					</LinkWithChannel>

					<ul
						className={cn(
							"mt-5 grid gap-x-8 gap-y-6 border-t border-border pt-5",
							categories.length > 2 ? "grid-cols-3" : "grid-cols-2",
						)}
					>
						{categories.map((root) => (
							<li key={root.id} className="min-w-0">
								<LinkWithChannel
									href={root.href}
									aria-current={current === root.href ? "page" : undefined}
									className={cn("text-sm font-semibold text-foreground", linkClass(root.href))}
								>
									{root.name}
								</LinkWithChannel>
								{root.children.length > 0 ? (
									<ul className="mt-2 space-y-1.5">
										{root.children.map((child) => (
											<li key={child.id}>
												<LinkWithChannel
													href={child.href}
													aria-current={current === child.href ? "page" : undefined}
													className={cn("text-sm text-muted-foreground", linkClass(child.href))}
												>
													{child.name}
												</LinkWithChannel>
												{child.children.length > 0 ? (
													<ul className="mt-1 space-y-1 pl-3">
														{child.children.map((grandchild) => (
															<li key={grandchild.id}>
																<LinkWithChannel
																	href={grandchild.href}
																	aria-current={current === grandchild.href ? "page" : undefined}
																	className={cn("text-xs text-muted-foreground", linkClass(grandchild.href))}
																>
																	{grandchild.name}
																</LinkWithChannel>
															</li>
														))}
													</ul>
												) : null}
											</li>
										))}
									</ul>
								) : null}
							</li>
						))}
					</ul>
				</div>
			</div>
		</div>
	);
}
