import type { Metadata } from "next";
import Link from "next/link";
import { ChevronLeft, ChevronRight, SearchX, ShoppingBag } from "lucide-react";
import { cn } from "@/lib/utils";
import { guardPage } from "@studio/lib/auth/guard";
import { formatDateTime, formatMoney } from "@studio/lib/format";
import { fulfilmentBadge, paymentBadge } from "@studio/lib/orders/business-status";
import {
	DEFAULT_PAGE_SIZE,
	formatDateInput,
	fulfilmentFilters,
	listHref,
	METHOD_FILTERS,
	PAGE_SIZES,
	parseListParams,
	paymentFilters,
	QUICK_VIEWS,
	visibleViews,
	type ListParams,
	type QuickView,
} from "@studio/lib/orders/list-query";
import { breadcrumbsFor } from "@studio/lib/navigation";
import { readOrdersCounts, readOrdersList, type OrderRow } from "@studio/lib/services/order";
import { AccessDenied } from "@studio/ui/access-denied";
import { DataTable, type DataColumn } from "@studio/ui/data-table";
import { EmptyState } from "@studio/ui/empty-state";
import { ErrorState } from "@studio/ui/error-state";
import { PageHeader } from "@studio/ui/page-header";
import { SearchFilterBar } from "@studio/ui/search-filter-bar";
import { StatusBadge } from "@studio/ui/status-badge";
import { waitingSince } from "@studio/lib/delivery/quote";
import { PageSizeSelect } from "./page-size";

export const metadata: Metadata = { title: "Commandes" };

const options = (filters: Record<string, { label: string }>) =>
	Object.entries(filters).map(([value, filter]) => ({ value, label: filter.label }));

const pagerClass =
	"bg-surface inline-flex h-9 items-center gap-1 rounded-md border border-input px-3 text-sm font-medium text-foreground hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

/** Filters other than the quick view: what "Réinitialiser" and the count line refer to. */
const hasFilters = (params: ListParams) =>
	Boolean(
		params.q ||
		params.reglement ||
		params.preparation ||
		params.methode ||
		params.du ||
		params.au ||
		params.dateError,
	);

