import type { Metadata } from "next";
import Link from "next/link";
import { FolderTree, Layers, Plus, SearchX, Tags } from "lucide-react";
import { guardPage } from "@studio/lib/auth/guard";
import { filterTree, treeSummary } from "@studio/lib/categories/rules";
import { breadcrumbsFor } from "@studio/lib/navigation";
import { readCategoryTree } from "@studio/lib/services/categories";
import { AccessDenied } from "@studio/ui/access-denied";
import { studioButtonClassName } from "@studio/ui/button";
import { Card } from "@studio/ui/card";
import { EmptyState } from "@studio/ui/empty-state";
import { ErrorState } from "@studio/ui/error-state";
import { PageHeader } from "@studio/ui/page-header";
import { SearchFilterBar } from "@studio/ui/search-filter-bar";
import { SummaryCard } from "@studio/ui/summary-card";
import { CategoryTree } from "./category-tree";

export const metadata: Metadata = { title: "Catégories" };

export default async function CatalogueCategoriesPage({
	searchParams,
}: {
	searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
	const { allowed, session } = await guardPage(["catalogue.manage"]);
	const newButton = (
		<Link href="/catalogue/categories/nouveau" className={studioButtonClassName({ size: "sm" })}>
			<Plus className="h-4 w-4" aria-hidden="true" />
			Nouvelle catégorie
		</Link>
	);
	const header = (
		<PageHeader
			title="Catégories"
			description="Organisez vos catégories et sous-catégories."
			breadcrumbs={breadcrumbsFor("/catalogue/categories")}
			actions={allowed ? newButton : undefined}
		/>
	);
	if (!allowed) {
		return (
			<>
				{header}
				<AccessDenied />
			</>
		);
	}

	const raw = (await searchParams).q;
	const q = (Array.isArray(raw) ? raw[0] : raw)?.trim().slice(0, 100) ?? "";
	const tree = await readCategoryTree(session);
	if (tree.status !== "ok") {
		return (
			<>
				{header}
				{tree.status === "forbidden" ? (
					<AccessDenied />
				) : (
					<ErrorState title="Catégories indisponibles" description={tree.message} />
				)}
			</>
		);
	}
	const summary = treeSummary(tree.data);
	const filtered = filterTree(tree.data, q);

	return (
		<>
			{header}
			<div className="mb-5 grid grid-cols-1 gap-3 sm:grid-cols-3">
				<SummaryCard label="Catégories principales" value={String(summary.main)} icon={FolderTree} />
				<SummaryCard label="Sous-catégories" value={String(summary.sub)} icon={Layers} />
				<SummaryCard label="Total" value={String(summary.total)} icon={Tags} />
			</div>

			<SearchFilterBar
				searchLabel="Rechercher une catégorie"
				searchPlaceholder="Nom de la catégorie…"
				values={{ q: q || undefined }}
				resetHref={q ? "/catalogue/categories" : undefined}
			/>

			<p className="mb-2 text-sm text-muted-foreground">
				Nombre de produits : rangés directement dans la catégorie, puis avec ses sous-catégories. Brouillons
				et produits des autres canaux compris, car une catégorie est commune à toute la boutique Saleor.
			</p>

			<Card className="overflow-hidden">
				{summary.total === 0 ? (
					<EmptyState
						icon={FolderTree}
						title="Aucune catégorie pour l'instant"
						description="Créez une première catégorie, puis ses sous-catégories."
						action={newButton}
					/>
				) : filtered.nodes.length === 0 ? (
					<EmptyState
						icon={SearchX}
						title="Aucune catégorie ne correspond"
						description="Vérifiez l'orthographe ou cherchez une partie du nom."
					/>
				) : (
					<CategoryTree
						// A new search starts from its own expansion.
						key={q}
						nodes={filtered.nodes}
						initiallyExpanded={[...filtered.expanded]}
						matches={[...filtered.matches]}
					/>
				)}
			</Card>
		</>
	);
}
