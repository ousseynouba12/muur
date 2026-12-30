import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, Boxes, Clock, RotateCcw, ShoppingBag, Wallet } from "lucide-react";
import { guardPage } from "@studio/lib/auth/guard";
import type { Capability } from "@studio/lib/auth/permissions";
import { formatDateTime, formatMoney, plural } from "@studio/lib/format";
import { fulfilmentBadge, paymentBadge } from "@studio/lib/orders/business-status";
import { filterNavigation, NAVIGATION } from "@studio/lib/navigation";
import {
	readMonthlyCollections,
	readOutstanding,
	readRecentOrders,
	readToPrepare,
	type RecentOrder,
} from "@studio/lib/services/orders";
import { readRefundsDue } from "@studio/lib/services/order";
import { MESSAGES, type ServiceResult } from "@studio/lib/services/result";
import { readStockAlerts } from "@studio/lib/services/stock";
import { UnsellableStockNotice } from "@studio/ui/unsellable-stock-notice";
import { AccessDenied } from "@studio/ui/access-denied";
import { CardSection } from "@studio/ui/card";
import { DataTable } from "@studio/ui/data-table";
import { EmptyState } from "@studio/ui/empty-state";
import { NAV_ICONS } from "@studio/ui/icons";
import { PageHeader } from "@studio/ui/page-header";
import { StatusBadge } from "@studio/ui/status-badge";
import { SummaryCard } from "@studio/ui/summary-card";
import { recoverPricingListings } from "@studio/lib/delivery/operations";
import { PricingRecoveryNotice } from "./vitrine/livraison/pricing-recovery-notice";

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
	const [collections, outstanding, refundsDue, toPrepare, recent, stock, recovery] = await Promise.all([
		can("finance.view") ? readMonthlyCollections(session) : null,
		can("finance.view") ? readOutstanding(session) : null,
		can("finance.view") && can("orders.view") ? readRefundsDue(session) : null,
		can("orders.view") ? readToPrepare(session) : null,
		can("orders.view") ? readRecentOrders(session) : null,
		can("inventory.manage") ? readStockAlerts(session) : null,
		// Leftover delivery-pricing listing (interrupted « Fixer les frais »): withdrawn for staff
		// allowed to; requests needing « Vérifier à nouveau » are listed.
		recoverPricingListings(session, "auto:home"),
	]);

	const shortcuts = filterNavigation(NAVIGATION, session.capabilities).filter(
		(item) => item.key !== "overview" && !item.deferred,
	);
	const firstName = session.identity.firstName;
	const cardCount = [collections, outstanding, refundsDue, toPrepare, stock].filter(Boolean).length;

	return (
		<>
			<PageHeader
				title="Vue d'ensemble"
				description={`${firstName ? `Bonjour ${firstName}. ` : ""}L'essentiel de votre boutique.`}
			/>
			<PricingRecoveryNotice recovery={recovery} />

			{cardCount > 0 ? (
				<section aria-labelledby="indicateurs" className="mb-8">
					<h2 id="indicateurs" className="sr-only">
						Indicateurs
					</h2>
					<div
						className={
							cardCount > 4
								? "grid gap-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-5"
								: "grid gap-4 sm:grid-cols-2 xl:grid-cols-4"
						}
					>
						{collections ? (
							collections.status === "ok" ? (
								<SummaryCard
									label={`Encaissements nets · ${collections.data.monthLabel}`}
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
									label="Encaissements nets du mois"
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
									href="/commandes?vue=attente"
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
						{refundsDue ? (
							refundsDue.status === "ok" ? (
								<SummaryCard
									label="À rembourser"
									href="/commandes?vue=a-rembourser"
									icon={RotateCcw}
									value={formatMoney(refundsDue.data.amount, refundsDue.data.currency)}
									hint={
										refundsDue.data.orders === 0
											? "Aucun remboursement à effectuer."
											: `${plural(refundsDue.data.orders, "commande", "commandes")}${refundsDue.data.overpaid ? `, dont ${refundsDue.data.overpaid} avec trop-perçu` : ""}`
									}
								/>
							) : (
								<SummaryCard
									label="À rembourser"
									icon={RotateCcw}
									unavailableLabel="Indisponible"
									hint={unavailableHint(refundsDue)}
								/>
							)
						) : null}
						{toPrepare ? (
							toPrepare.status === "ok" ? (
								<SummaryCard
									label="À préparer"
									href="/commandes?vue=a-preparer"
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
													toPrepare.data.readyForPickup
														? `${toPrepare.data.readyForPickup} prête${toPrepare.data.readyForPickup > 1 ? "s" : ""} au retrait (à part)`
														: null,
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
									hint={`${stock.data.out} en rupture · ${stock.data.low} en stock faible (${stock.data.threshold} disponible${stock.data.threshold > 1 ? "s" : ""} ou moins)${stock.data.blocked > 0 ? ` · ${stock.data.blocked} non vendable${stock.data.blocked > 1 ? "s" : ""} (livraison)` : ""}`}
									href={
										stock.data.out + stock.data.low === 0
											? stock.data.blocked > 0
												? "/catalogue/stocks?vue=non-vendable"
												: "/catalogue/stocks"
											: stock.data.out > 0
												? "/catalogue/stocks?vue=rupture"
												: "/catalogue/stocks?vue=faible"
									}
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

			<div className="grid gap-6 2xl:grid-cols-3">
				{recent ? (
					<CardSection
						title="Commandes récentes"
						className="2xl:col-span-2 2xl:self-start"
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

				<div
					className={
						recent
							? "grid content-start gap-6 lg:grid-cols-2 2xl:grid-cols-1"
							: "grid content-start gap-6 lg:grid-cols-2 2xl:col-span-3"
					}
				>
					{stock && stock.status === "ok" && stock.data.unsellableWarehouses.length > 0 ? (
						<UnsellableStockNotice warehouses={stock.data.unsellableWarehouses} />
					) : null}
					{stock && stock.status === "ok" && stock.data.alerts.length > 0 ? (
						<CardSection
							title="Stocks à surveiller"
							actions={
								<Link
									href={stock.data.out > 0 ? "/catalogue/stocks?vue=rupture" : "/catalogue/stocks?vue=faible"}
									className={linkClass}
								>
									Stocks <ArrowRight className="h-4 w-4" aria-hidden="true" />
								</Link>
							}
						>
							<ul className="-my-2 divide-y divide-border">
								{stock.data.alerts.slice(0, 5).map((alert) => (
									<li key={alert.variantId} className="flex items-start justify-between gap-3 py-2.5 text-sm">
										<Link
											href={`/catalogue/stocks?q=${encodeURIComponent(alert.sku ?? alert.productName)}`}
											className="min-w-0 rounded-sm hover:text-hibiscus focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
										>
											<span className="block truncate font-medium text-foreground">{alert.productName}</span>
											<span className="block truncate text-xs text-muted-foreground">
												{[alert.variantName, alert.sku].filter(Boolean).join(" · ")}
											</span>
										</Link>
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
					Encaissements nets : règlements reçus ce mois-ci, moins les remboursements du mois (heure de Dakar).
					En attente : montant restant dû sur les commandes en cours. À rembourser : sommes encore détenues
					sur des commandes annulées et trop-perçus.
				</p>
			) : null}
		</>
	);
}

/** Long status labels wrap in a narrow column rather than ever being clipped. */
const badgeFit = "whitespace-normal text-left leading-snug";

function RecentOrdersTable({ orders, showAmounts }: { orders: RecentOrder[]; showAmounts: boolean }) {
	return (
		<div className="-mx-5 -mb-5 sm:-mx-6 sm:-mb-6 [&>div]:rounded-none [&>div]:border-0 [&>div]:border-t">
			<DataTable
				caption="Commandes récentes"
				rows={orders}
				rowKey={(order) => order.id}
				rowHref={(order) => `/commandes/${order.number}`}
				empty={<EmptyState className="py-8" title="Aucune commande pour l'instant" />}
				columns={[
					{
						key: "commande",
						header: "Commande",
						cell: (order) => (
							<span className="block min-w-0">
								<span className="font-medium">n° {order.number}</span>
								<span className="block max-w-[9rem] truncate text-xs font-normal text-foreground lg:max-w-[11rem]">
									{order.customerName ?? "—"}
								</span>
								<span className="block text-xs font-normal text-muted-foreground">
									{formatDateTime(order.createdAt)}
								</span>
							</span>
						),
					},
					...(showAmounts
						? [
								{
									key: "montant",
									header: "Montant",
									align: "right" as const,
									className: "whitespace-nowrap",
									cell: (order: RecentOrder) =>
										order.total ? formatMoney(order.total.amount, order.total.currency) : "—",
								},
							]
						: []),
					{
						key: "reglement",
						header: "Règlement",
						cell: (order) => {
							const status = paymentBadge(order);
							return status ? (
								<StatusBadge tone={status.tone} className={badgeFit}>
									{status.label}
								</StatusBadge>
							) : (
								order.chargeStatus
							);
						},
					},
					{
						key: "preparation",
						header: "Préparation",
						cell: (order) => {
							const status = fulfilmentBadge(order);
							return status ? (
								<StatusBadge tone={status.tone} className={badgeFit}>
									{status.label}
								</StatusBadge>
							) : (
								order.status
							);
						},
					},
				]}
			/>
		</div>
	);
}