export default async function OrdersPage({
	searchParams,
}: {
	searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
	const { session, allowed } = await guardPage(["orders.view"]);
	const header = (
		<PageHeader
			title="Commandes"
			description="Suivez vos commandes, de la réception du règlement à l'expédition."
			breadcrumbs={breadcrumbsFor("/commandes")}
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

	const params = parseListParams(await searchParams);
	const withMoney = session.can("finance.view").allowed;
	// A date that cannot be read is reported, never silently dropped or sent to Saleor.
	const [result, counts] = await Promise.all([
		params.dateError ? null : readOrdersList(session, params),
		readOrdersCounts(session),
	]);
	const filtered = hasFilters(params) || Boolean(params.vue);
	const pageSize = params.par ?? DEFAULT_PAGE_SIZE;
	const page = params.page ?? 1;

	const columns: DataColumn<OrderRow>[] = [
		{
			key: "commande",
			header: "Commande",
			cell: (order) => (
				<span>
					<span className="font-medium">n° {order.number}</span>
					<span className="block text-xs font-normal text-muted-foreground">
						{formatDateTime(order.createdAt)}
					</span>
					{order.quotePending ? (
						<span className="mt-1 block" data-testid="quote-badge">
							<StatusBadge tone="warning">{`${order.quoteOffered ? "Livraison offerte à confirmer" : "Livraison à chiffrer"} · depuis ${waitingSince(order.createdAt)}`}</StatusBadge>
						</span>
					) : null}
				</span>
			),
		},
		{
			key: "client",
			header: "Client",
			cell: (order) => (
				<span className="block min-w-0">
					<span className="block truncate">{order.customerName ?? "—"}</span>
					{order.email ? (
						<span className="hidden truncate text-xs text-muted-foreground md:block">{order.email}</span>
					) : null}
				</span>
			),
		},
		...(withMoney
			? [
					{
						key: "montant",
						header: "Montant",
						align: "right" as const,
						cell: (order: OrderRow) =>
							order.total ? formatMoney(order.total.amount, order.total.currency) : "—",
					},
				]
			: []),
		{
			key: "reglement",
			header: "Règlement",
			cell: (order) => {
				if (order.quotePending)
					return (
						<StatusBadge tone="neutral">
							{order.quoteOffered ? "Livraison à confirmer" : "Frais à confirmer"}
						</StatusBadge>
					);
				const status = paymentBadge(order);
				return status ? <StatusBadge tone={status.tone}>{status.label}</StatusBadge> : order.chargeStatus;
			},
		},
		{
			key: "preparation",
			header: "Préparation",
			cell: (order) => {
				const status = fulfilmentBadge(order);
				return status ? <StatusBadge tone={status.tone}>{status.label}</StatusBadge> : order.status;
			},
		},
	];

	const views = visibleViews(withMoney);
	const keep = { q: params.q, par: params.par };

	return (
		<>
			{header}

			<section
				aria-label="Commandes par état"
				className={cn("mb-5 grid grid-cols-2 gap-3", views.length > 4 ? "lg:grid-cols-5" : "lg:grid-cols-4")}
			>
				{views.map((view) => {
					const active = params.vue === view;
					const count = counts.status === "ok" ? counts.data[view] : null;
					return (
						<Link
							key={view}
							href={active ? listHref(keep) : listHref(keep, { vue: view })}
							aria-current={active ? "page" : undefined}
							className={cn(
								"bg-surface rounded-lg border p-4 transition-colors hover:border-hibiscus/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
								active ? "border-primary ring-1 ring-primary" : "border-border",
							)}
						>
							<span className="block text-sm text-muted-foreground">{QUICK_VIEWS[view].label}</span>
							<span className="mt-1 block text-2xl font-semibold tabular-nums text-foreground">
								{count ?? <span className="text-base font-normal text-muted-foreground">Indisponible</span>}
							</span>
						</Link>
					);
				})}
			</section>

			<nav aria-label="Vues rapides" className="mb-4 flex gap-2 overflow-x-auto pb-1">
				{([undefined, ...views] as (QuickView | undefined)[]).map((view) => {
					const active = params.vue === view;
					return (
						<Link
							key={view ?? "toutes"}
							href={listHref(keep, { vue: view })}
							aria-current={active ? "page" : undefined}
							className={cn(
								"whitespace-nowrap rounded-full border px-3 py-1.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
								active
									? "border-primary bg-primary text-primary-foreground"
									: "bg-surface border-border text-foreground hover:bg-accent",
							)}
						>
							{view ? QUICK_VIEWS[view].chip : "Toutes"}
						</Link>
					);
				})}
			</nav>

			<SearchFilterBar
				searchLabel="Rechercher une commande"
				searchPlaceholder="N° de commande, client, e-mail…"
				values={{
					q: params.q,
					reglement: params.reglement,
					preparation: params.preparation,
					methode: params.methode,
					du: formatDateInput(params.du),
					au: formatDateInput(params.au),
				}}
				hidden={{ vue: params.vue, par: params.par ? String(params.par) : undefined }}
				filters={[
					{ name: "reglement", label: "Règlement", options: paymentFilters(withMoney) },
					{ name: "preparation", label: "Préparation", options: fulfilmentFilters() },
					...(withMoney ? [{ name: "methode", label: "Moyen", options: options(METHOD_FILTERS) }] : []),
				]}
				dateRange={{
					fromName: "du",
					toName: "au",
					fromLabel: "Du",
					toLabel: "Au",
					error: params.dateError ? "Date invalide : utilisez le format JJ/MM/AAAA." : undefined,
				}}
				resetHref={filtered ? "/commandes" : undefined}
			/>

			{result === null ? null : result.status === "ok" ? (
				<>
					<p className="mb-2 text-sm text-muted-foreground" aria-live="polite">
						{result.data.totalCount === null
							? "Commandes triées par date (les plus récentes)"
							: `${result.data.totalCount} commande${result.data.totalCount > 1 ? "s" : ""}${filtered ? (result.data.totalCount > 1 ? " correspondantes" : " correspondante") : ""} · triées par date (les plus récentes)`}
					</p>
					<DataTable
						caption="Commandes"
						columns={columns}
						rows={result.data.rows}
						rowKey={(order) => order.id}
						rowHref={(order) => `/commandes/${order.number}`}
						empty={
							filtered ? (
								<EmptyState
									icon={SearchX}
									title="Aucune commande ne correspond"
									description="Modifiez la recherche ou les filtres."
								/>
							) : (
								<EmptyState
									icon={ShoppingBag}
									title="Aucune commande pour l'instant"
									description="Les commandes passées sur la boutique apparaîtront ici."
								/>
							)
						}
					/>
					<div className="mt-4 flex flex-col-reverse items-center justify-between gap-3 sm:flex-row">
						<PageSizeSelect
							value={pageSize}
							sizes={PAGE_SIZES}
							hrefFor={Object.fromEntries(
								PAGE_SIZES.map((size) => [
									size,
									listHref(params, { par: size === DEFAULT_PAGE_SIZE ? undefined : size }),
								]),
							)}
						/>
						{result.data.pageInfo.hasPreviousPage || result.data.pageInfo.hasNextPage ? (
							<nav aria-label="Pagination" className="flex items-center gap-2">
								{result.data.pageInfo.hasPreviousPage &&
								(result.data.mode === "computed" || result.data.pageInfo.startCursor) ? (
									<Link
										href={listHref(params, {
											// Computed filters paginate by page number; Saleor's by cursor.
											avant:
												result.data.mode === "cursor"
													? (result.data.pageInfo.startCursor ?? undefined)
													: undefined,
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
								{result.data.pageInfo.hasNextPage &&
								(result.data.mode === "computed" || result.data.pageInfo.endCursor) ? (
									<Link
										href={listHref(params, {
											apres:
												result.data.mode === "cursor"
													? (result.data.pageInfo.endCursor ?? undefined)
													: undefined,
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
				<ErrorState title="Commandes indisponibles" description={result.message} />
			)}
		</>
	);
}
