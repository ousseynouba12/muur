import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { guardPage } from "@studio/lib/auth/guard";
import { breadcrumbsFor, filterNavigation, NAVIGATION } from "@studio/lib/navigation";
import { AccessDenied } from "@studio/ui/access-denied";
import { Card } from "@studio/ui/card";
import { NAV_ICONS } from "@studio/ui/icons";
import { PageHeader } from "@studio/ui/page-header";

export const metadata: Metadata = { title: "Catalogue" };

const DESCRIPTIONS: Record<string, string> = {
	products: "Créations, photos, descriptions, prix et déclinaisons.",
	categories: "L'arborescence des catégories et sous-catégories.",
	collections: "Les collections et les créations qui les composent.",
	stocks: "Quantités disponibles par déclinaison et alertes de stock.",
};

export default async function CataloguePage() {
	const { session, allowed } = await guardPage(["catalogue.manage", "inventory.manage"]);
	const sections =
		filterNavigation(NAVIGATION, session.capabilities).find((item) => item.key === "catalogue")?.children ??
		[];
	return (
		<>
			<PageHeader
				title="Catalogue"
				description="Tout ce qui compose votre offre."
				breadcrumbs={breadcrumbsFor("/catalogue")}
			/>
			{allowed ? (
				<ul className="grid gap-4 sm:grid-cols-2">
					{sections.map((item) => {
						const Icon = NAV_ICONS[item.icon];
						return (
							<li key={item.key}>
								<Link
									href={item.href}
									className="group block rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
								>
									<Card className="flex h-full items-start gap-4 p-5 transition-colors group-hover:border-petal">
										<span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-accent">
											<Icon className="h-5 w-5 text-foreground" strokeWidth={1.75} aria-hidden="true" />
										</span>
										<span className="min-w-0 flex-1">
											<span className="block font-semibold text-foreground">{item.label}</span>
											<span className="mt-1 block text-sm text-muted-foreground">
												{DESCRIPTIONS[item.key]}
											</span>
										</span>
										<ArrowRight className="mt-1 h-4 w-4 text-muted-foreground" aria-hidden="true" />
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
