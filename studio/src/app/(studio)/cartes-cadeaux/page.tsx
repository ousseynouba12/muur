import type { Metadata } from "next";
import Link from "next/link";
import { ChevronLeft, ChevronRight, Gift, Plus, SearchX } from "lucide-react";
import { guardPage } from "@studio/lib/auth/guard";
import { paginate } from "@studio/lib/collections/rules";
import { formatDate, formatMoney } from "@studio/lib/format";
import { GIFT_CARD_STATUSES, maskedCode } from "@studio/lib/giftcards/rules";
import {
	filterGiftCards,
	giftCardParam,
	parseGiftCardListParams,
	readGiftCards,
	type GiftCardRow,
} from "@studio/lib/giftcards/service";
import { maskEmail } from "@studio/lib/audit";
import { breadcrumbsFor } from "@studio/lib/navigation";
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

export const metadata: Metadata = { title: "Cartes cadeaux" };

const PAGE_SIZE = 25;
const pagerClass =
	"bg-surface inline-flex h-9 items-center gap-1 rounded-md border border-input px-3 text-sm font-medium text-foreground hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

export default async function CartesCadeauxPage({
	searchParams,
}: {
	searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
	const { allowed, session } = await guardPage(["giftcards.view"]);
	const canCreate = allowed && grantsCreate(session);
	const header = (
		<PageHeader
			title="Cartes cadeaux"
			description="Cartes achetées sur la boutique ou créées dans le Studio : solde, état et historique."
			breadcrumbs={breadcrumbsFor("/cartes-cadeaux")}
			actions={
				canCreate ? (
					<Link href="/cartes-cadeaux/nouvelle" className={studioButtonClassName({ size: "sm" })}>
						<Plus className="h-4 w-4" aria-hidden="true" />
						Nouvelle carte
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
	const params = parseGiftCardListParams(await searchParams);
	const result = await readGiftCards(session, params);
	if (result.status !== "ok") {
		return (
			<>
				{header}
				{result.status === "forbidden" ? (
					<AccessDenied />
				) : (
					<ErrorState title="Cartes cadeaux indisponibles" description={result.message} />
				)}
			</>
		);
	}
	const { rows, summary, currency, truncated } = result.data;
	const matching = filterGiftCards(rows, params);
	const unconfirmed = rows.filter((row) => row.codeSend === "non-confirme").length;
	const page = paginate(matching, params.page ?? 1, PAGE_SIZE);
	const filtered = Boolean(params.q || params.statut || params.origine || params.envoi);
	const href = (pageNumber: number) => {
		const query = new URLSearchParams();
		if (params.q) query.set("q", params.q);
		if (params.statut) query.set("statut", params.statut);
		if (params.origine) query.set("origine", params.origine);
		if (params.envoi) query.set("envoi", params.envoi);
		if (pageNumber > 1) query.set("page", String(pageNumber));
		const text = query.toString();
		return text ? `/cartes-cadeaux?${text}` : "/cartes-cadeaux";
	};

	const columns: DataColumn<GiftCardRow>[] = [
		{
			key: "carte",
			header: "Carte",
			cell: (row) => (
				<span className="min-w-0">
					<span className="block font-mono font-medium tracking-wider">{maskedCode(row.last4CodeChars)}</span>
					<span className="block text-xs font-normal text-muted-foreground">
						{row.origin === "purchase" ? "Achetée sur la boutique" : "Créée dans le Studio"} ·{" "}
						{formatDate(row.created)}
					</span>
					{row.codeSend === "non-confirme" ? (
						<span className="mt-1 block" data-testid="gift-card-row-send-unconfirmed">
							<StatusBadge tone="warning">Envoi non confirmé</StatusBadge>
						</span>
					) : null}
				</span>
			),
		},
		{
			key: "destinataire",
			header: "Destinataire",
			hideOnMobile: true,
			cell: (row) => {
				const email = row.recipient || row.createdByEmail;
				return email ? (
					<span className="[overflow-wrap:anywhere]">{maskEmail(email)}</span>
				) : (
					<span className="text-muted-foreground">—</span>
				);
			},
		},
		{
			key: "valeur",
			header: "Valeur initiale",
			align: "right",
			cell: (row) => (
				<span className="whitespace-nowrap tabular-nums">
					{formatMoney(row.initialBalance.amount, currency)}
				</span>
			),
		},
		{
			key: "solde",
			header: "Solde",
			align: "right",
			cell: (row) => (
				<span className="whitespace-nowrap font-medium tabular-nums">
					{formatMoney(row.currentBalance.amount, currency)}
				</span>
			),
		},
		{
			key: "etat",
			header: "État",
			cell: (row) => (
				<StatusBadge tone={GIFT_CARD_STATUSES[row.status].tone}>
					{GIFT_CARD_STATUSES[row.status].label}
				</StatusBadge>
			),
		},
	];

	return (
		<>
			{header}
			<div className="mb-2 grid grid-cols-1 gap-3 sm:grid-cols-3">
				<SummaryCard
					label="Cartes utilisables"
					value={String(summary.active)}
					hint="Actives, avec un solde"
					href="/cartes-cadeaux?statut=active"
				/>
				<SummaryCard
					label="Solde restant à utiliser"
					value={formatMoney(summary.outstanding, currency)}
					hint="Total des soldes des cartes actives"
				/>
				<SummaryCard
					label="Cartes désactivées"
					value={String(summary.deactivated)}
					hint="Ne peuvent plus être utilisées"
					href="/cartes-cadeaux?statut=desactivee"
				/>
			</div>
			<p className="mb-5 text-xs text-muted-foreground">
				Le solde d&apos;une carte n&apos;est pas un encaissement : l&apos;argent est reçu une fois, à
				l&apos;achat de la carte ; une commande réglée par carte cadeau n&apos;ajoute aucun encaissement.
			</p>

			{unconfirmed > 0 && !params.envoi ? (
				<p
					className="mb-4 rounded-md border border-warning/40 bg-warning/10 p-3 text-sm text-foreground"
					data-testid="gift-cards-send-unconfirmed"
				>
					{unconfirmed === 1
						? "1 carte a un envoi du code non confirmé."
						: `${unconfirmed} cartes ont un envoi du code non confirmé.`}{" "}
					<Link
						href="/cartes-cadeaux?envoi=non-confirme"
						className="font-medium text-hibiscus underline underline-offset-2"
					>
						Voir les envois non confirmés
					</Link>
				</p>
			) : null}
			<SearchFilterBar
				searchLabel="Rechercher une carte"
				searchPlaceholder="4 derniers caractères, e-mail…"
				values={{ q: params.q, statut: params.statut, origine: params.origine, envoi: params.envoi }}
				filters={[
					{
						name: "statut",
						label: "État",
						options: [
							...Object.entries(GIFT_CARD_STATUSES).map(([value, status]) => ({
								value,
								label: status.label,
							})),
						],
					},
					{
						name: "origine",
						label: "Origine",
						options: [
							{ value: "purchase", label: "Achetées sur la boutique" },
							{ value: "studio", label: "Créées dans le Studio" },
						],
					},
					{
						name: "envoi",
						label: "Envoi du code",
						options: [{ value: "non-confirme", label: "Envois non confirmés" }],
					},
				]}
				resetHref="/cartes-cadeaux"
			/>

			{truncated ? (
				<Card className="mb-4 p-4 text-sm text-muted-foreground">
					Seules les 500 cartes les plus récentes sont examinées : utilisez la recherche pour en retrouver une
					plus ancienne.
				</Card>
			) : null}

			<DataTable
				caption="Cartes cadeaux"
				columns={columns}
				rows={page.rows}
				rowKey={(row) => row.id}
				rowHref={(row) => `/cartes-cadeaux/${giftCardParam(row.id)}`}
				empty={
					filtered ? (
						<EmptyState
							icon={SearchX}
							title="Aucune carte ne correspond"
							description="Une carte créée à l'instant peut mettre quelques minutes à apparaître dans la recherche."
						/>
					) : (
						<EmptyState
							icon={Gift}
							title="Aucune carte cadeau pour l'instant"
							description="Les cartes achetées sur la boutique apparaissent ici dès que leur paiement est confirmé."
						/>
					)
				}
			/>

			{page.pages > 1 ? (
				<nav aria-label="Pages" className="mt-4 flex items-center justify-between gap-3 text-sm">
					{page.page > 1 ? (
						<Link href={href(page.page - 1)} className={pagerClass}>
							<ChevronLeft className="h-4 w-4" aria-hidden="true" /> Précédente
						</Link>
					) : (
						<span />
					)}
					<span className="text-muted-foreground">
						Page {page.page} sur {page.pages}
					</span>
					{page.page < page.pages ? (
						<Link href={href(page.page + 1)} className={pagerClass}>
							Suivante <ChevronRight className="h-4 w-4" aria-hidden="true" />
						</Link>
					) : (
						<span />
					)}
				</nav>
			) : null}
		</>
	);
}

/** « Nouvelle carte » is shown to the owner (a recent sign-in is asked when submitting). */
function grantsCreate(session: {
	can: (capability: "giftcards.create") => { allowed: boolean; reason?: string };
}) {
	const decision = session.can("giftcards.create");
	return decision.allowed || decision.reason === "reauthentication_required";
}
