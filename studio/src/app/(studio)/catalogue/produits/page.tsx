import type { Metadata } from "next";
import Link from "next/link";
import { ChevronLeft, ChevronRight, ImageOff, Package, Plus, SearchX } from "lucide-react";
import { cn } from "@/lib/utils";
import { guardPage } from "@studio/lib/auth/guard";
import { formatMoney, plural } from "@studio/lib/format";
import { breadcrumbsFor } from "@studio/lib/navigation";
import {
	DEFAULT_PRODUCT_PAGE_SIZE,
	parseProductListParams,
	PRODUCT_PAGE_SIZES,
	PRODUCT_VIEWS,
	productListHref,
	type ProductListParams,
	type ProductView,
} from "@studio/lib/products/list-query";
import { PUBLICATION_STATUSES } from "@studio/lib/products/rules";
import { DEFAULT_LOW_STOCK_THRESHOLD, STOCK_STATUSES, stockStatus } from "@studio/lib/inventory/rules";
import {
	readCategories,
	readProductsCounts,
	readProductsList,
	type ProductRow,
} from "@studio/lib/services/products";
import { AccessDenied } from "@studio/ui/access-denied";
import { studioButtonClassName } from "@studio/ui/button";
import { DataTable, type DataColumn } from "@studio/ui/data-table";
import { EmptyState } from "@studio/ui/empty-state";
import { ErrorState } from "@studio/ui/error-state";
import { PageHeader } from "@studio/ui/page-header";
import { SearchFilterBar } from "@studio/ui/search-filter-bar";
import { StatusBadge } from "@studio/ui/status-badge";
import { UnsellableStockNotice } from "@studio/ui/unsellable-stock-notice";
import { PageSizeSelect } from "../../commandes/page-size";

export const metadata: Metadata = { title: "Produits" };

const pagerClass =
	"bg-surface inline-flex h-9 items-center gap-1 rounded-md border border-input px-3 text-sm font-medium text-foreground hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

const hasFilters = (params: ProductListParams) => Boolean(params.q || params.categorie);

function priceLabel(price: ProductRow["price"]): string {
	if (!price) return "Prix à définir";
	const min = formatMoney(price.min, price.currency);
	return price.min === price.max ? min : `À partir de ${min}`;
}

