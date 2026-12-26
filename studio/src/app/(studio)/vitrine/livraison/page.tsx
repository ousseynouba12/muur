import type { Metadata } from "next";
import Link from "next/link";
import { AlertTriangle, MapPin, Plus, Store, Truck } from "lucide-react";
import { guardPage } from "@studio/lib/auth/guard";
import { deliveryRevision, readDeliveryState } from "@studio/lib/delivery/service";
import { formatMoney } from "@studio/lib/format";
import { AccessDenied } from "@studio/ui/access-denied";
import { studioButtonClassName } from "@studio/ui/button";
import { Card, CardSection } from "@studio/ui/card";
import { EmptyState } from "@studio/ui/empty-state";
import { ErrorState } from "@studio/ui/error-state";
import { PageHeader } from "@studio/ui/page-header";
import { StatusBadge } from "@studio/ui/status-badge";
import { SummaryCard } from "@studio/ui/summary-card";
import { countryNameFr, formatDeliveryDelayFr } from "@/lib/merchant-settings/delivery";
import { recoverPricingListings } from "@studio/lib/delivery/operations";
import { PricingRecoveryNotice } from "./pricing-recovery-notice";
import { AreaControls } from "./area-controls";
import { FreeDeliveryCard } from "./free-delivery-card";
import { isDomesticArea, nationalIssues } from "@studio/lib/delivery/national";

export const metadata: Metadata = { title: "Livraison" };

const CRUMBS = [{ label: "Ma vitrine", href: "/vitrine" }, { label: "Livraison" }];

