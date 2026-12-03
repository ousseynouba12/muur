import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { guardPage } from "@studio/lib/auth/guard";
import { breadcrumbsFor } from "@studio/lib/navigation";
import { visibleVitrineSections } from "@studio/lib/vitrine";
import { AccessDenied } from "@studio/ui/access-denied";
import { Card } from "@studio/ui/card";
import { PageHeader } from "@studio/ui/page-header";
import { StatusBadge } from "@studio/ui/status-badge";
import { VITRINE_ICONS } from "./icons";

export const metadata: Metadata = { title: "Ma vitrine" };

export default async function VitrinePage() {
	const { session, allowed } = await guardPage(["vitrine.manage", "settlement.view"]);
	const sections = visibleVitrineSections(session.capabilities);
	return (
		<>
			<PageHeader
				title="Ma vitrine"
				description="Ce que vos clientes et clients voient en arrivant sur la boutique."
				breadcrumbs={breadcrumbsFor("/vitrine")}
			/>
			{allowed ? (
				<ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
					{sections.map((section) => {
						const Icon = VITRINE_ICONS[section.slug];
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
											{section.capability === "settlement.view" ? (
												<StatusBadge tone="pending">Propriétaire</StatusBadge>
											) : null}
										</div>
										<span className="font-semibold text-foreground">{section.title}</span>
										<span className="mt-1 flex-1 text-sm text-muted-foreground">{section.description}</span>
										<span className="mt-4 inline-flex items-center gap-1 text-sm font-medium text-hibiscus">
											Ouvrir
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
			) : (
				<AccessDenied />
			)}
		</>
	);
}
