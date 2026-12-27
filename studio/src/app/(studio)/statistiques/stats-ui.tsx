import type { ReactNode } from "react";
import Link from "next/link";
import { AlertTriangle, ChevronDown, Clock, RefreshCw } from "lucide-react";
import { Card } from "@studio/ui/card";
import { PageHeader } from "@studio/ui/page-header";
import { formatMoney } from "@studio/lib/format";
import { cn } from "@/lib/utils";
import type { Period } from "@studio/lib/analytics/period";
import { PeriodPicker } from "./period-picker";
import { RefreshButton, RetryButton } from "./refresh-button";

/* ------------------------------------------------------------------ frame */

export type StatsTab = { key: string; label: string; href: string };

export function statsTabs(): StatsTab[] {
	return [
		{ key: "vue-d-ensemble", label: "Vue d'ensemble", href: "/statistiques" },
		{ key: "meilleures-ventes", label: "Meilleures ventes", href: "/statistiques/meilleures-ventes" },
	];
}

const query = (period: Period | null) => {
	if (!period) return "";
	const params = new URLSearchParams({ periode: period.preset });
	if (period.preset === "perso") {
		params.set("du", period.fromDate);
		params.set("au", period.toDate);
	}
	return `?${params.toString()}`;
};

export function StatsFrame({
	active,
	tabs,
	period,
	freshness,
	children,
}: {
	active: string;
	tabs: StatsTab[];
	period: Period | null;
	/** Freshness line (streamed with the figures). */
	freshness?: ReactNode;
	children: ReactNode;
}) {
	const title = tabs.find((tab) => tab.key === active)?.label ?? "Statistiques";
	return (
		<>
			<PageHeader
				title="Statistiques"
				description="Ventes, encaissements et meilleures ventes des 3 derniers mois au plus, en heure de Dakar."
				breadcrumbs={[
					{ label: "Statistiques", href: "/statistiques" },
					...(active === "vue-d-ensemble" ? [] : [{ label: title }]),
				]}
			/>
			<SectionNav tabs={tabs} active={active} title={title} suffix={query(period)} />
			<div className="mb-6 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end sm:justify-between">
				{period ? <PeriodPicker period={period} /> : <div />}
				{freshness ?? null}
			</div>
			{period ? (
				<p className="mb-4 text-sm text-muted-foreground" data-testid="stats-period">
					Période : {period.label}
					{period.clipped ? (
						<span className="block text-warning" data-testid="stats-period-clipped">
							Les statistiques couvrent au plus les 3 derniers mois : la période commence le{" "}
							{period.minDate.split("-").reverse().join("/")}.
						</span>
					) : null}
				</p>
			) : null}
			{children}
		</>
	);
}

/**
 * Section navigation. From the small breakpoint up: tabs that wrap (room for the Phase 9B sections).
 * On phones: a disclosure « Section : … » listing every section as a full-width link, so nothing is
 * clipped and the page never scrolls sideways.
 */
function SectionNav({
	tabs,
	active,
	title,
	suffix,
}: {
	tabs: StatsTab[];
	active: string;
	title: string;
	suffix: string;
}) {
	if (tabs.length === 0) return null;
	return (
		<nav aria-label="Sections des statistiques" className="mb-5">
			<details key={active} className="group relative sm:hidden" data-testid="stats-sections-mobile">
				<summary className="bg-surface flex h-11 cursor-pointer list-none items-center justify-between rounded-md border border-input px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
					<span>
						<span className="text-muted-foreground">Section : </span>
						<span className="font-medium">{title}</span>
					</span>
					<ChevronDown className="h-4 w-4 transition-transform group-open:rotate-180" aria-hidden="true" />
				</summary>
				<ul className="bg-surface mt-1 overflow-hidden rounded-md border border-border">
					{tabs.map((tab) => (
						<li key={tab.key} className="border-b border-border last:border-b-0">
							<Link
								href={`${tab.href}${suffix}`}
								aria-current={tab.key === active ? "page" : undefined}
								className={cn(
									"flex min-h-11 items-center px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
									tab.key === active
										? "bg-secondary font-medium text-foreground"
										: "text-foreground hover:bg-accent",
								)}
							>
								{tab.label}
							</Link>
						</li>
					))}
				</ul>
			</details>
			<ul className="hidden flex-wrap gap-x-1 border-b border-border sm:flex" data-testid="stats-sections">
				{tabs.map((tab) => (
					<li key={tab.key}>
						<Link
							href={`${tab.href}${suffix}`}
							aria-current={tab.key === active ? "page" : undefined}
							className={cn(
								"-mb-px inline-flex h-10 items-center whitespace-nowrap border-b-2 px-3 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
								tab.key === active
									? "border-hibiscus font-medium text-foreground"
									: "border-transparent text-muted-foreground hover:text-foreground",
							)}
						>
							{tab.label}
						</Link>
					</li>
				))}
			</ul>
		</nav>
	);
}

