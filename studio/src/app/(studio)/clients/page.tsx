import type { Metadata } from "next";
import Link from "next/link";
import { ChevronLeft, ChevronRight, Info, SearchX, UserPlus, Users } from "lucide-react";
import { cn } from "@/lib/utils";
import { guardPage } from "@studio/lib/auth/guard";
import { paginate } from "@studio/lib/collections/rules";
import {
	customerListHref,
	CUSTOMER_PAGE_SIZES,
	CUSTOMER_VIEWS,
	DEFAULT_CUSTOMER_PAGE_SIZE,
	filterCustomers,
	formatPhone,
	fullName,
	parseCustomerListParams,
	type CustomerView,
} from "@studio/lib/customers/rules";
import { formatDate, formatMoney, plural } from "@studio/lib/format";
import { breadcrumbsFor } from "@studio/lib/navigation";
import { readCustomerDirectory, type CustomerRow } from "@studio/lib/services/customers";
import { AccessDenied } from "@studio/ui/access-denied";
import { studioButtonClassName } from "@studio/ui/button";
import { Card } from "@studio/ui/card";
import { DataTable, type DataColumn } from "@studio/ui/data-table";
import { EmptyState } from "@studio/ui/empty-state";
import { ErrorState } from "@studio/ui/error-state";
import { PageHeader } from "@studio/ui/page-header";
import { SearchFilterBar } from "@studio/ui/search-filter-bar";
import { StatusBadge } from "@studio/ui/status-badge";
import { SummaryCard } from "@studio/ui/summary-card";
import { PageSizeSelect } from "../commandes/page-size";
import { Initials } from "./initials";

export const metadata: Metadata = { title: "Clients" };

const pagerClass =
	"bg-surface inline-flex h-9 items-center gap-1 rounded-md border border-input px-3 text-sm font-medium text-foreground hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

