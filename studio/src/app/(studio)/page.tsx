import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, Boxes, Clock, ShoppingBag, Wallet } from "lucide-react";
import { guardPage } from "@studio/lib/auth/guard";
import { filterNavigation, NAVIGATION } from "@studio/lib/navigation";
import { AccessDenied } from "@studio/ui/access-denied";
import { Card, CardSection } from "@studio/ui/card";
import { EmptyState } from "@studio/ui/empty-state";
import { NAV_ICONS } from "@studio/ui/icons";
import { PageHeader } from "@studio/ui/page-header";
import { SummaryCard } from "@studio/ui/summary-card";

export const metadata: Metadata = { title: "Vue d'ensemble" };

export default async function OverviewPage() {
	const { session, allowed } = await guardPage(["overview.view"]);
	if (!allowed) return <AccessDenied />;
	const can = (capability: Parameters<typeof session.can>[0]) => session.can(capability).allowed;
	const shortcuts = filterNavigation(NAVIGATION, session.capabilities).filter(
		(item) => item.key !== "overview" && !item.deferred,
	);
	const firstName = session.identity.firstName;

	return (
		<>
			<PageHeader
				title="Vue d'ensemble"
				description={`${firstName ? `Bonjour ${firstName}. ` : ""}L'essentiel de votre boutique, en un coup d'œil.`}
			/>

			{can("orders.view") || can("inventory.manage") ? (
				<section aria-labelledby="indicateurs" className="mb-8">
					<h2 id="indicateurs" className="sr-only">
						Indicateurs
					</h2>
					<div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
						{can("orders.view") ? (
							<>
								<SummaryCard
									label="Encaissé ce mois-ci"
									icon={Wallet}
									hint="Disponible avec le module Commandes."
								/>
								<SummaryCard
									label="En attente de règlement"
									icon={Clock}
									hint="Disponible avec le module Commandes."
								/>
								<SummaryCard
									label="À préparer"
									icon={ShoppingBag}
									hint="Disponible avec le module Commandes."
								/>
							</>
						) : null}
						{can("inventory.manage") ? (
							<SummaryCard label="Alertes de stock" icon={Boxes} hint="Disponible avec le module Stocks." />
						) : null}
					</div>
				</section>
			) : null}

			<div className="grid gap-6 xl:grid-cols-3">
				{can("orders.view") ? (
					<CardSection title="Commandes récentes" className="xl:col-span-2">
						<EmptyState
							className="py-8"
							title="Aucune commande à afficher pour l'instant"
							description="Les dernières commandes et celles qui attendent votre action apparaîtront ici dès la mise en service du module Commandes."
						/>
					</CardSection>
				) : null}

				<CardSection title="Accès rapide" className={can("orders.view") ? "" : "xl:col-span-3"}>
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
											<Icon className="h-4 w-4 text-muted-foreground" strokeWidth={1.75} aria-hidden="true" />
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

			<Card className="mt-6 border-dashed p-4 text-sm text-muted-foreground">
				Les chiffres de cette page seront calculés à partir des données réelles de Saleor dans une prochaine
				étape. Aucune donnée fictive n&apos;est affichée.
			</Card>
		</>
	);
}