/** Heading of a group of indicators: « Sur la période » or « Aujourd'hui, toutes dates confondues ». */
export function GroupHeading({ title, description }: { title: string; description?: string }) {
	return (
		<div className="mb-3 mt-2">
			<h2 className="text-base font-semibold text-foreground">{title}</h2>
			{description ? <p className="text-sm text-muted-foreground">{description}</p> : null}
		</div>
	);
}

const timeFmt = (instant: number) =>
	new Intl.DateTimeFormat("fr-FR", {
		timeZone: "Africa/Dakar",
		day: "numeric",
		month: "short",
		hour: "2-digit",
		minute: "2-digit",
	}).format(new Date(instant));

export function FreshnessLine({
	at,
	refreshing,
	deferred,
	lastFailure,
}: {
	at: number;
	refreshing: boolean;
	deferred: string | null;
	lastFailure: { at: number } | null;
}) {
	return (
		<div
			className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground"
			data-testid="stats-freshness"
		>
			<span>Calculé le {timeFmt(at)}</span>
			{refreshing ? (
				<span className="inline-flex items-center gap-1 text-hibiscus" data-testid="stats-refreshing">
					<RefreshCw className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none" aria-hidden="true" />
					Mise à jour en cours…
				</span>
			) : null}
			<RefreshButton />
			{deferred ? (
				<span className="flex w-full items-start gap-1.5" role="status" data-testid="stats-deferred">
					<Clock className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
					Chiffres du dernier calcul complet. {deferred}
				</span>
			) : null}
			{lastFailure ? (
				<span
					className="flex w-full items-start gap-1.5 text-warning"
					role="status"
					data-testid="stats-stale-error"
				>
					<AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
					La dernière mise à jour a échoué ({timeFmt(lastFailure.at)}) : les chiffres affichés sont ceux du
					dernier calcul complet.
				</span>
			) : null}
		</div>
	);
}

/** No figures yet for this period and a calculation cannot start now (one at a time, then a pause). */
export function BusyNotice({ message }: { message: string }) {
	return (
		<div
			className="rounded-lg border border-border bg-card p-5 text-sm text-muted-foreground"
			role="status"
			data-testid="stats-busy"
		>
			<p className="flex items-start gap-2 font-medium text-foreground">
				<Clock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
				Statistiques bientôt disponibles
			</p>
			<p className="mt-1">{message}</p>
			<p className="mt-1">Le reste de Studio fonctionne normalement pendant ce temps.</p>
			<div className="mt-3">
				<RetryButton />
			</div>
		</div>
	);
}

/* ------------------------------------------------------------------ cards */

export type MetricKind = "periode" | "estimation";
const KIND_LABEL: Record<MetricKind, string> = {
	periode: "Sur la période",
	estimation: "Estimation",
};