export default async function ProductsPage({
	searchParams,
}: {
	searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
	const { allowed, session } = await guardPage(["catalogue.manage"]);
	const newButton = (
		<Link href="/catalogue/produits/nouveau" className={studioButtonClassName({ size: "sm" })}>
			<Plus className="h-4 w-4" aria-hidden="true" />
			Nouveau produit
		</Link>
	);
	const header = (
		<PageHeader
			title="Produits"
			description="Créez et publiez vos créations : photos, descriptions, prix, tailles et couleurs."
			breadcrumbs={breadcrumbsFor("/catalogue/produits")}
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

	const params = parseProductListParams(await searchParams);
	const [result, counts, categories] = await Promise.all([
		readProductsList(session, params),
		readProductsCounts(session),
		readCategories(session),
	]);
	const filtered = hasFilters(params) || Boolean(params.vue);
	const threshold = result.status === "ok" ? result.data.threshold : DEFAULT_LOW_STOCK_THRESHOLD;
	const pageSize = params.par ?? DEFAULT_PRODUCT_PAGE_SIZE;
	const page = params.page ?? 1;
	const keep = { q: params.q, categorie: params.categorie, par: params.par };

	const columns: DataColumn<ProductRow>[] = [
		{
			key: "produit",
			header: "Produit",
			cell: (product) => (
				<span className="flex min-w-0 items-center gap-3">
					<span className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-md border border-border bg-accent/40">
						{product.thumbnail ? (
							// Saleor serves a 128 px thumbnail already: no further optimisation needed.
							// eslint-disable-next-line @next/next/no-img-element
							<img src={product.thumbnail.url} alt="" className="h-full w-full object-cover" loading="lazy" />
						) : (
							<ImageOff className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
						)}
					</span>
					<span className="min-w-0">
						<span className="block font-medium [overflow-wrap:anywhere]">{product.name}</span>
						<span className="block text-xs font-normal text-muted-foreground">
							{plural(product.variants, "déclinaison", "déclinaisons")}
						</span>
					</span>
				</span>
			),
		},
		{
			key: "categorie",
			header: "Catégorie",
			cell: (product) => product.category ?? <span className="text-muted-foreground">Sans catégorie</span>,
		},
		{
			key: "prix",
			header: "Prix",
			cell: (product) => <span className="whitespace-nowrap tabular-nums">{priceLabel(product.price)}</span>,
		},
		{
			key: "stock",
			header: "Stock",
			cell: (product) => {
				const tracked = product.variants > product.stock.untracked;
				const status = stockStatus(product.stock.available, threshold, tracked, {
					units: product.stock.blocked,
					cause: product.stock.blockedCause,
				});
				if (status === "en-stock")
					return (
						<span className="whitespace-nowrap tabular-nums">
							{plural(product.stock.available, "disponible", "disponibles")}
						</span>
					);
				return (
					<StatusBadge tone={STOCK_STATUSES[status].tone}>
						{status === "faible" ? `Stock faible · ${product.stock.available}` : STOCK_STATUSES[status].label}
					</StatusBadge>
				);
			},
		},
		{
			key: "statut",
			header: "Statut",
			cell: (product) => {
				const status = PUBLICATION_STATUSES[product.publication];
				return <StatusBadge tone={status.tone}>{status.label}</StatusBadge>;
			},
		},
	];

	const cards: { view: ProductView | undefined; label: string; count: number | null }[] = [
		{ view: undefined, label: "Tous", count: counts.status === "ok" ? counts.data.all : null },
		...(Object.keys(PRODUCT_VIEWS) as ProductView[]).map((view) => ({
			view,
			label: PRODUCT_VIEWS[view].label,
			count: counts.status === "ok" ? counts.data[view] : null,
		})),
	];

	return (
		<>
			{header}
			{result.status === "ok" ? (
				<UnsellableStockNotice warehouses={result.data.unsellableWarehouses} />
			) : null}

			<nav aria-label="Produits par statut" className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
				{cards.map(({ view, label, count }) => {
					const active = params.vue === view;
					return (
						<Link
							key={view ?? "tous"}
							href={productListHref(keep, { vue: view })}
							aria-current={active ? "page" : undefined}
							className={cn(
								"bg-surface rounded-lg border p-4 transition-colors hover:border-hibiscus/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
								active ? "border-primary ring-1 ring-primary" : "border-border",
							)}
						>
							<span className="block text-sm text-muted-foreground">{label}</span>
							<span className="mt-1 block text-2xl font-semibold tabular-nums text-foreground">
								{count ?? <span className="text-base font-normal text-muted-foreground">Indisponible</span>}
							</span>
							{view === undefined && counts.status === "ok" && counts.data.incomplete > 0 ? (
								<span className="mt-1 block text-xs text-warning">
									dont {plural(counts.data.incomplete, "produit", "produits")} à compléter (sans prix)
								</span>
							) : null}
						</Link>
					);
				})}
			</nav>

			<SearchFilterBar
				searchLabel="Rechercher un produit"
				searchPlaceholder="Nom du produit ou référence…"
				values={{ q: params.q, categorie: params.categorie }}
				hidden={{ vue: params.vue, par: params.par ? String(params.par) : undefined }}
				filters={
					categories.status === "ok"
						? [
								{
									name: "categorie",
									label: "Catégorie",
									options: categories.data.map((category) => ({ value: category.id, label: category.label })),
								},
							]
						: []
				}
				resetHref={filtered ? "/catalogue/produits" : undefined}
			/>

			{result.status === "ok" ? (
				<>
					<p className="mb-2 text-sm text-muted-foreground" aria-live="polite">
						{result.data.totalCount === null
							? "Produits triés par date de création (les plus récents)"
							: `${plural(result.data.totalCount, "produit", "produits")}${filtered ? (result.data.totalCount > 1 ? " correspondants" : " correspondant") : ""} · les plus récents d'abord`}
					</p>
					<DataTable
						caption="Produits"
						columns={columns}
						rows={result.data.rows}
						rowKey={(product) => product.id}
						rowHref={(product) => `/catalogue/produits/${product.number}`}
						empty={
							filtered ? (
								<EmptyState
									icon={SearchX}
									title="Aucun produit ne correspond"
									description="Modifiez la recherche ou les filtres. Un produit tout juste créé peut mettre quelques secondes à apparaître dans la recherche."
								/>
							) : (
								<EmptyState
									icon={Package}
									title="Aucun produit pour l'instant"
									description="Créez votre première création : elle restera en brouillon jusqu'à sa publication."
									action={newButton}
								/>
							)
						}
					/>
					<div className="mt-4 flex flex-col-reverse items-center justify-between gap-3 sm:flex-row">
						<PageSizeSelect
							value={pageSize}
							sizes={PRODUCT_PAGE_SIZES}
							label="Produits par page"
							fallbackHref="/catalogue/produits"
							hrefFor={Object.fromEntries(
								PRODUCT_PAGE_SIZES.map((size) => [
									size,
									productListHref(params, {
										par: size === DEFAULT_PRODUCT_PAGE_SIZE ? undefined : size,
										vue: params.vue,
									}),
								]),
							)}
						/>
						{result.data.pageInfo.hasPreviousPage || result.data.pageInfo.hasNextPage ? (
							<nav aria-label="Pagination" className="flex items-center gap-2">
								{result.data.pageInfo.hasPreviousPage && result.data.pageInfo.startCursor ? (
									<Link
										href={productListHref(params, {
											avant: result.data.pageInfo.startCursor,
											apres: undefined,
											page: page > 2 ? page - 1 : undefined,
										})}
										className={pagerClass}
										aria-label="Page précédente"
									>
										<ChevronLeft className="h-4 w-4" aria-hidden="true" />
									</Link>
								) : null}
								<span className="text-sm text-muted-foreground" aria-current="page">
									Page {page}
									{result.data.totalCount
										? ` sur ${Math.max(1, Math.ceil(result.data.totalCount / pageSize))}`
										: ""}
								</span>
								{result.data.pageInfo.hasNextPage && result.data.pageInfo.endCursor ? (
									<Link
										href={productListHref(params, {
											apres: result.data.pageInfo.endCursor,
											avant: undefined,
											page: page + 1,
										})}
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
			) : result.status === "forbidden" ? (
				<AccessDenied />
			) : (
				<ErrorState title="Produits indisponibles" description={result.message} />
			)}
		</>
	);
}
