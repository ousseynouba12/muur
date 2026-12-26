import type { Metadata } from "next";
import Link from "next/link";
import { AlertTriangle, Plus, SearchX, Tag } from "lucide-react";
import { guardPage } from "@studio/lib/auth/guard";
import { formatMoney } from "@studio/lib/format";
import { breadcrumbsFor } from "@studio/lib/navigation";
import {
	KIND_LABELS,
	STACKING_RULES,
	STATUS_LABELS,
	formatDiscount,
	type PromotionKind,
	type PromotionStatus,
} from "@studio/lib/promotions/rules";
import { conditionOf, periodOf } from "@studio/lib/promotions/display";
import { overlapsOf, readPromotions, type PromotionView } from "@studio/lib/promotions/service";
import { AccessDenied } from "@studio/ui/access-denied";
import { studioButtonClassName } from "@studio/ui/button";
import { DataTable, type DataColumn } from "@studio/ui/data-table";
import { EmptyState } from "@studio/ui/empty-state";
import { ErrorState } from "@studio/ui/error-state";
import { PageHeader } from "@studio/ui/page-header";
import { SearchFilterBar } from "@studio/ui/search-filter-bar";
import { StatusBadge } from "@studio/ui/status-badge";
import { SummaryCard } from "@studio/ui/summary-card";

export const metadata: Metadata = { title: "Promotions" };

const pick = <T extends string>(value: unknown, allowed: Record<T, unknown>): T | undefined =>
	typeof value === "string" && Object.hasOwn(allowed, value) ? (value as T) : undefined;

