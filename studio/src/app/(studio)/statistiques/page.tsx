import type { Metadata } from "next";
import { Suspense } from "react";
import { guardPage } from "@studio/lib/auth/guard";
import type { StaffSession } from "@studio/lib/auth/session";
import { readStatistics, statisticsPeriod } from "@studio/lib/analytics/service";
import { AccessDenied } from "@studio/ui/access-denied";
import { ErrorState } from "@studio/ui/error-state";
import {
	Breakdown,
	BusyNotice,
	FiguresLoading,
	FreshnessLine,
	MetricCard,
	Notice,
	StatsChart,
	StatsFrame,
	money,
	one,
	statsTabs,
} from "./stats-ui";

export const metadata: Metadata = { title: "Statistiques" };

type Search = Promise<Record<string, string | string[] | undefined>>;
type PeriodInput = { periode: string | null; du: string | null; au: string | null };
const count = (n: number) => n.toLocaleString("fr-FR");

export default async function StatistiquesPage({ searchParams }: { searchParams: Search }) {
	const { session, allowed } = await guardPage(["stats.view"]);
	if (!allowed)
		return (
			<StatsFrame active="vue-d-ensemble" tabs={[]} period={null}>
				<AccessDenied />
			</StatsFrame>
		);
	const params = await searchParams;
	const input = { periode: one(params.periode), du: one(params.du), au: one(params.au) };
	return (
		<StatsFrame active="vue-d-ensemble" tabs={statsTabs()} period={statisticsPeriod(input)}>
			<Suspense fallback={<FiguresLoading />}>
				<OverviewFigures session={session} input={input} />
			</Suspense>
		</StatsFrame>
	);
}

async function OverviewFigures({ session, input }: { session: StaffSession; input: PeriodInput }) {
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
	const o = calculation.overview;
	const m = (amount: number | null) => money(amount, currency);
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
			<Notice testId="stats-terms">
				<strong className="font-medium text-foreground">Ventes</strong> : ce qui a été vendu (commandes
				entièrement réglées, à la date de la commande).{" "}
				<strong className="font-medium text-foreground">Encaissements</strong> : l&apos;argent réellement reçu
				par Wave ou Orange Money, moins l&apos;argent rendu, à la date de chaque mouvement. Les cartes cadeaux
				achetées sont encaissées mais ne sont pas des ventes ; payer avec une carte cadeau n&apos;est pas un
				encaissement.
			</Notice>
			<div className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
				<MetricCard
					testId="stat-ventes-nettes"
					label="Ventes nettes"
					value={m(o.ventesNettes)}
					hint="Articles et livraison, après remises et avant cartes cadeaux, des commandes d'articles passées sur la période et entièrement réglées, moins ce qui a été réellement remboursé. Une commande annulée ne compte que pour les articles partis et non revenus. Une commande avec un écart carte cadeau non régularisé n'est pas entièrement réglée."
				/>
				<MetricCard
					testId="stat-encaissements"
					label="Encaissements nets"
					value={m(o.encaissementsNets)}
					detail={
						o.giftCardPurchases.count > 0
							? `Dont cartes cadeaux achetées sur la période : ${m(o.giftCardPurchases.amount)}`
							: undefined
					}
					hint="Argent reçu sur la période (règlements de commandes, cartes cadeaux achetées, écarts carte cadeau réglés), moins l'argent réellement rendu sur la période. Chaque mouvement compte à sa date."
				/>
				<MetricCard
					testId="stat-commandes"
					label="Commandes"
					value={count(o.commandes)}
					hint="Commandes d'articles passées sur la période, quel que soit leur règlement. Les achats de cartes cadeaux ne sont pas comptés ici."
				/>
				<MetricCard
					testId="stat-panier-moyen"
					label="Panier moyen"
					value={o.panierMoyen === null ? null : m(o.panierMoyen)}
					detail={o.panierMoyen === null ? "Aucune commande réglée sur la période" : undefined}
					hint="Ventes nettes divisées par le nombre de commandes réglées de la période (les commandes entièrement remboursées n'en font pas partie)."
				/>
			</div>
			<div className="mb-6">
				<StatsChart
					testId="stat-chart"
					title={`Ventes nettes et encaissements nets, par ${o.chart.granularity}`}
					series={o.chart.series}
					points={o.chart.points}
					unit={{ kind: "money", currency }}
				/>
			</div>
			<div className="grid gap-4 lg:grid-cols-2">
				<Breakdown
					testId="stat-orders-outcome"
					title={`Commandes de la période, par situation (${count(o.commandes)})`}
					format={count}
					rows={o.byStatus.map((row) => ({ label: row.label, value: row.count }))}
					note={
						o.byStatus.some((row) => row.key === "ecart")
							? "Écart carte cadeau : une partie payée par carte cadeau n'a été retirée d'aucune carte. La commande devient une vente dès que l'écart est réglé par la cliente ou accepté."
							: undefined
					}
					empty="Aucune commande sur cette période."
				/>
			</div>
		</>
	);
}
