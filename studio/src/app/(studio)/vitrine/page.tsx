import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, ExternalLink } from "lucide-react";
import { guardPage } from "@studio/lib/auth/guard";
import { breadcrumbsFor } from "@studio/lib/navigation";
import { visibleVitrineSections } from "@studio/lib/vitrine/sections";
import { summarize } from "@studio/lib/vitrine/rules";
import { readVitrineCollections, readVitrineState } from "@studio/lib/vitrine/service";
import { readDeliveryState } from "@studio/lib/delivery/service";
import { AccessDenied } from "@studio/ui/access-denied";
import { studioButtonClassName } from "@studio/ui/button";
import { Card } from "@studio/ui/card";
import { ErrorState } from "@studio/ui/error-state";
import { PageHeader } from "@studio/ui/page-header";
import { StatusBadge } from "@studio/ui/status-badge";
import { VITRINE_ICONS } from "./icons";

export const metadata: Metadata = { title: "Ma vitrine" };

export default async function VitrinePage() {
	const { session, allowed } = await guardPage(["vitrine.view", "settlement.view", "livraison.view"]);
	const sections = visibleVitrineSections(session.capabilities);
	const vitrineAccess = session.can("vitrine.view").allowed || session.can("settlement.view").allowed;
	const state = allowed && vitrineAccess ? await readVitrineState(session) : null;
	const delivery = allowed && session.can("livraison.view").allowed ? await readDeliveryState(session) : null;
	const deliverySummary =
		delivery?.status === "ok"
			? delivery.data.areas.length === 0
				? delivery.data.settings?.pickup.enabled
					? "Aucune zone · retrait proposé"
					: "Aucune zone configurée"
				: `${delivery.data.areas.length} zone${delivery.data.areas.length > 1 ? "s" : ""}, ${delivery.data.areas.filter((area) => area.active).length} active${delivery.data.areas.filter((area) => area.active).length > 1 ? "s" : ""}${delivery.data.settings?.pickup.enabled ? " · retrait proposé" : ""}`
			: "Indisponible pour le moment";
	const collections =
		state?.status === "ok" &&
		state.data.settings.hero?.destination.type === "collection" &&
		session.can("vitrine.merchandising").allowed
			? await readVitrineCollections(session, state.data.channel.id)
			: null;
	const collectionName = (id: string) =>
		collections?.status === "ok"
			? (collections.data.find((collection) => collection.id === id)?.name ?? null)
			: "Une collection";

	return (
		<>
			<PageHeader
				title="Ma vitrine"
				description="Ce que vos clientes et clients voient en arrivant sur la boutique."
				breadcrumbs={breadcrumbsFor("/vitrine")}
				actions={
					state?.status === "ok" && state.data.storefrontHome ? (
						<a
							href={state.data.storefrontHome}
							target="_blank"
							rel="noopener noreferrer"
							className={studioButtonClassName({ variant: "outline-solid" })}
						>
							<ExternalLink className="h-4 w-4" aria-hidden="true" />
							Voir ma boutique
						</a>
					) : null
				}
			/>
			{!allowed ? (
				<AccessDenied />
			) : vitrineAccess && state?.status !== "ok" ? (
				<ErrorState
					description={state?.status === "unavailable" ? state.message : "Ma vitrine est indisponible."}
				/>
			) : (
				<ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
					{sections.map((section) => {
						const Icon = VITRINE_ICONS[section.slug];
						const summary =
							section.slug === "livraison"
								? deliverySummary
								: state?.status === "ok"
									? summarize(section.slug, {
											settings: state.data.settings,
											settlement: state.data.settlement,
											collectionName,
										})
									: "";
						return (
							<li key={section.slug}>
								<Link
									href={`/vitrine/${section.slug}`}
									className="group block h-full rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
								>
									<Card className="flex h-full flex-col p-5 transition-colors group-hover:border-petal">
										<div className="mb-4 flex items-center justify-between gap-3">
											<span className="flex h-10 w-10 items-center justify-center rounded-md bg-accent">
												{Icon ? (
													<Icon className="h-5 w-5 text-foreground" strokeWidth={1.75} aria-hidden="true" />
												) : null}
											</span>
											{section.capability === "settlement.view" || section.slug === "contact" ? (
												<StatusBadge tone="pending">Propriétaire</StatusBadge>
											) : null}
										</div>
										<span className="font-semibold text-foreground">{section.title}</span>
										<span className="mt-1 text-sm text-muted-foreground">{section.description}</span>
										<span
											className="mt-3 line-clamp-2 flex-1 break-words text-sm font-medium text-foreground"
											data-testid={`summary-${section.slug}`}
										>
											{summary}
										</span>
										<span className="mt-4 inline-flex items-center gap-1 text-sm font-medium text-hibiscus">
											Modifier
											<ArrowRight
												className="h-4 w-4 transition-transform group-hover:translate-x-0.5"
												aria-hidden="true"
											/>
										</span>
									</Card>
								</Link>
							</li>
						);
					})}
				</ul>
			)}
		</>
	);
}