export default async function PromotionsPage({
	searchParams,
}: {
	searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
	const { allowed, session } = await guardPage(["promotions.manage"]);
	const header = (
		<PageHeader
			title="Promotions"
			description="Promotions sur des articles, codes promo et offres sur le panier de la boutique."
			breadcrumbs={breadcrumbsFor("/promotions")}
			actions={
				allowed ? (
					<Link href="/promotions/nouvelle" className={studioButtonClassName({ size: "sm" })}>
						<Plus className="h-4 w-4" aria-hidden="true" />
						Nouvelle promotion
					</Link>
				) : undefined
			}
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
	const raw = await searchParams;
	const q = typeof raw.q === "string" ? raw.q.trim().slice(0, 80) : "";
	const type = pick<PromotionKind>(raw.type, KIND_LABELS);
	const statut = pick<PromotionStatus>(raw.statut, STATUS_LABELS);
	const result = await readPromotions(session);
	if (result.status !== "ok") {
		return (
			<>
				{header}
				{result.status === "forbidden" ? (
					<AccessDenied />
				) : (
					<ErrorState title="Promotions indisponibles" description={result.message} />
				)}
			</>
		);
	}
	const { items, currency } = result.data;
	const money = (amount: number) => formatMoney(amount, currency);
	const count = (status: PromotionStatus) => items.filter((item) => item.status === status).length;
	const needle = q.toLowerCase();
	const rows = items
		.filter((item) => !type || item.kind === type)
		.filter((item) => !statut || item.status === statut)
		.filter(
			(item) =>
				!needle ||
				item.name.toLowerCase().includes(needle) ||
				item.codes.some((code) => code.code.toLowerCase().includes(needle)),
		)
		.sort((a, b) => {
			const rank: Record<PromotionStatus, number> = {
				"en-cours": 0,
				programmee: 1,
				brouillon: 2,
				terminee: 3,
			};
			return rank[a.status] - rank[b.status] || (b.startDate ?? "").localeCompare(a.startDate ?? "");
		});
	const filtered = Boolean(q || type || statut);

	const columns: DataColumn<PromotionView>[] = [
		{
			key: "nom",
			header: "Promotion",
			cell: (item) => {
				const overlaps = overlapsOf(item, items);
				return (
					<span className="block min-w-[10rem]">
						<span className="block font-medium [overflow-wrap:break-word]">{item.name}</span>
						<span className="block text-xs font-normal text-muted-foreground">{KIND_LABELS[item.kind]}</span>
						{overlaps.length ? (
							<span className="mt-0.5 flex items-center gap-1 text-xs font-normal text-warning">
								<AlertTriangle className="h-3 w-3" aria-hidden="true" />
								Chevauche {overlaps.length} autre{overlaps.length > 1 ? "s" : ""}
							</span>
						) : null}
					</span>
				);
			},
		},
		{
			key: "reduction",
			header: "Réduction",
			cell: (item) => (
				<span className="whitespace-nowrap font-medium tabular-nums">
					{formatDiscount(item.valueType, item.value, money, item.scope ?? undefined)}
				</span>
			),
		},
		{
			key: "condition",
			header: "Articles ou condition",
			hideOnMobile: true,
			cell: (item) => (
				<span className="block min-w-[9rem] [overflow-wrap:break-word]">{conditionOf(item, money)}</span>
			),
		},
		{
			key: "periode",
			header: "Période",
			hideOnMobile: true,
			cell: (item) => <span className="whitespace-nowrap text-sm">{periodOf(item)}</span>,
		},
		{
			key: "utilisations",
			header: "Utilisations",
			align: "right",
			hideOnMobile: true,
			cell: (item) =>
				item.used === null ? (
					<span className="text-muted-foreground">—</span>
				) : (
					<span className="tabular-nums">
						{item.used}
						{item.usageLimit ? ` / ${item.usageLimit}` : ""}
					</span>
				),
		},
		{
			key: "statut",
			header: "Statut",
			cell: (item) => (
				<StatusBadge tone={STATUS_LABELS[item.status].tone}>{STATUS_LABELS[item.status].label}</StatusBadge>
			),
		},
	];

	return (
		<>
			{header}
			<div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
				<SummaryCard label="En cours" value={String(count("en-cours"))} href="/promotions?statut=en-cours" />
				<SummaryCard
					label="Programmées"
					value={String(count("programmee"))}
					href="/promotions?statut=programmee"
				/>
				<SummaryCard
					label="Brouillons"
					value={String(count("brouillon"))}
					href="/promotions?statut=brouillon"
				/>
				<SummaryCard label="Terminées" value={String(count("terminee"))} href="/promotions?statut=terminee" />
			</div>
			<details
				className="bg-surface mb-5 rounded-lg border border-border p-4 text-sm"
				data-testid="stacking-rules"
			>
				<summary className="cursor-pointer font-medium text-foreground">
					Comment les réductions se cumulent
				</summary>
				<ul className="mt-3 list-disc space-y-1.5 pl-5 text-muted-foreground">
					{STACKING_RULES.map((rule) => (
						<li key={rule}>{rule}</li>
					))}
				</ul>
			</details>

			<SearchFilterBar
				searchLabel="Rechercher une promotion"
				searchPlaceholder="Nom ou code…"
				values={{ q, type, statut }}
				filters={[
					{
						name: "type",
						label: "Type",
						options: (Object.keys(KIND_LABELS) as PromotionKind[]).map((value) => ({
							value,
							label: KIND_LABELS[value],
						})),
					},
					{
						name: "statut",
						label: "Statut",
						options: (Object.keys(STATUS_LABELS) as PromotionStatus[]).map((value) => ({
							value,
							label: STATUS_LABELS[value].label,
						})),
					},
				]}
				resetHref={filtered ? "/promotions" : undefined}
			/>
			<p className="mb-2 text-sm text-muted-foreground" aria-live="polite">
				{rows.length} promotion{rows.length > 1 ? "s" : ""}
				{filtered ? (rows.length > 1 ? " correspondantes" : " correspondante") : ""}
			</p>
			<DataTable
				caption="Promotions"
				columns={columns}
				rows={rows}
				rowKey={(item) => item.id}
				rowHref={(item) => `/promotions/${item.kind}/${encodeURIComponent(item.id)}`}
				empty={
					filtered ? (
						<EmptyState
							icon={SearchX}
							title="Aucune promotion ne correspond"
							description="Modifiez la recherche ou les filtres."
						/>
					) : (
						<EmptyState
							icon={Tag}
							title="Aucune promotion pour l'instant"
							description="Créez une promotion sur des articles, un code promo ou une offre sur le panier."
						/>
					)
				}
			/>
		</>
	);
}
