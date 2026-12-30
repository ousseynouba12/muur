import type { Metadata } from "next";
import Link from "next/link";
import { Boxes, ChevronLeft, ChevronRight, ImageOff, PackagePlus, SearchX } from "lucide-react";
import { cn } from "@/lib/utils";
import { guardPage } from "@studio/lib/auth/guard";
import { categoryPaths, findInTree, walkTree } from "@studio/lib/categories/rules";
import { paginate } from "@studio/lib/collections/rules";
import { plural } from "@studio/lib/format";
import {
	DEFAULT_INVENTORY_PAGE_SIZE,
	filterInventory,
	INVENTORY_PAGE_SIZES,
	INVENTORY_VIEWS,
	inventoryListHref,
	inventorySummary,
	parseInventoryListParams,
	describePending,
	STOCK_STATUSES,
	isUnsellableStatus,
	type StockStatus,
	VERIFY_AFTER_MS,
	type InventoryRow,
	type InventoryView,
} from "@studio/lib/inventory/rules";
import { breadcrumbsFor } from "@studio/lib/navigation";
import { readCategoryTree } from "@studio/lib/services/categories";
import { readInventory } from "@studio/lib/services/inventory";
import { AccessDenied } from "@studio/ui/access-denied";
import { studioButtonClassName } from "@studio/ui/button";
import { DataTable, type DataColumn } from "@studio/ui/data-table";
import { EmptyState } from "@studio/ui/empty-state";
import { ErrorState } from "@studio/ui/error-state";
import { PageHeader } from "@studio/ui/page-header";
import { UnsellableStockNotice } from "@studio/ui/unsellable-stock-notice";
import { unsellableNotice } from "@studio/lib/services/channel";
import { SearchFilterBar } from "@studio/ui/search-filter-bar";
import { StatusBadge } from "@studio/ui/status-badge";
import { SummaryCard } from "@studio/ui/summary-card";
import { PageSizeSelect } from "../../commandes/page-size";
import { AdjustDialog } from "./adjust-dialog";
import { HistoryView } from "./history-view";
import { StockTabs } from "./stock-tabs";
import { ThresholdDialog } from "./threshold-dialog";

export const metadata: Metadata = { title: "Stocks" };

const pagerClass =
	"bg-surface inline-flex h-9 items-center gap-1 rounded-md border border-input px-3 text-sm font-medium text-foreground hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

type Row = InventoryRow & { productNumber: number | null };

