import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, Boxes, Clock, ShoppingBag, Wallet } from "lucide-react";
import { guardPage } from "@studio/lib/auth/guard";
import type { Capability } from "@studio/lib/auth/permissions";
import { formatDateTime, formatMoney, plural } from "@studio/lib/format";
import { FULFILMENT_STATUS, paymentStatusFor } from "@studio/lib/metrics/orders";
import { filterNavigation, NAVIGATION } from "@studio/lib/navigation";
import {
	readMonthlyCollections,
	readOutstanding,
	readRecentOrders,
	readToPrepare,
	type RecentOrder,
} from "@studio/lib/services/orders";
import { MESSAGES, type ServiceResult } from "@studio/lib/services/result";
import { readStockAlerts } from "@studio/lib/services/stock";
import { AccessDenied } from "@studio/ui/access-denied";
import { CardSection } from "@studio/ui/card";
import { DataTable } from "@studio/ui/data-table";
import { EmptyState } from "@studio/ui/empty-state";
import { NAV_ICONS } from "@studio/ui/icons";
import { PageHeader } from "@studio/ui/page-header";
import { StatusBadge } from "@studio/ui/status-badge";
import { SummaryCard } from "@studio/ui/summary-card";

export const metadata: Metadata = { title: "Vue d'ensemble" };

const linkClass =
	"inline-flex items-center gap-1 rounded-sm text-sm font-medium text-hibiscus hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

/** Reason shown instead of a value when a metric cannot be computed (never a silent zero). */
function unavailableHint(result: ServiceResult<unknown>): string {
	if (result.status === "unavailable") return result.message;
	return MESSAGES.forbidden;
}

