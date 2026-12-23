import type { Metadata } from "next";
import Link from "next/link";
import { ChevronLeft, ChevronRight, ImageOff, Layers, Plus, SearchX } from "lucide-react";
import { cn } from "@/lib/utils";
import { guardPage } from "@studio/lib/auth/guard";
import {
	collectionCounts,
	collectionListHref,
	COLLECTION_PAGE_SIZES,
	COLLECTION_STATUSES,
	COLLECTION_VIEWS,
	DEFAULT_COLLECTION_PAGE_SIZE,
	filterCollections,
	paginate,
	parseCollectionListParams,
	type CollectionView,
} from "@studio/lib/collections/rules";
import { plural } from "@studio/lib/format";
import { breadcrumbsFor } from "@studio/lib/navigation";
import { readCollectionsList, type CollectionRow } from "@studio/lib/services/collections";
import { AccessDenied } from "@studio/ui/access-denied";
import { studioButtonClassName } from "@studio/ui/button";
import { DataTable, type DataColumn } from "@studio/ui/data-table";
import { EmptyState } from "@studio/ui/empty-state";
import { ErrorState } from "@studio/ui/error-state";
import { PageHeader } from "@studio/ui/page-header";
import { SearchFilterBar } from "@studio/ui/search-filter-bar";
import { StatusBadge } from "@studio/ui/status-badge";
import { PageSizeSelect } from "../../commandes/page-size";

export const metadata: Metadata = { title: "Collections" };

const pagerClass =
	"bg-surface inline-flex h-9 items-center gap-1 rounded-md border border-input px-3 text-sm font-medium text-foreground hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