export function MetricCard({
	label,
	value,
	kind = "periode",
	hint,
	detail,
	testId,
}: {
	label: string;
	value: string | null;
	kind?: MetricKind;
	hint: string;
	detail?: string;
	testId?: string;
}) {
	return (
		<Card className="flex flex-col gap-2 p-4 sm:p-5" data-testid={testId}>
			<div className="flex items-start justify-between gap-2">
				<p className="text-sm text-muted-foreground">{label}</p>
				<span
					className={cn(
						"shrink-0 rounded-full border px-2 py-0.5 text-[0.6875rem] leading-4",
						kind === "estimation" ? "border-warning/40 text-warning" : "border-border text-muted-foreground",
					)}
				>
					{KIND_LABEL[kind]}
				</span>
			</div>
			{value !== null ? (
				<p
					className="text-2xl font-semibold tabular-nums text-foreground"
					data-testid={testId ? `${testId}-value` : undefined}
				>
					{value}
				</p>
			) : (
				<p className="text-2xl font-semibold text-muted-foreground">
					<span aria-hidden="true">—</span>
					<span className="sr-only">Non disponible</span>
				</p>
			)}
			<div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
				{detail ? <span data-testid={testId ? `${testId}-detail` : undefined}>{detail}</span> : null}
			</div>
			<details className="mt-auto text-xs text-muted-foreground">
				<summary className="cursor-pointer select-none rounded-sm hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
					Comment c&apos;est calculé
				</summary>
				<p className="mt-1.5 leading-relaxed">{hint}</p>
			</details>
		</Card>
	);
}

/** First value of a search parameter. */
export const one = (value: string | string[] | undefined) =>
	(Array.isArray(value) ? value[0] : value) ?? null;

export const money = (amount: number | null | undefined, currency: string) =>
	amount === null || amount === undefined ? null : formatMoney(amount, currency);

/* ------------------------------------------------------------------ chart */

export { StatsChart, type ChartPoint, type ChartUnit } from "./chart";

/* ------------------------------------------------------------------ breakdowns */

export function Breakdown({
	title,
	rows,
	format,
	note,
	empty = "Rien sur cette période.",
	testId,
}: {
	title: string;
	rows: { label: string; value: number; detail?: string }[];
	format: (value: number) => string;
	note?: string;
	empty?: string;
	testId?: string;
}) {
	const max = Math.max(0, ...rows.map((r) => Math.abs(r.value)));
	return (
		<Card className="p-4 sm:p-5" data-testid={testId}>
			<h2 className="mb-3 text-sm font-semibold text-foreground">{title}</h2>
			{rows.length === 0 ? (
				<p className="text-sm text-muted-foreground">{empty}</p>
			) : (
				<ul className="space-y-3">
					{rows.map((row) => (
						<li key={row.label}>
							<div className="flex items-baseline justify-between gap-3 text-sm">
								<span className="min-w-0 text-foreground">{row.label}</span>
								<span className="shrink-0 font-medium tabular-nums text-foreground">{format(row.value)}</span>
							</div>
							{row.detail ? <p className="text-xs text-muted-foreground">{row.detail}</p> : null}
							<div className="mt-1 h-1.5 rounded-full bg-secondary" aria-hidden="true">
								<div
									className="h-1.5 rounded-full bg-hibiscus/70"
									style={{ width: `${max ? (Math.abs(row.value) / max) * 100 : 0}%` }}
								/>
							</div>
						</li>
					))}
				</ul>
			)}
			{note ? <p className="mt-3 text-xs text-muted-foreground">{note}</p> : null}
		</Card>
	);
}

export function Notice({
	tone = "info",
	children,
	testId,
}: {
	tone?: "info" | "warning";
	children: ReactNode;
	testId?: string;
}) {
	return (
		<div
			className={cn(
				"mb-6 flex items-start gap-2.5 rounded-lg border p-3 text-sm",
				tone === "warning"
					? "border-warning/30 bg-warning/5 text-foreground"
					: "border-border bg-card text-muted-foreground",
			)}
			data-testid={testId}
		>
			{tone === "warning" ? (
				<AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
			) : null}
			<div>{children}</div>
		</div>
	);
}

/** Placeholder while the figures are calculated (the page frame is already usable). */
export function FiguresLoading() {
	return (
		<div role="status" aria-live="polite" className="space-y-4" data-testid="stats-calculating">
			<p className="flex items-center gap-2 text-sm text-muted-foreground">
				<RefreshCw className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />
				Calcul en cours… (quelques secondes, sans ralentir la boutique)
			</p>
			<div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
				{[0, 1, 2, 3].map((index) => (
					<div
						key={index}
						className="h-32 animate-pulse rounded-lg bg-secondary motion-reduce:animate-none"
					/>
				))}
			</div>
			<div className="h-64 animate-pulse rounded-lg bg-secondary motion-reduce:animate-none" />
		</div>
	);
}