export default async function DeliveryPage() {
	const { session, allowed } = await guardPage(["livraison.view"]);
	const header = (
		<PageHeader
			title="Livraison"
			description="Zones, tarifs et délais proposés à la caisse. Les frais et le total de chaque commande sont calculés automatiquement."
			breadcrumbs={CRUMBS}
			actions={
				allowed && session.can("livraison.manage").allowed ? (
					<Link href="/vitrine/livraison/nouvelle" className={studioButtonClassName()}>
						<Plus className="h-4 w-4" aria-hidden="true" />
						Ajouter une zone
					</Link>
				) : null
			}
		/>
	);
	if (!allowed)
		return (
			<>
				{header}
				<AccessDenied />
			</>
		);
	const result = await readDeliveryState(session);
	if (result.status !== "ok")
		return (
			<>
				{header}
				{result.status === "forbidden" ? <AccessDenied /> : <ErrorState description={result.message} />}
			</>
		);
	const state = result.data;
	const rev = deliveryRevision(state.raw);
	const canEdit = session.can("livraison.manage").allowed;
	// A pricing twin left listed by an interrupted operation (crash, lost response, restart) is
	// withdrawn as soon as someone allowed to set fees or manage delivery opens this page.
	const recovery = await recoverPricingListings(session, "auto:livraison");
	const active = state.areas.filter((area) => area.active).length;
	const currency = state.channel.currency;
	const pickup = state.settings?.pickup;

	return (
		<>
			{header}
			<PricingRecoveryNotice recovery={recovery} />
			{!state.settings ? (
				<ErrorState description="Les réglages de livraison enregistrés sont illisibles : rien n'est proposé à la caisse tant qu'ils ne sont pas corrigés." />
			) : null}
			<div className="mb-6 grid gap-4 sm:grid-cols-3">
				<SummaryCard label="Zones configurées" value={String(state.areas.length)} icon={MapPin} />
				<SummaryCard label="Zones actives" value={String(active)} icon={Truck} />
				<SummaryCard
					label="Retrait"
					value={pickup?.enabled ? "Proposé" : "Non proposé"}
					hint={pickup?.enabled ? "Gratuit" : undefined}
					icon={Store}
				/>
			</div>

			{state.settings ? (
				<FreeDeliveryCard
					enabled={state.settings.freeDelivery?.enabled === true}
					threshold={state.settings.freeDelivery?.threshold ?? null}
					issues={state.settings.freeDelivery ? nationalIssues(state.areas) : []}
					legacy={
						state.settings.freeDelivery
							? []
							: state.areas
									.filter((area) => isDomesticArea(area) && area.freeFrom !== null)
									.map((area) => ({ name: area.name, freeFrom: area.freeFrom as number }))
					}
					rev={rev}
					canEdit={canEdit}
				/>
			) : null}

			{state.foreign.length > 0 && state.areas.length > 0 ? (
				<div className="mb-6 flex items-start gap-2.5 rounded-lg border border-warning/30 bg-warning/5 p-3 text-sm text-foreground">
					<AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
					<p>
						{state.foreign.length === 1
							? "Un mode de livraison créé"
							: `${state.foreign.length} modes de livraison créés`}{" "}
						en dehors de Studio ({state.foreign.map((method) => `« ${method.name} »`).join(", ")}){" "}
						{state.foreign.length === 1 ? "n'est" : "ne sont"} pas proposé
						{state.foreign.length === 1 ? "" : "s"} à la caisse : seules les zones ci-dessous le sont.
					</p>
				</div>
			) : null}

			<CardSection
				title="Zones de livraison"
				description="La cliente choisit son quartier ou sa ville à la caisse : seule la zone qui le dessert lui est proposée."
			>
				{state.areas.length === 0 ? (
					<EmptyState
						icon={Truck}
						title="Aucune zone de livraison"
						description="Ajoutez vos zones (par exemple un quartier, une ville ou une région), leurs frais et leurs délais. Rien n'est configuré automatiquement."
						action={
							canEdit ? (
								<Link href="/vitrine/livraison/nouvelle" className={studioButtonClassName()}>
									<Plus className="h-4 w-4" aria-hidden="true" />
									Ajouter une zone
								</Link>
							) : undefined
						}
					/>
				) : (
					<ul className="-my-3 divide-y divide-border" data-testid="area-list">
						{state.areas.map((area, index) => {
							const delay = formatDeliveryDelayFr({ min: area.minDays, max: area.maxDays });
							return (
								<li
									key={area.id}
									className="flex flex-col gap-3 py-4 lg:flex-row lg:items-start lg:justify-between"
								>
									<div className="min-w-0 space-y-1">
										<div className="flex flex-wrap items-center gap-2">
											<span className="font-medium text-foreground">{area.name}</span>
											<StatusBadge tone={area.active ? "success" : "neutral"}>
												{area.active ? "Active" : "Inactive"}
											</StatusBadge>
										</div>
										<p className="text-sm text-foreground">
											{area.pricing === "quote"
												? "Tarif sur devis"
												: area.fee === null
													? "Frais non renseignés"
													: area.fee === 0
														? "Livraison gratuite"
														: formatMoney(area.fee, currency)}
											{area.pricing === "fixed" && area.freeFrom !== null && !state.settings?.freeDelivery
												? ` · offerte dès ${formatMoney(area.freeFrom, currency)}`
												: ""}
											{state.settings?.freeDelivery?.enabled &&
											state.settings.freeDelivery.threshold !== null &&
											isDomesticArea(area)
												? ` · offerte dès ${formatMoney(state.settings.freeDelivery.threshold, currency)} (national)`
												: ""}
											{delay ? ` · ${delay}` : ""}
										</p>
										{area.countries.length > 0 ? (
											<p className="break-words text-sm text-muted-foreground">
												International · {area.countries.length} pays :{" "}
												{area.countries.slice(0, 6).map(countryNameFr).join(", ")}
												{area.countries.length > 6 ? `, et ${area.countries.length - 6} autres` : ""}
											</p>
										) : (
											<p className="break-words text-sm text-muted-foreground">
												{area.destinations.length} destination{area.destinations.length > 1 ? "s" : ""}
												{area.destinations.length > 0 ? " : " : ""}
												{area.destinations.slice(0, 6).join(", ")}
												{area.destinations.length > 6 ? `, et ${area.destinations.length - 6} autres` : ""}
												{area.acceptOthers ? " · et les autres localités (sur demande)" : ""}
											</p>
										)}
										{area.problem ? (
											<p className="flex items-start gap-1.5 text-sm text-warning">
												<AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
												{area.problem}
											</p>
										) : null}
									</div>
									<AreaControls
										id={area.id}
										name={area.name}
										active={area.active}
										rev={rev}
										canEdit={canEdit}
										first={index === 0}
										last={index === state.areas.length - 1}
										blocked={Boolean(area.problem)}
									/>
								</li>
							);
						})}
					</ul>
				)}
			</CardSection>

			<Card className="mt-6 flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between sm:p-6">
				<div className="min-w-0">
					<h2 className="flex items-center gap-2 text-base font-semibold text-foreground">
						<Store className="h-4 w-4" aria-hidden="true" />
						Retrait
					</h2>
					<p className="mt-1 text-sm text-muted-foreground">
						{pickup?.enabled
							? `${pickup.name} — gratuit. ${pickup.hours.split("\n")[0] ?? ""}`
							: "Désactivé. Proposez à vos clientes de venir chercher leur commande, gratuitement, sans adresse de livraison."}
					</p>
				</div>
				<Link
					href="/vitrine/livraison/retrait"
					className={studioButtonClassName({ variant: "outline-solid" })}
				>
					{session.can("livraison.pickup").allowed ? "Configurer le retrait" : "Voir le retrait"}
				</Link>
			</Card>

			<p className="mt-6 text-sm text-muted-foreground">
				Changer un tarif ne modifie jamais une commande déjà passée : chaque commande garde les frais de
				livraison et le total enregistrés au moment de l&apos;achat.
			</p>
		</>
	);
}