export default async function CatalogueStocksPage({
	searchParams,
}: {
	searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
	const { allowed, session } = await guardPage(["inventory.manage"]);
	const raw = await searchParams;
	const history = raw.onglet === "historique";
	const header = (actions?: React.ReactNode) => (
		<PageHeader
			title="Stocks"
			description="Suivez vos disponibilités et gérez vos réapprovisionnements."
			breadcrumbs={breadcrumbsFor("/catalogue/stocks")}
			actions={actions}
		/>
	);
	if (!allowed) {
		return (
			<>
				{header()}
				<AccessDenied />
			</>
		);
	}
	const [inventory, tree] = await Promise.all([readInventory(session), readCategoryTree(session)]);
	if (inventory.status !== "ok") {
		return (
			<>
				{header()}
				{inventory.status === "forbidden" ? (
					<AccessDenied />
				) : (
					<ErrorState title="Stocks indisponibles" description={inventory.message} />
				)}
			</>
		);
	}
	const { threshold, channel } = inventory.data;
	const unsellable = unsellableNotice(channel);
	const actions = (
		<>
			<Link href="/catalogue/stocks/reapprovisionner" className={studioButtonClassName({ size: "sm" })}>
				<PackagePlus className="h-4 w-4" aria-hidden="true" />
				Réapprovisionner
			</Link>
			{session.can("inventory.settings").allowed ? (
				<ThresholdDialog threshold={threshold} />
			) : (
				<span className="self-center text-xs text-muted-foreground">Seuil d&apos;alerte : {threshold}</span>
			)}
		</>
	);

	if (history) {
		return (
			<>
				{header(actions)}
				<UnsellableStockNotice warehouses={unsellable} />
				<StockTabs active="historique" />
				<HistoryView
					entries={inventory.data.history}
					raw={raw}
					showWarehouse={
						channel.warehouses.length > 1 ||
						new Set(inventory.data.history.map((entry) => entry.warehouse.id)).size > 1
					}
				/>
			</>
		);
	}

	const params = parseInventoryListParams(raw);
	const rows: Row[] = inventory.data.rows;
	const summary = inventorySummary(rows);
	const categoryNode =
		params.categorie && tree.status === "ok" ? findInTree(tree.data, params.categorie) : null;
	const categoryIds = categoryNode ? new Set([...walkTree([categoryNode])].map((node) => node.id)) : null;
	// Quick-view counts follow the search and category: what each view would show.
	const scoped = filterInventory(rows, { ...params, vue: undefined }, categoryIds);
	const matching = params.vue
		? scoped.filter((row) =>
				(INVENTORY_VIEWS[params.vue!].statuses as readonly StockStatus[]).includes(row.status),
			)
		: scoped;
	const pageSize = params.par ?? DEFAULT_INVENTORY_PAGE_SIZE;
	const page = paginate(matching, params.page ?? 1, pageSize);
	const filtered = Boolean(params.q || params.categorie || params.vue);
	const warehouses = channel.warehouses;

	const columns: DataColumn<Row>[] = [
		{
			key: "produit",
			header: "Produit",
			cell: (row) => (
				<span className="flex min-w-0 items-center gap-3">
					<span className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-md border border-border bg-accent/40">
						{row.thumbnail ? (
							// Saleor's 128 px thumbnail.
							// eslint-disable-next-line @next/next/no-img-element
							<img src={row.thumbnail} alt="" className="h-full w-full object-cover" loading="lazy" />
						) : (
							<ImageOff className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
						)}
					</span>
					<span className="min-w-0">
						{row.productNumber !== null ? (
							<Link
								href={`/catalogue/produits/${row.productNumber}`}
								className="block font-medium text-foreground [overflow-wrap:anywhere] hover:text-hibiscus focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
							>
								{row.productName}
							</Link>
						) : (
							<span className="block font-medium">{row.productName}</span>
						)}
						<span className="block text-xs text-muted-foreground [overflow-wrap:anywhere]">
							{row.options.length > 0
								? row.options.map((option) => `${option.name} : ${option.value}`).join(" · ")
								: row.variantName || "Déclinaison unique"}
						</span>
					</span>
				</span>
			),
		},
		{
			key: "reference",
			header: "Référence",
			cell: (row) => (
				<span className="whitespace-nowrap text-xs text-muted-foreground">{row.sku ?? "—"}</span>
			),
		},
		{
			key: "physique",
			header: "Physique",
			align: "right",
			cell: (row) => <span className="tabular-nums">{row.figures.physical}</span>,
		},
		{
			key: "reserves",
			header: "Réservés",
			align: "right",
			cell: (row) => (
				<span
					className="tabular-nums"
					title={
						row.figures.reserved > 0
							? `${row.figures.allocated} commandes · ${row.figures.reserved} paniers`
							: undefined
					}
				>
					{row.figures.allocated + row.figures.reserved}
				</span>
			),
		},
		{
			key: "disponibles",
			header: "Disponibles",
			align: "right",
			cell: (row) => (
				<span className="font-medium tabular-nums">{row.tracked ? row.figures.available : "Illimité"}</span>
			),
		},
		{
			key: "statut",
			header: "Statut",
			cell: (row) => (
				<span className="inline-flex flex-wrap justify-end gap-1 md:justify-start">
					<StatusBadge tone={STOCK_STATUSES[row.status].tone}>{STOCK_STATUSES[row.status].label}</StatusBadge>
					{row.pending ? <StatusBadge tone="warning">À vérifier</StatusBadge> : null}
				</span>
			),
		},
		{
			key: "ajuster",
			header: "",
			align: "right",
			cell: (row) => (
				<AdjustDialog
					target={{
						variantId: row.variantId,
						productName: row.productName,
						label:
							row.options.map((option) => option.value).join(" / ") ||
							row.variantName ||
							"Déclinaison unique",
						tracked: row.tracked,
						lines: row.lines,
						pending: row.pending
							? {
									pendingId: row.pending.id,
									description: describePending(row.pending),
									canConfirmAt: new Date(Date.parse(row.pending.at) + VERIFY_AFTER_MS).toISOString(),
								}
							: null,
					}}
					warehouses={warehouses}
				/>
			),
		},
	];

	const views: { view: InventoryView | undefined; label: string; count: number }[] = [
		{ view: undefined, label: "Tous", count: scoped.length },
		{
			view: "faible",
			label: INVENTORY_VIEWS.faible.label,
			count: scoped.filter((row) => row.status === "faible").length,
		},
		{
			view: "rupture",
			label: INVENTORY_VIEWS.rupture.label,
			count: scoped.filter((row) => row.status === "rupture").length,
		},
		// Units there but not for sale (delivery setup): shown only when the case exists.
		...(summary.blocked > 0 || params.vue === "non-vendable"
			? [
					{
						view: "non-vendable" as const,
						label: INVENTORY_VIEWS["non-vendable"].label,
						count: scoped.filter((row) => isUnsellableStatus(row.status)).length,
					},
				]
			: []),
	];

	return (
		<>
			{header(actions)}
			<UnsellableStockNotice warehouses={unsellable} />
			<StockTabs active="stocks" />

			<section aria-labelledby="stock-totaux">
				<h2 id="stock-totaux" className="sr-only">
					Totaux de la boutique
				</h2>
				<div className="mb-2 grid grid-cols-2 gap-3 lg:grid-cols-4">
					<SummaryCard
						label="Stock physique"
						value={String(summary.physical)}
						hint="Unités enregistrées en entrepôt"
					/>
					<SummaryCard
						label="Réservés"
						value={String(summary.held)}
						hint="Unités retenues par des commandes"
					/>
					<SummaryCard
						label="Disponibles"
						value={String(summary.available)}
						hint={
							summary.blockedUnits > 0
								? `Unités encore en vente · ${summary.blockedUnits} en stock mais non vendables (livraison)`
								: "Unités encore en vente"
						}
					/>
					<SummaryCard
						label="Déclinaisons en alerte"
						value={String(summary.alerts)}
						hint={`${summary.out} en rupture · ${summary.low} en stock faible (≤ ${threshold})${summary.blocked > 0 ? ` · ${summary.blocked} non vendable${summary.blocked > 1 ? "s" : ""}` : ""}`}
						href={summary.out > 0 ? "/catalogue/stocks?vue=rupture" : "/catalogue/stocks?vue=faible"}
					/>
				</div>
				<p className="mb-5 text-xs text-muted-foreground">
					Toute la boutique : {plural(summary.tracked, "déclinaison suivie", "déclinaisons suivies")},
					entrepôt
					{warehouses.length > 1 ? "s" : ""} {warehouses.map((warehouse) => warehouse.name).join(", ")}
					{summary.untracked > 0
						? ` · ${plural(summary.untracked, "déclinaison", "déclinaisons")} sans suivi de stock (vente illimitée), non comptée${summary.untracked > 1 ? "s" : ""}`
						: ""}
					.
				</p>
			</section>

			<nav aria-label="Stocks par statut" className="mb-4 flex flex-wrap gap-2">
				{views.map(({ view, label, count }) => {
					const active = params.vue === view;
					return (
						<Link
							key={view ?? "tous"}
							href={inventoryListHref(
								{ q: params.q, categorie: params.categorie, par: params.par },
								{ vue: view },
							)}
							aria-current={active ? "page" : undefined}
							className={cn(
								"bg-surface inline-flex h-9 items-center gap-2 rounded-md border px-3 text-sm transition-colors hover:border-hibiscus/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
								active
									? "border-primary font-medium text-foreground ring-1 ring-primary"
									: "border-border text-muted-foreground",
							)}
						>
							{label}
							<span className="tabular-nums text-foreground">{count}</span>
						</Link>
					);
				})}
			</nav>

			<SearchFilterBar
				searchLabel="Rechercher une déclinaison"
				searchPlaceholder="Produit, référence, taille, couleur…"
				values={{ q: params.q, categorie: params.categorie }}
				hidden={{ vue: params.vue, par: params.par ? String(params.par) : undefined }}
				filters={
					tree.status === "ok"
						? [
								{
									name: "categorie",
									label: "Catégorie",
									options: categoryPaths(tree.data).map((option) => ({
										value: option.id,
										label: option.label,
									})),
								},
							]
						: []
				}
				resetHref={filtered ? "/catalogue/stocks" : undefined}
			/>

			<p className="mb-2 text-sm text-muted-foreground" aria-live="polite">
				{plural(matching.length, "déclinaison", "déclinaisons")}
				{filtered ? (matching.length > 1 ? " correspondantes" : " correspondante") : ""}
				{categoryNode ? ` · catégorie « ${categoryNode.path.join(" › ")} » et ses sous-catégories` : ""}
			</p>
			<DataTable
				caption="Stocks par déclinaison"
				columns={columns}
				rows={page.rows}
				rowKey={(row) => row.variantId}
				empty={
					filtered ? (
						<EmptyState
							icon={SearchX}
							title="Aucune déclinaison ne correspond"
							description="Modifiez la recherche, la catégorie ou la vue."
						/>
					) : (
						<EmptyState
							icon={Boxes}
							title="Aucune déclinaison dans la boutique"
							description="Les déclinaisons des produits rattachés à la boutique apparaissent ici."
						/>
					)
				}
			/>
			<div className="mt-4 flex flex-col-reverse items-center justify-between gap-3 sm:flex-row">
				<PageSizeSelect
					value={pageSize}
					sizes={INVENTORY_PAGE_SIZES}
					label="Déclinaisons par page"
					fallbackHref="/catalogue/stocks"
					hrefFor={Object.fromEntries(
						INVENTORY_PAGE_SIZES.map((size) => [
							size,
							inventoryListHref(params, { par: size === DEFAULT_INVENTORY_PAGE_SIZE ? undefined : size }),
						]),
					)}
				/>
				{page.pages > 1 ? (
					<nav aria-label="Pagination" className="flex items-center gap-2">
						{page.page > 1 ? (
							<Link
								href={inventoryListHref(params, { page: page.page > 2 ? page.page - 1 : undefined })}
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
								href={inventoryListHref(params, { page: page.page + 1 })}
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
