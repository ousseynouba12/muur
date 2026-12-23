"use client";

import { useState } from "react";
import Link from "next/link";
import { ChevronDown, ChevronRight, ChevronsDownUp, ChevronsUpDown, FolderOpen, Plus } from "lucide-react";
import { cn } from "@/lib/utils";
import { numberFromId } from "@studio/lib/catalogue/ids";
import { walkTree, type CategoryTreeNode } from "@studio/lib/categories/rules";
import { plural } from "@studio/lib/format";
import { Button } from "@studio/ui/button";

/**
 * Expandable category tree (disclosure pattern: each parent has a real button with
 * aria-expanded; Tab moves between links and buttons). Any depth Saleor allows is shown.
 */
export function CategoryTree({
	nodes,
	initiallyExpanded,
	matches,
}: {
	nodes: CategoryTreeNode[];
	initiallyExpanded: string[];
	matches: string[];
}) {
	const [expanded, setExpanded] = useState(() => new Set(initiallyExpanded));
	const highlighted = new Set(matches);
	const parents = [...walkTree(nodes)].filter((node) => node.children.length > 0).map((node) => node.id);
	const toggle = (id: string) =>
		setExpanded((current) => {
			const next = new Set(current);
			if (next.has(id)) next.delete(id);
			else next.add(id);
			return next;
		});

	return (
		<div>
			{parents.length > 0 ? (
				<div className="flex flex-wrap justify-end gap-2 border-b border-border px-3 py-2 sm:px-4">
					<Button type="button" variant="ghost" size="sm" onClick={() => setExpanded(new Set(parents))}>
						<ChevronsUpDown className="h-4 w-4" aria-hidden="true" />
						Tout déplier
					</Button>
					<Button type="button" variant="ghost" size="sm" onClick={() => setExpanded(new Set())}>
						<ChevronsDownUp className="h-4 w-4" aria-hidden="true" />
						Tout replier
					</Button>
				</div>
			) : null}
			<Branch nodes={nodes} expanded={expanded} highlighted={highlighted} onToggle={toggle} />
		</div>
	);
}

function Branch({
	nodes,
	expanded,
	highlighted,
	onToggle,
}: {
	nodes: readonly CategoryTreeNode[];
	expanded: ReadonlySet<string>;
	highlighted: ReadonlySet<string>;
	onToggle: (id: string) => void;
}) {
	return (
		<ul className="divide-y divide-border">
			{nodes.map((node) => {
				const number = numberFromId("Category", node.id);
				const open = expanded.has(node.id);
				const hasChildren = node.children.length > 0;
				const childrenId = `categorie-${number}-enfants`;
				return (
					<li key={node.id}>
						<div
							className={cn(
								"flex items-center gap-2 py-2.5 pr-3 sm:gap-3 sm:pr-4",
								highlighted.has(node.id) && "bg-accent/50",
							)}
							// Indentation follows Saleor's depth; capped so deep trees never scroll sideways.
							style={{ paddingLeft: `${0.75 + Math.min(node.depth, 6) * 1.25}rem` }}
						>
							{hasChildren ? (
								<button
									type="button"
									onClick={() => onToggle(node.id)}
									aria-expanded={open}
									aria-controls={childrenId}
									className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
								>
									{open ? (
										<ChevronDown className="h-4 w-4" aria-hidden="true" />
									) : (
										<ChevronRight className="h-4 w-4" aria-hidden="true" />
									)}
									<span className="sr-only">
										{open ? "Replier" : "Déplier"} « {node.name} » (
										{plural(node.children.length, "sous-catégorie", "sous-catégories")})
									</span>
								</button>
							) : (
								<span className="w-8 shrink-0" aria-hidden="true" />
							)}
							<span className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-md border border-border bg-accent/40">
								{node.image ? (
									// Saleor's 128 px thumbnail.
									// eslint-disable-next-line @next/next/no-img-element
									<img src={node.image.url} alt="" className="h-full w-full object-cover" loading="lazy" />
								) : (
									<FolderOpen className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
								)}
							</span>
							<span className="min-w-0 flex-1">
								{number !== null ? (
									<Link
										href={`/catalogue/categories/${number}`}
										className="font-medium text-foreground [overflow-wrap:anywhere] hover:text-hibiscus focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
									>
										{node.name}
									</Link>
								) : (
									<span className="font-medium text-foreground">{node.name}</span>
								)}
								<span className="block text-xs text-muted-foreground">
									{plural(node.direct, "produit", "produits")}
									{node.total !== node.direct ? ` · ${node.total} avec les sous-catégories` : ""}
									{hasChildren
										? ` · ${plural(node.children.length, "sous-catégorie", "sous-catégories")}`
										: ""}
								</span>
							</span>
							{number !== null ? (
								<Link
									href={`/catalogue/categories/nouveau?parent=${number}`}
									className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md px-2 text-xs font-medium text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
								>
									<Plus className="h-4 w-4" aria-hidden="true" />
									<span className="hidden md:inline">Ajouter une sous-catégorie</span>
									<span className="sr-only md:hidden">Ajouter une sous-catégorie à « {node.name} »</span>
								</Link>
							) : null}
						</div>
						{hasChildren ? (
							<div id={childrenId} hidden={!open} className="border-t border-border">
								<Branch
									nodes={node.children}
									expanded={expanded}
									highlighted={highlighted}
									onToggle={onToggle}
								/>
							</div>
						) : null}
					</li>
				);
			})}
		</ul>
	);
}
