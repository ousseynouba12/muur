import type { Metadata } from "next";
import { Suspense } from "react";
import { ImageOff } from "lucide-react";
import { guardPage } from "@studio/lib/auth/guard";
import type { StaffSession } from "@studio/lib/auth/session";
import { readStatistics, statisticsPeriod, type BestSellerRow } from "@studio/lib/analytics/service";
import { AccessDenied } from "@studio/ui/access-denied";
import { DataTable } from "@studio/ui/data-table";
import { EmptyState } from "@studio/ui/empty-state";
import { ErrorState } from "@studio/ui/error-state";
import {
	BusyNotice,
	FiguresLoading,
	FreshnessLine,
	Notice,
	StatsFrame,
	money,
	one,
	statsTabs,
} from "../stats-ui";

export const metadata: Metadata = { title: "Meilleures ventes — Statistiques" };

type Search = Promise<Record<string, string | string[] | undefined>>;
type PeriodInput = { periode: string | null; du: string | null; au: string | null };
const count = (n: number) => n.toLocaleString("fr-FR");

export default async function MeilleuresVentesPage({ searchParams }: { searchParams: Search }) {
	const { session, allowed } = await guardPage(["stats.view"]);
	if (!allowed)
		return (
			<StatsFrame active="meilleures-ventes" tabs={[]} period={null}>
				<AccessDenied />
			</StatsFrame>
		);
	const params = await searchParams;
	const input = { periode: one(params.periode), du: one(params.du), au: one(params.au) };
	return (
		<StatsFrame active="meilleures-ventes" tabs={statsTabs()} period={statisticsPeriod(input)}>
			<Suspense fallback={<FiguresLoading />}>
				<BestSellersFigures session={session} input={input} />
			</Suspense>
		</StatsFrame>
	);
}

async function BestSellersFigures({ session, input }: { session: StaffSession; input: PeriodInput }) {
	const result = await readStatistics(session, input);
	if (result.status === "disabled")
		return (
			<Notice tone="warning" testId="stats-disabled">
				Les statistiques sont désactivées pour le moment.
			</Notice>
		);
	if (result.status === "forbidden") return <AccessDenied />;
	if (result.status === "busy") return <BusyNotice message={result.message} />;
	if (result.status === "unavailable")
		return <ErrorState title="Statistiques indisponibles" description={result.message} />;
	const { calculation, currency, refreshing, deferred, lastFailure } = result.data;
	const best = calculation.bestSellers;
	const m = (amount: number) => money(amount, currency) ?? "—";
	const rows = best.top.map((row, index) => ({ ...row, rank: index + 1 }));
	return (
		<>
			<div className="mb-4">
				<FreshnessLine
					at={calculation.at}
					refreshing={refreshing}
					deferred={deferred}
					lastFailure={lastFailure}
				/>
			</div>
			<Notice testId="stats-best-terms">
				Les 10 articles les plus vendus en quantité sur les commandes réglées de la période. Ventes nettes :
				montant des articles après remises, moins les remboursements. Les cartes cadeaux et les frais de
				livraison ne sont pas des articles.
			</Notice>
			<DataTable
				caption="Meilleures ventes de la période"
				rows={rows}
				rowKey={(row) => row.productId ?? `nom:${row.name}`}
				columns={[
					{
						key: "product",
						header: "Article",
						cell: (row: (typeof rows)[number]) => <ProductCell row={row} rank={row.rank} />,
					},
					{
						key: "quantity",
						header: "Quantité vendue",
						align: "right",
						cell: (row: (typeof rows)[number]) => (
							<span className="tabular-nums" data-testid="best-quantity">
								{count(row.quantity)}
							</span>
						),
					},
					{
						key: "net",
						header: "Ventes nettes",
						align: "right",
						cell: (row: (typeof rows)[number]) => (
							<span className="tabular-nums" data-testid="best-net">
								{m(row.net)}
								{row.estimated ? (
									<span
										className="ml-1 text-xs text-warning"
										title="Remboursement réparti entre les articles"
									>
										(estimation)
									</span>
								) : null}
							</span>
						),
					},
				]}
				empty={
					<EmptyState title="Aucune vente sur cette période" description="Choisissez une autre période." />
				}
			/>
			{rows.length > 0 ? (
				<p className="mt-3 text-xs text-muted-foreground" data-testid="stats-best-note">
					{count(best.products)} article{best.products > 1 ? "s" : ""} vendu{best.products > 1 ? "s" : ""} sur
					la période, pour {m(best.productsNet)} ; frais de livraison des mêmes commandes :{" "}
					{m(best.deliveryNet)} (ensemble : les ventes nettes de la période).
					{best.estimated
						? " « Estimation » : un remboursement portant sur une commande de plusieurs articles est réparti entre eux au prorata de leur montant, car l'article remboursé n'est pas enregistré. Les quantités ne sont pas diminuées par un remboursement."
						: ""}
				</p>
			) : null}
		</>
	);
}

function ProductCell({ row, rank }: { row: BestSellerRow; rank: number }) {
	return (
		<span className="flex items-center gap-3">
			<span
				className="w-5 shrink-0 text-right text-sm tabular-nums text-muted-foreground"
				aria-label={`Rang ${rank}`}
			>
				{rank}
			</span>
			{row.thumbnail ? (
				// Saleor serves a 128 px thumbnail already: no further optimisation needed.
				// eslint-disable-next-line @next/next/no-img-element
				<img
					src={row.thumbnail}
					alt=""
					className="h-10 w-10 shrink-0 rounded-md border border-border object-cover"
					loading="lazy"
				/>
			) : (
				<span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md border border-border bg-secondary text-muted-foreground">
					<ImageOff className="h-4 w-4" aria-hidden="true" />
				</span>
			)}
			<span className="min-w-0">
				<span className="block font-medium text-foreground" data-testid="best-name">
					{row.name}
				</span>
				{row.productId ? null : <span className="block text-xs text-muted-foreground">Produit supprimé</span>}
			</span>
		</span>
	);
}
