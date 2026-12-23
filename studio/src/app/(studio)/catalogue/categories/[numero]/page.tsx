import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { FolderTree, Info, Package, Plus } from "lucide-react";
import { guardPage } from "@studio/lib/auth/guard";
import { parseCatalogueNumber } from "@studio/lib/catalogue/ids";
import { categoryDeletionBlockers, categoryPaths } from "@studio/lib/categories/rules";
import { plural } from "@studio/lib/format";
import { breadcrumbsFor } from "@studio/lib/navigation";
import { readProtectedReferences } from "@studio/lib/services/catalogue-references";
import { readCategoryDetail, readCategoryTree } from "@studio/lib/services/categories";
import { AccessDenied } from "@studio/ui/access-denied";
import { studioButtonClassName } from "@studio/ui/button";
import { Card, CardSection } from "@studio/ui/card";
import { EmptyState } from "@studio/ui/empty-state";
import { ErrorState } from "@studio/ui/error-state";
import { PageHeader } from "@studio/ui/page-header";
import { CategoryDelete } from "../category-delete";
import { CategoryEditor } from "../category-editor";
import { CategoryProducts } from "../category-products";

export const metadata: Metadata = { title: "Catégorie" };

export default async function CategoryPage({ params }: { params: Promise<{ numero: string }> }) {
	const { allowed, session } = await guardPage(["catalogue.manage"]);
	const crumbs = breadcrumbsFor("/catalogue/categories");
	if (!allowed) {
		return (
			<>
				<PageHeader title="Catégorie" breadcrumbs={crumbs} />
				<AccessDenied />
			</>
		);
	}
	const number = parseCatalogueNumber((await params).numero);
	if (number === null) notFound();
	const [result, tree] = await Promise.all([readCategoryDetail(session, number), readCategoryTree(session)]);
	if (result.status !== "ok" || tree.status !== "ok") {
		const forbidden = result.status === "forbidden" || tree.status === "forbidden";
		const message =
			result.status === "unavailable"
				? result.message
				: tree.status === "unavailable"
					? tree.message
					: undefined;
		return (
			<>
				<PageHeader title="Catégorie" breadcrumbs={crumbs} />
				{forbidden ? <AccessDenied /> : <ErrorState title="Catégorie indisponible" description={message} />}
			</>
		);
	}
	const category = result.data;
	if (!category) notFound();
	const references = await readProtectedReferences(session, {
		kind: "category",
		id: category.id,
		slug: category.slug,
	});
	const blockers = categoryDeletionBlockers({
		totalProducts: category.total,
		subcategories: category.children.length,
		references: references.status === "ok" ? references.data : [],
	});
	if (references.status !== "ok")
		blockers.push(
			"Les liens de la boutique (menus, page d'accueil) n'ont pas pu être vérifiés : réessayez plus tard.",
		);
	const path = [...category.parentPath, category.name];

	return (
		<>
			<PageHeader
				title={category.name}
				description={
					category.parentPath.length > 0 ? `Dans ${category.parentPath.join(" › ")}` : "Catégorie principale"
				}
				breadcrumbs={[...crumbs, { label: category.name }]}
				actions={<CategoryDelete number={category.number} name={category.name} blockers={blockers} />}
			/>

			<Card className="mb-6 grid grid-cols-2 gap-4 p-4 sm:grid-cols-4 sm:p-5">
				<div className="col-span-2 sm:col-span-1">
					<p className="text-xs text-muted-foreground">Emplacement</p>
					<p className="mt-1 text-sm font-medium text-foreground [overflow-wrap:anywhere]">
						{path.join(" › ")}
					</p>
				</div>
				<div>
					<p className="text-xs text-muted-foreground">Produits rangés ici</p>
					<p className="mt-1 text-sm font-medium tabular-nums text-foreground">{category.direct}</p>
				</div>
				<div>
					<p className="text-xs text-muted-foreground">Avec les sous-catégories</p>
					<p className="mt-1 text-sm font-medium tabular-nums text-foreground">{category.total}</p>
				</div>
				<div>
					<p className="text-xs text-muted-foreground">Sous-catégories</p>
					<p className="mt-1 text-sm font-medium tabular-nums text-foreground">{category.children.length}</p>
				</div>
			</Card>

			<div className="space-y-6">
				<CategoryEditor
					category={{
						number: category.number,
						name: category.name,
						slug: category.slug,
						description: category.description,
						descriptionSimplified: category.descriptionSimplified,
						image: category.image,
						parentPath: category.parentPath,
					}}
				/>

				<CardSection
					icon={FolderTree}
					title="Sous-catégories"
					description="Chaque sous-catégorie a sa propre page sur la boutique."
					actions={
						<Link
							href={`/catalogue/categories/nouveau?parent=${category.number}`}
							className={studioButtonClassName({ size: "sm", variant: "outline-solid" })}
						>
							<Plus className="h-4 w-4" aria-hidden="true" />
							Ajouter une sous-catégorie
						</Link>
					}
				>
					<div id="sous-categories">
						{category.children.length === 0 ? (
							<EmptyState
								icon={FolderTree}
								title="Aucune sous-catégorie"
								description="Ajoutez-en une pour affiner le rangement."
								className="py-8"
							/>
						) : (
							<ul className="divide-y divide-border rounded-md border border-border">
								{category.children.map((child) => (
									<li key={child.id} className="flex items-center justify-between gap-3 px-3 py-2.5">
										<Link
											href={`/catalogue/categories/${child.number}`}
											className="min-w-0 text-sm font-medium text-foreground [overflow-wrap:anywhere] hover:text-hibiscus focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
										>
											{child.name}
										</Link>
										<span className="shrink-0 text-xs text-muted-foreground">
											{plural(child.total, "produit", "produits")}
										</span>
									</li>
								))}
							</ul>
						)}
					</div>
				</CardSection>

				<CardSection
					icon={Package}
					title="Produits rangés dans cette catégorie"
					description="Tous canaux et brouillons compris. Sélectionnez-en un ou plusieurs pour les ranger ailleurs."
				>
					<div id="produits">
						<CategoryProducts
							number={category.number}
							categoryId={category.id}
							categoryName={category.name}
							products={category.products}
							destinations={categoryPaths(tree.data)}
						/>
					</div>
				</CardSection>

				<Card className="flex items-start gap-3 p-4 text-sm text-muted-foreground sm:p-5">
					<Info className="mt-0.5 h-4 w-4 shrink-0 text-hibiscus" aria-hidden="true" />
					<div className="space-y-2">
						<p>
							<span className="font-medium text-foreground">
								Une catégorie est commune à tous les canaux.
							</span>{" "}
							Son nom, sa description et son image changent partout où elle est utilisée ; la supprimer la
							retire de tous les canaux.
						</p>
						<p>
							<span className="font-medium text-foreground">Changer de catégorie parente :</span> Saleor ne
							permet pas de déplacer une catégorie. Créez-la sous le bon parent, déplacez-y les produits avec
							« Déplacer les produits vers… », puis supprimez l&apos;ancienne une fois vide. La nouvelle
							catégorie est une autre catégorie pour Saleor : son identité change et son adresse sur la
							boutique peut changer.
						</p>
					</div>
				</Card>
			</div>
		</>
	);
}
