import Link from "next/link";
import { ChevronLeft, ChevronRight, History, Info, SearchX } from "lucide-react";
import { paginate } from "@studio/lib/collections/rules";
import { formatDateTime, plural } from "@studio/lib/format";
import {
	ADJUSTMENT_TYPES,
	filterHistory,
	HISTORY_PER_VARIANT,
	parseHistoryParams,
	type HistoryEntry,
	type HistoryParams,
} from "@studio/lib/inventory/rules";
import { Card } from "@studio/ui/card";
import { DataTable, type DataColumn } from "@studio/ui/data-table";
import { EmptyState } from "@studio/ui/empty-state";
import { SearchFilterBar } from "@studio/ui/search-filter-bar";

const PAGE_SIZE = 25;
const pagerClass =
	"bg-surface inline-flex h-9 items-center gap-1 rounded-md border border-input px-3 text-sm font-medium text-foreground hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

type Entry = HistoryEntry & { variantId: string; productNumber: number | null };

function href(params: HistoryParams, page?: number) {
	const query = new URLSearchParams({ onglet: "historique" });
	if (params.q) query.set("q", params.q);
	if (params.type) query.set("type", params.type);
	if (params.du) query.set("du", params.du);
	if (params.au) query.set("au", params.au);
	if (page && page > 1) query.set("page", String(page));
	return `/catalogue/stocks?${query.toString()}`;
}

const frenchDay = (iso?: string) =>
	iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : undefined;

/**
 * Manual adjustments made in Studio (and the initial stock of variants created in Studio),
 * read from Saleor where they are stored with each variant. Saleor's own order-related stock
 * changes (allocations, shipments, cancellations) are not listed: they belong to the orders.
 */
export function HistoryView({
	entries,
	raw,
	showWarehouse,
}: {
	entries: Entry[];
	raw: Record<string, string | string[] | undefined>;
	/** Several warehouses involved: show the column (each entry always records its warehouse). */
	showWarehouse: boolean;
}) {
	const params = parseHistoryParams(raw);
	const matching = filterHistory(entries, params) as Entry[];
	const page = paginate(matching, params.page ?? 1, PAGE_SIZE);
	const filtered = Boolean(params.q || params.type || params.du || params.au);

	const columns: DataColumn<Entry>[] = [
		{
			key: "date",
			header: "Date",
			cell: (entry) => <span className="whitespace-nowrap tabular-nums">{formatDateTime(entry.at)}</span>,
		},
		{
			key: "produit",
			header: "Produit",
			cell: (entry) => (
				<span className="min-w-0">
					{entry.productNumber !== null ? (
						<Link
							href={`/catalogue/produits/${entry.productNumber}`}
							className="block font-medium text-foreground [overflow-wrap:anywhere] hover:text-hibiscus focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
						>
							{entry.product}
						</Link>
					) : (
						<span className="block font-medium">{entry.product}</span>
					)}
					<span className="block text-xs text-muted-foreground">{entry.variant || "Déclinaison unique"}</span>
				</span>
			),
		},
		{
			key: "operation",
			header: "Opération",
			cell: (entry) => (
				<span className="block min-w-0">
					<span className="block">{ADJUSTMENT_TYPES[entry.type].label}</span>
					<span className="block text-xs text-muted-foreground [overflow-wrap:anywhere]">
						{ADJUSTMENT_TYPES[entry.type].reasons[entry.reason] ?? entry.reason}
						{entry.note ? ` — ${entry.note}` : ""}
					</span>
				</span>
			),
		},
		{
			key: "quantite",
			header: "Stock physique",
			cell: (entry) => {
				const difference = entry.after - entry.before;
				return (
					<span className="whitespace-nowrap tabular-nums">
						{entry.before} → {entry.after}{" "}
						<span className={difference > 0 ? "text-success" : "text-destructive"}>
							({difference > 0 ? "+" : "−"}
							{Math.abs(difference)})
						</span>
					</span>
				);
			},
		},
		...(showWarehouse
			? [
					{
						key: "entrepot",
						header: "Entrepôt",
						hideOnMobile: true,
						cell: (entry: Entry) => entry.warehouse.name,
					},
				]
			: []),
		{ key: "par", header: "Par", cell: (entry) => entry.staff.name },
	];

	return (
		<>
			<Card className="mb-5 flex items-start gap-3 p-4 text-sm text-muted-foreground">
				<Info className="mt-0.5 h-4 w-4 shrink-0 text-hibiscus" aria-hidden="true" />
				<p>
					Les ajustements faits dans le Studio (réapprovisionnements, sorties, corrections, stock initial des
					déclinaisons créées ici). Les mouvements automatiques de Saleor — réservations et expéditions de
					commandes, annulations — n&apos;y figurent pas : ils se suivent sur chaque commande. Les{" "}
					{HISTORY_PER_VARIANT} derniers ajustements de chaque déclinaison sont conservés.
				</p>
			</Card>
			<SearchFilterBar
				searchLabel="Rechercher un ajustement"
				searchPlaceholder="Produit, déclinaison, personne, précision…"
				values={{ q: params.q, type: params.type, du: frenchDay(params.du), au: frenchDay(params.au) }}
				hidden={{ onglet: "historique" }}
				filters={[
					{
						name: "type",
						label: "Opération",
						options: Object.entries(ADJUSTMENT_TYPES).map(([value, definition]) => ({
							value,
							label: definition.label,
						})),
					},
				]}
				dateRange={{ fromName: "du", toName: "au", fromLabel: "Du", toLabel: "Au" }}
				resetHref={filtered ? "/catalogue/stocks?onglet=historique" : undefined}
			/>
			<p className="mb-2 text-sm text-muted-foreground" aria-live="polite">
				{plural(matching.length, "ajustement", "ajustements")} · les plus récents d&apos;abord
			</p>
			<DataTable
				caption="Historique des ajustements"
				columns={columns}
				rows={page.rows}
				rowKey={(entry) => `${entry.variantId}:${entry.id}`}
				empty={
					filtered ? (
						<EmptyState
							icon={SearchX}
							title="Aucun ajustement ne correspond"
							description="Modifiez la recherche, l'opération ou les dates."
						/>
					) : (
						<EmptyState
							icon={History}
							title="Aucun ajustement pour l'instant"
							description="Chaque ajustement fait depuis le Studio apparaîtra ici."
						/>
					)
				}
			/>
			{page.pages > 1 ? (
				<nav aria-label="Pagination" className="mt-4 flex items-center justify-end gap-2">
					{page.page > 1 ? (
						<Link href={href(params, page.page - 1)} className={pagerClass} aria-label="Page précédente">
							<ChevronLeft className="h-4 w-4" aria-hidden="true" />
						</Link>
					) : null}
					<span className="text-sm text-muted-foreground" aria-current="page">
						Page {page.page} sur {page.pages}
					</span>
					{page.page < page.pages ? (
						<Link href={href(params, page.page + 1)} className={pagerClass} aria-label="Page suivante">
							<ChevronRight className="h-4 w-4" aria-hidden="true" />
						</Link>
					) : null}
				</nav>
			) : null}
		</>
	);
}