export default async function ClientsPage({
	searchParams,
}: {
	searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
	const { allowed, session } = await guardPage(["customers.view"]);
	const canCreate = allowed && session.can("customers.edit").allowed;
	const newButton = (
		<Link href="/clients/nouveau" className={studioButtonClassName({ size: "sm" })}>
			<UserPlus className="h-4 w-4" aria-hidden="true" />
			Nouveau client
		</Link>
	);
	const header = (
		<PageHeader
			title="Clients"
			description="Coordonnées et historique de commandes de vos clientes et clients."
			breadcrumbs={breadcrumbsFor("/clients")}
			actions={canCreate ? newButton : undefined}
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
	const params = parseCustomerListParams(await searchParams);
	const result = await readCustomerDirectory(session);
	if (result.status !== "ok") {
		return (
			<>
				{header}
				{result.status === "forbidden" ? (
					<AccessDenied />
				) : (
					<ErrorState title="Clients indisponibles" description={result.message} />
				)}
			</>
		);
	}
	const { rows, summary, access, currency } = result.data;
	// Views need the order figures: without order access only « Tous » exists.
	const effective = access.orders ? params : { ...params, vue: undefined };
	const scoped = filterCustomers(rows, { ...effective, vue: undefined });
	const matching = filterCustomers(rows, effective);
	const pageSize = params.par ?? DEFAULT_CUSTOMER_PAGE_SIZE;
	const page = paginate(matching, params.page ?? 1, pageSize);
	const filtered = Boolean(params.q || effective.vue);

	const columns: DataColumn<CustomerRow>[] = [
		{
			key: "client",
			header: "Client",
			cell: (row) => (
				<span className="flex min-w-0 items-center gap-3">
					<Initials person={row} />
					<span className="min-w-0">
						<span className="block font-medium [overflow-wrap:anywhere]">
							{fullName(row) || "Sans nom"}
							{!row.isActive ? <span className="sr-only"> (compte désactivé)</span> : null}
						</span>
						<span className="block text-xs font-normal text-muted-foreground [overflow-wrap:anywhere]">
							{row.email}
						</span>
					</span>
				</span>
			),
		},
		{
			key: "telephone",
			header: "Téléphone",
			cell: (row) =>
				row.phone ? (
					<span className="whitespace-nowrap tabular-nums">{formatPhone(row.phone)}</span>
				) : (
					<span className="text-muted-foreground">—</span>
				),
		},
		...(access.orders
			? [
					{
						key: "commandes",
						header: "Commandes",
						align: "right" as const,
						cell: (row: CustomerRow) => <span className="tabular-nums">{row.stats?.orders ?? 0}</span>,
					},
				]
			: []),
		...(access.money
			? [
					{
						key: "depense",
						header: "Total dépensé",
						align: "right" as const,
						cell: (row: CustomerRow) => (
							<span className="whitespace-nowrap tabular-nums">
								{formatMoney(row.stats?.spent ?? 0, currency)}
							</span>
						),
					},
				]
			: []),
		...(access.orders
			? [
					{
						key: "derniere",
						header: "Dernière commande",
						cell: (row: CustomerRow) =>
							row.stats?.lastOrderAt ? (
								<span className="whitespace-nowrap">{formatDate(row.stats.lastOrderAt)}</span>
							) : (
								<span className="text-muted-foreground">Aucune</span>
							),
					},
				]
			: []),
		{
			key: "statut",
			header: "Compte",
			hideOnMobile: true,
			cell: (row) =>
				row.isActive ? (
					<StatusBadge tone="success">Actif</StatusBadge>
				) : (
					<StatusBadge tone="neutral">Désactivé</StatusBadge>
				),
		},
	];

	const views: { view: CustomerView | undefined; label: string; count: number }[] = [
		{ view: undefined, label: "Tous", count: scoped.length },
		{
			view: "recurrents",
			label: CUSTOMER_VIEWS.recurrents.label,
			count: scoped.filter((row) => row.stats?.recurring).length,
		},
		{
			view: "sans-commande",
			label: CUSTOMER_VIEWS["sans-commande"].label,
			count: scoped.filter((row) => row.stats && row.stats.orders === 0).length,
		},
	];

	return (
		<>
			{header}
			<div className="mb-2 grid grid-cols-1 gap-3 sm:grid-cols-3">
				<SummaryCard
					label="Total clients"
					value={String(summary.total)}
					hint="Comptes clients de la boutique"
				/>
				<SummaryCard
					label="Nouveaux ce mois"
					value={String(summary.newThisMonth)}
					hint="Comptes créés depuis le 1er du mois"
				/>
				{summary.recurring !== null ? (
					<SummaryCard
						label="Clients récurrents"
						value={String(summary.recurring)}
						hint="Au moins 2 commandes, hors annulées"
						href="/clients?vue=recurrents"
					/>
				) : (
					<SummaryCard
						label="Clients récurrents"
						hint="Visible avec l'accès aux commandes"
						unavailableLabel="Non autorisé"
					/>
				)}
			</div>
			<p className="mb-5 text-xs text-muted-foreground">
				Les comptes clients sont communs à toute la boutique Saleor ; commandes
				{access.money ? " et montants" : ""} : boutique du Studio uniquement
				{access.money ? ", montants réellement encaissés moins les remboursements" : ""}.
			</p>

			{summary.guestOrders ? (
				<Card className="mb-5 flex items-start gap-3 p-4 text-sm text-muted-foreground">
					<Info className="mt-0.5 h-4 w-4 shrink-0 text-hibiscus" aria-hidden="true" />
					<p>
						{plural(summary.guestOrders, "commande a été passée", "commandes ont été passées")} sans compte
						client (achat invité). Elles restent dans{" "}
						<Link href="/commandes" className="font-medium text-hibiscus underline">
							Commandes
						</Link>{" "}
						et ne sont rattachées à aucune fiche : le Studio ne rapproche jamais des personnes par leur nom,
						leur e-mail ou leur téléphone.
					</p>
				</Card>
			) : null}

			{access.orders ? (
				<nav aria-label="Clients par catégorie" className="mb-4 flex flex-wrap gap-2">
					{views.map(({ view, label, count }) => {
						const active = params.vue === view;
						return (
							<Link
								key={view ?? "tous"}
								href={customerListHref({ q: params.q, par: params.par }, { vue: view })}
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
			) : null}

			<SearchFilterBar
				searchLabel="Rechercher un client"
				searchPlaceholder="Nom, e-mail ou téléphone…"
				values={{ q: params.q }}
				hidden={{ vue: effective.vue, par: params.par ? String(params.par) : undefined }}
				resetHref={filtered ? "/clients" : undefined}
			/>
			<p className="mb-2 text-sm text-muted-foreground" aria-live="polite">
				{plural(matching.length, "client", "clients")}
				{filtered ? (matching.length > 1 ? " correspondants" : " correspondant") : ""} · les plus récents
				d&apos;abord
			</p>
			<DataTable
				caption="Clients"
				columns={columns}
				rows={page.rows}
				rowKey={(row) => String(row.number)}
				rowHref={(row) => `/clients/${row.number}`}
				empty={
					filtered ? (
						<EmptyState
							icon={SearchX}
							title="Aucun client ne correspond"
							description="Vérifiez l'orthographe, ou cherchez par e-mail ou par téléphone."
						/>
					) : (
						<EmptyState
							icon={Users}
							title="Aucun client pour l'instant"
							description="Les comptes créés sur la boutique, ou depuis le Studio, apparaissent ici."
							action={canCreate ? newButton : undefined}
						/>
					)
				}
			/>
			<div className="mt-4 flex flex-col-reverse items-center justify-between gap-3 sm:flex-row">
				<PageSizeSelect
					value={pageSize}
					sizes={CUSTOMER_PAGE_SIZES}
					label="Clients par page"
					fallbackHref="/clients"
					hrefFor={Object.fromEntries(
						CUSTOMER_PAGE_SIZES.map((size) => [
							size,
							customerListHref(params, { par: size === DEFAULT_CUSTOMER_PAGE_SIZE ? undefined : size }),
						]),
					)}
				/>
				{page.pages > 1 ? (
					<nav aria-label="Pagination" className="flex items-center gap-2">
						{page.page > 1 ? (
							<Link
								href={customerListHref(params, { page: page.page > 2 ? page.page - 1 : undefined })}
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
								href={customerListHref(params, { page: page.page + 1 })}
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