export default async function OverviewPage() {
	const { session, allowed } = await guardPage(["overview.view"]);
	if (!allowed) return <AccessDenied />;
	const can = (capability: Capability) => session.can(capability).allowed;

	// Each read is independent and only runs when the staff member may see it.
	const [collections, outstanding, toPrepare, recent, stock] = await Promise.all([
		can("finance.view") ? readMonthlyCollections(session) : null,
		can("finance.view") ? readOutstanding(session) : null,
		can("orders.view") ? readToPrepare(session) : null,
		can("orders.view") ? readRecentOrders(session) : null,
		can("inventory.manage") ? readStockAlerts(session) : null,
	]);

	const shortcuts = filterNavigation(NAVIGATION, session.capabilities).filter(
		(item) => item.key !== "overview" && !item.deferred,
	);
	const firstName = session.identity.firstName;
	const hasCards = Boolean(collections || outstanding || toPrepare || stock);

	return (
		<>
			<PageHeader
				title="Vue d'ensemble"
				description={`${firstName ? `Bonjour ${firstName}. ` : ""}L'essentiel de votre boutique, en direct de Saleor.`}
			/>

			{hasCards ? (
				<section aria-labelledby="indicateurs" className="mb-8">
					<h2 id="indicateurs" className="sr-only">
						Indicateurs
					</h2>
					<div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
						{collections ? (
							collections.status === "ok" ? (
								<SummaryCard
									label={`Encaissé en ${collections.data.monthLabel}`}
									icon={Wallet}
									value={formatMoney(collections.data.net, collections.data.currency)}
									hint={
										collections.data.movements === 0
											? "Aucun paiement enregistré ce mois-ci."
											: `Reçu ${formatMoney(collections.data.received, collections.data.currency)} · remboursé ${formatMoney(collections.data.refunded, collections.data.currency)} · ${plural(collections.data.movements, "mouvement", "mouvements")}${collections.data.otherCurrencyMovements ? ` · ${collections.data.otherCurrencyMovements} dans une autre devise, non comptés` : ""}`
									}
								/>
							) : (
								<SummaryCard
									label="Encaissé ce mois-ci"
									icon={Wallet}
									unavailableLabel="Indisponible"
									hint={unavailableHint(collections)}
								/>
							)
						) : null}
						{outstanding ? (
							outstanding.status === "ok" ? (
								<SummaryCard
									label="En attente de règlement"
									icon={Clock}
									value={formatMoney(outstanding.data.amount, outstanding.data.currency)}
									hint={
										outstanding.data.orders === 0
											? "Aucune commande en attente de règlement."
											: `${plural(outstanding.data.orders, "commande", "commandes")}${outstanding.data.partiallyPaid ? `, dont ${outstanding.data.partiallyPaid} partiellement réglée${outstanding.data.partiallyPaid > 1 ? "s" : ""}` : ""}`
									}
								/>
							) : (
								<SummaryCard
									label="En attente de règlement"
									icon={Clock}
									unavailableLabel="Indisponible"
									hint={unavailableHint(outstanding)}
								/>
							)
						) : null}
						{toPrepare ? (
							toPrepare.status === "ok" ? (
								<SummaryCard
									label="À préparer"
									icon={ShoppingBag}
									value={plural(toPrepare.data.total, "commande", "commandes")}
									hint={
										toPrepare.data.total === 0
											? "Aucune commande réglée en attente d'expédition."
											: [
													toPrepare.data.partiallyFulfilled
														? `${toPrepare.data.partiallyFulfilled} partiellement expédiée${toPrepare.data.partiallyFulfilled > 1 ? "s" : ""}`
														: null,
													toPrepare.data.unconfirmed ? `${toPrepare.data.unconfirmed} à confirmer` : null,
												]
													.filter(Boolean)
													.join(" · ") || "Commandes réglées, pas encore expédiées."
									}
								/>
							) : (
								<SummaryCard
									label="À préparer"
									icon={ShoppingBag}
									unavailableLabel="Indisponible"
									hint={unavailableHint(toPrepare)}
								/>
							)
						) : null}
						{stock ? (
							stock.status === "ok" ? (
								<SummaryCard
									label="Alertes de stock"
									icon={Boxes}
									value={
										stock.data.out + stock.data.low === 0
											? "Aucune alerte"
											: plural(stock.data.out + stock.data.low, "déclinaison", "déclinaisons")
									}
									hint={`${stock.data.out} en rupture · ${stock.data.low} en stock bas (${stock.data.threshold} disponibles ou moins)${stock.data.unknown ? ` · ${stock.data.unknown} sans disponibilité connue` : ""}`}
								/>
							) : (
								<SummaryCard
									label="Alertes de stock"
									icon={Boxes}
									unavailableLabel="Indisponible"
									hint={unavailableHint(stock)}
								/>
							)
						) : null}
					</div>
				</section>
			) : null}

			<div className="grid gap-6 xl:grid-cols-3">
				{recent ? (
					<CardSection
						title="Commandes récentes"
						className="xl:col-span-2"
						actions={
							<Link href="/commandes" className={linkClass}>
								Voir les commandes <ArrowRight className="h-4 w-4" aria-hidden="true" />
							</Link>
						}
					>
						{recent.status === "ok" ? (
							<RecentOrdersTable orders={recent.data} showAmounts={can("finance.view")} />
						) : (
							<EmptyState
								className="py-8"
								title="Commandes indisponibles"
								description={unavailableHint(recent)}
							/>
						)}
					</CardSection>
				) : null}

				<div className={recent ? "space-y-6" : "space-y-6 xl:col-span-3"}>
					{stock && stock.status === "ok" && stock.data.alerts.length > 0 ? (
						<CardSection
							title="Stocks à surveiller"
							actions={
								<Link href="/catalogue/stocks" className={linkClass}>
									Stocks <ArrowRight className="h-4 w-4" aria-hidden="true" />
								</Link>
							}
						>
							<ul className="-my-2 divide-y divide-border">
								{stock.data.alerts.slice(0, 5).map((alert) => (
									<li key={alert.variantId} className="flex items-start justify-between gap-3 py-2.5 text-sm">
										<span className="min-w-0">
											<span className="block truncate font-medium text-foreground">{alert.productName}</span>
											<span className="block truncate text-xs text-muted-foreground">
												{[alert.variantName, alert.sku].filter(Boolean).join(" · ")}
											</span>
										</span>
										<StatusBadge tone={alert.level === "out" ? "danger" : "warning"}>
											{alert.level === "out"
												? "Rupture"
												: `${alert.available} disponible${alert.available > 1 ? "s" : ""}`}
										</StatusBadge>
									</li>
								))}
							</ul>
							{stock.data.alerts.length > 5 ? (
								<p className="mt-3 text-xs text-muted-foreground">
									Et {stock.data.alerts.length - 5} autre{stock.data.alerts.length - 5 > 1 ? "s" : ""}{" "}
									déclinaison
									{stock.data.alerts.length - 5 > 1 ? "s" : ""}.
								</p>
							) : null}
						</CardSection>
					) : null}

					<CardSection title="Accès rapide">
						{shortcuts.length > 0 ? (
							<ul className="-mx-2 space-y-0.5">
								{shortcuts.map((item) => {
									const Icon = NAV_ICONS[item.icon];
									return (
										<li key={item.key}>
											<Link
												href={item.href}
												className="flex items-center gap-3 rounded-md px-2 py-2.5 text-sm text-foreground hover:bg-accent/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
											>
												<Icon
													className="h-4 w-4 text-muted-foreground"
													strokeWidth={1.75}
													aria-hidden="true"
												/>
												<span className="flex-1">{item.label}</span>
												<ArrowRight className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
											</Link>
										</li>
									);
								})}
							</ul>
						) : (
							<p className="text-sm text-muted-foreground">
								Aucun module n&apos;est encore ouvert à votre compte.
							</p>
						)}
					</CardSection>
				</div>
			</div>

			{collections ? (
				<p className="mt-6 text-xs text-muted-foreground">
					Encaissé : paiements enregistrés dans Saleor ce mois-ci, moins les remboursements du mois (date du
					paiement, heure de Dakar). En attente : montant restant dû sur les commandes non annulées.
				</p>
			) : null}
		</>
	);
}