export default async function CatalogueCollectionsPage({
	searchParams,
}: {
	searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
	const { allowed, session } = await guardPage(["catalogue.manage"]);
	const newButton = (
		<Link href="/catalogue/collections/nouvelle" className={studioButtonClassName({ size: "sm" })}>
			<Plus className="h-4 w-4" aria-hidden="true" />
			Nouvelle collection
		</Link>
	);
	const header = (
		<PageHeader
			title="Collections"
			description="Composez vos collections et choisissez l'ordre de leurs créations."
			breadcrumbs={breadcrumbsFor("/catalogue/collections")}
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

	const params = parseCollectionListParams(await searchParams);
	const result = await readCollectionsList(session);
	if (result.status !== "ok") {
		return (
			<>
				{header}
				{result.status === "forbidden" ? (
					<AccessDenied />
				) : (
					<ErrorState title="Collections indisponibles" description={result.message} />
				)}
			</>
		);
	}
	const counts = collectionCounts(result.data);
	const matching = filterCollections(result.data, params);
	const pageSize = params.par ?? DEFAULT_COLLECTION_PAGE_SIZE;
	const page = paginate(matching, params.page ?? 1, pageSize);
	const filtered = Boolean(params.q || params.vue);

	const columns: DataColumn<CollectionRow>[] = [
		{
			key: "collection",
			header: "Collection",
			cell: (collection) => (
				<span className="flex min-w-0 items-center gap-3">
					<span className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-md border border-border bg-accent/40">
						{collection.image ? (
							// Saleor's 128 px thumbnail.
							// eslint-disable-next-line @next/next/no-img-element
							<img src={collection.image.url} alt="" className="h-full w-full object-cover" loading="lazy" />
						) : (
							<ImageOff className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
						)}
					</span>
					<span className="min-w-0 font-medium [overflow-wrap:anywhere]">{collection.name}</span>
				</span>
			),
		},
		{
			key: "produits",
			header: "Produits",
			cell: (collection) => (
				<span className="whitespace-nowrap tabular-nums">
					{plural(collection.products, "produit", "produits")}
				</span>
			),
		},
		{
			key: "statut",
			header: "Statut",
			cell: (collection) => {
				const status = COLLECTION_STATUSES[collection.status];
				return <StatusBadge tone={status.tone}>{status.label}</StatusBadge>;
			},
		},
	];

	const cards: { view: CollectionView | undefined; label: string; count: number }[] = [
		{ view: undefined, label: "Toutes", count: counts.all },
		{ view: "publiees", label: COLLECTION_VIEWS.publiees.label, count: counts.publiees },
		{ view: "brouillons", label: COLLECTION_VIEWS.brouillons.label, count: counts.brouillons },
	];

	return (
		<>
			{header}
			<nav aria-label="Collections par statut" className="mb-5 grid grid-cols-1 gap-3 sm:grid-cols-3">
				{cards.map(({ view, label, count }) => {
					const active = params.vue === view;
					return (
						<Link
							key={view ?? "toutes"}
							href={collectionListHref({ q: params.q, par: params.par }, { vue: view })}
							aria-current={active ? "page" : undefined}
							className={cn(
								"bg-surface rounded-lg border p-4 transition-colors hover:border-hibiscus/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
								active ? "border-primary ring-1 ring-primary" : "border-border",
							)}
						>
							<span className="block text-sm text-muted-foreground">{label}</span>
							<span className="mt-1 block text-2xl font-semibold tabular-nums text-foreground">{count}</span>
						</Link>
					);
				})}
			</nav>

			<SearchFilterBar
				searchLabel="Rechercher une collection"
				searchPlaceholder="Nom de la collection…"
				values={{ q: params.q }}
				hidden={{ vue: params.vue, par: params.par ? String(params.par) : undefined }}
				resetHref={filtered ? "/catalogue/collections" : undefined}
			/>

			<p className="mb-2 text-sm text-muted-foreground" aria-live="polite">
				{plural(matching.length, "collection", "collections")}
				{filtered ? (matching.length > 1 ? " correspondantes" : " correspondante") : ""} · statut sur la
				boutique du Studio · par ordre alphabétique
			</p>
			<DataTable
				caption="Collections"
				columns={columns}
				rows={page.rows}
				rowKey={(collection) => collection.id}
				rowHref={(collection) => `/catalogue/collections/${collection.number}`}
				empty={
					filtered ? (
						<EmptyState
							icon={SearchX}
							title="Aucune collection ne correspond"
							description="Modifiez la recherche ou changez de vue."
						/>
					) : (
						<EmptyState
							icon={Layers}
							title="Aucune collection pour l'instant"
							description="Créez votre première collection : elle restera en brouillon jusqu'à sa publication."
							action={newButton}
						/>
					)
				}
			/>
			<div className="mt-4 flex flex-col-reverse items-center justify-between gap-3 sm:flex-row">
				<PageSizeSelect
					value={pageSize}
					sizes={COLLECTION_PAGE_SIZES}
					label="Collections par page"
					fallbackHref="/catalogue/collections"
					hrefFor={Object.fromEntries(
						COLLECTION_PAGE_SIZES.map((size) => [
							size,
							collectionListHref(params, { par: size === DEFAULT_COLLECTION_PAGE_SIZE ? undefined : size }),
						]),
					)}
				/>
				{page.pages > 1 ? (
					<nav aria-label="Pagination" className="flex items-center gap-2">
						{page.page > 1 ? (
							<Link
								href={collectionListHref(params, { page: page.page > 2 ? page.page - 1 : undefined })}
								className={pagerClass}
								aria-label="Page précédente"
							>
								<ChevronLeft className="h-4 w-4" aria-hidden="true" />
							</Link>
						) : null}
						<span className="text-sm text-muted-foreground" aria-current="page">
							Page {page.page} sur {page.pages}
						</span>
						{page.page < page.pages ? (
							<Link
								href={collectionListHref(params, { page: page.page + 1 })}
								className={pagerClass}
								aria-label="Page suivante"
							>
								<ChevronRight className="h-4 w-4" aria-hidden="true" />
							</Link>
						) : null}
					</nav>
				) : null}
			</div>
		</>
	);
}
