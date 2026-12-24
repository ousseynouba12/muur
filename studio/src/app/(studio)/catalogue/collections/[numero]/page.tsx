import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Info, Package } from "lucide-react";
import { guardPage } from "@studio/lib/auth/guard";
import { parseCatalogueNumber } from "@studio/lib/catalogue/ids";
import { categoryDeletionBlockers } from "@studio/lib/categories/rules";
import { COLLECTION_STATUSES } from "@studio/lib/collections/rules";
import { formatDateTime, plural } from "@studio/lib/format";
import { breadcrumbsFor } from "@studio/lib/navigation";
import { readProtectedReferences } from "@studio/lib/services/catalogue-references";
import { readCollectionDetail } from "@studio/lib/services/collections";
import { AccessDenied } from "@studio/ui/access-denied";
import { Card, CardSection } from "@studio/ui/card";
import { ErrorState } from "@studio/ui/error-state";
import { PageHeader } from "@studio/ui/page-header";
import { StatusBadge } from "@studio/ui/status-badge";
import { CollectionActions } from "../collection-actions";
import { CollectionEditor } from "../collection-editor";
import { CollectionProducts } from "../collection-products";
import { CollectionSyncBanner, CollectionSyncProvider } from "../collection-sync";

export const metadata: Metadata = { title: "Collection" };

export default async function CollectionPage({ params }: { params: Promise<{ numero: string }> }) {
	const { allowed, session } = await guardPage(["catalogue.manage"]);
	const crumbs = breadcrumbsFor("/catalogue/collections");
	if (!allowed) {
		return (
			<>
				<PageHeader title="Collection" breadcrumbs={crumbs} />
				<AccessDenied />
			</>
		);
	}
	const number = parseCatalogueNumber((await params).numero);
	if (number === null) notFound();
	const result = await readCollectionDetail(session, number);
	if (result.status !== "ok") {
		return (
			<>
				<PageHeader title="Collection" breadcrumbs={crumbs} />
				{result.status === "forbidden" ? (
					<AccessDenied />
				) : (
					<ErrorState title="Collection indisponible" description={result.message} />
				)}
			</>
		);
	}
	const collection = result.data;
	if (!collection) notFound();
	const references = await readProtectedReferences(session, {
		kind: "collection",
		id: collection.id,
		slug: collection.slug,
	});
	const blockers = categoryDeletionBlockers({
		totalProducts: 0,
		subcategories: 0,
		references: references.status === "ok" ? references.data : [],
	});
	if (references.status !== "ok")
		blockers.push(
			"Les liens de la boutique (menus, page d'accueil) n'ont pas pu être vérifiés : réessayez plus tard.",
		);
	const status = COLLECTION_STATUSES[collection.status];
	const inShop = collection.products.filter(
		(product) => product.publication === "publie" && product.inChannel,
	).length;

	return (
		<CollectionSyncProvider>
			<PageHeader
				title={collection.name}
				breadcrumbs={[...crumbs, { label: collection.name }]}
				actions={
					<CollectionActions
						number={collection.number}
						name={collection.name}
						published={collection.status === "publiee"}
						productCount={collection.products.length}
						otherChannels={collection.otherChannels}
						blockers={blockers}
						homepageUses={
							references.status === "ok"
								? references.data.flatMap((reference) =>
										reference.kind === "homepage" && reference.href
											? [{ label: reference.label, href: reference.href }]
											: [],
									)
								: []
						}
					/>
				}
			/>
			<CollectionSyncBanner number={collection.number} />

			<Card className="mb-6 grid grid-cols-2 gap-4 p-4 sm:grid-cols-3 sm:p-5">
				<div>
					<p className="text-xs text-muted-foreground">Statut sur la boutique</p>
					<div className="mt-1">
						<StatusBadge tone={status.tone}>{status.label}</StatusBadge>
					</div>
					{collection.status === "publiee" && collection.publishedAt ? (
						<p className="mt-1 text-xs text-muted-foreground">
							depuis le {formatDateTime(collection.publishedAt)}
						</p>
					) : null}
				</div>
				<div>
					<p className="text-xs text-muted-foreground">Produits</p>
					<p className="mt-1 text-sm font-medium tabular-nums text-foreground">
						{collection.products.length}
					</p>
				</div>
				<div className="col-span-2 sm:col-span-1">
					<p className="text-xs text-muted-foreground">Visibles sur la boutique</p>
					<p className="mt-1 text-sm font-medium tabular-nums text-foreground">
						{plural(inShop, "produit publié", "produits publiés")}
					</p>
				</div>
			</Card>

			<div className="space-y-6">
				<CollectionEditor
					collection={{
						number: collection.number,
						name: collection.name,
						slug: collection.slug,
						description: collection.description,
						descriptionSimplified: collection.descriptionSimplified,
						image: collection.image,
					}}
				/>
				<CardSection
					icon={Package}
					title="Produits de la collection"
					description="Un produit peut appartenir à plusieurs collections. Les brouillons n'apparaissent pas sur la boutique."
				>
					<CollectionProducts number={collection.number} products={collection.products} />
				</CardSection>
				<Card className="flex items-start gap-3 p-4 text-sm text-muted-foreground sm:p-5">
					<Info className="mt-0.5 h-4 w-4 shrink-0 text-hibiscus" aria-hidden="true" />
					<p>
						<span className="font-medium text-foreground">Une collection est commune à tous les canaux</span>{" "}
						: son nom, sa description, son image et ses produits sont partagés. Seule sa publication est
						propre à chaque canal ; le Studio ne modifie que celle de sa boutique. La mise en avant sur la
						page d&apos;accueil se règle dans « Ma vitrine ».
					</p>
				</Card>
			</div>
		</CollectionSyncProvider>
	);
}