/*
 * Phase 4: each row must link to its order detail page (`/commandes/[id]`) once that page
 * exists. Rows are intentionally not links yet, to avoid broken navigation.
 */
function RecentOrdersTable({ orders, showAmounts }: { orders: RecentOrder[]; showAmounts: boolean }) {
	return (
		<div className="-mx-5 -mb-5 sm:-mx-6 sm:-mb-6 [&>div]:rounded-none [&>div]:border-0 [&>div]:border-t">
			<DataTable
				caption="Commandes récentes"
				rows={orders}
				rowKey={(order) => order.id}
				empty={<EmptyState className="py-8" title="Aucune commande pour l'instant" />}
				columns={[
					{
						key: "commande",
						header: "Commande",
						cell: (order) => (
							<span>
								<span className="font-medium">n° {order.number}</span>
								<span className="block text-xs text-muted-foreground">{formatDateTime(order.createdAt)}</span>
							</span>
						),
					},
					{ key: "client", header: "Client", cell: (order) => order.customerName ?? "—" },
					...(showAmounts
						? [
								{
									key: "montant",
									header: "Montant",
									align: "right" as const,
									cell: (order: RecentOrder) =>
										order.total ? formatMoney(order.total.amount, order.total.currency) : "—",
								},
							]
						: []),
					{
						key: "reglement",
						header: "Règlement",
						cell: (order) => {
							const status = paymentStatusFor(order.chargeStatus, order.status);
							return status ? (
								<StatusBadge tone={status.tone}>{status.label}</StatusBadge>
							) : (
								order.chargeStatus
							);
						},
					},
					{
						key: "preparation",
						header: "Préparation",
						cell: (order) => {
							const status = FULFILMENT_STATUS[order.status];
							return status ? <StatusBadge tone={status.tone}>{status.label}</StatusBadge> : order.status;
						},
					},
				]}
			/>
		</div>
	);
}
