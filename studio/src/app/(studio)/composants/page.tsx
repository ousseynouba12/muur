import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Boxes, Clock, Wallet } from "lucide-react";
import { guardPage } from "@studio/lib/auth/guard";
import { AccessDenied } from "@studio/ui/access-denied";
import { CardSection } from "@studio/ui/card";
import { DataTable } from "@studio/ui/data-table";
import { EmptyState } from "@studio/ui/empty-state";
import { ErrorState } from "@studio/ui/error-state";
import { PageHeader } from "@studio/ui/page-header";
import { SearchFilterBar } from "@studio/ui/search-filter-bar";
import { Skeleton } from "@studio/ui/skeleton";
import { StatusBadge } from "@studio/ui/status-badge";
import { SummaryCard } from "@studio/ui/summary-card";
import { GalleryInteractive } from "./gallery-interactive";

export const metadata: Metadata = { title: "Bibliothèque de composants", robots: { index: false } };

/** Clearly fictional sample rows (never real orders). */
type SampleRow = {
	id: string;
	reference: string;
	status: "pending" | "success" | "warning";
	label: string;
	amount: string;
};
const SAMPLE: SampleRow[] = [
	{
		id: "1",
		reference: "EXEMPLE-001",
		status: "pending",
		label: "En attente de règlement",
		amount: "Exemple",
	},
	{ id: "2", reference: "EXEMPLE-002", status: "success", label: "Réglée", amount: "Exemple" },
	{ id: "3", reference: "EXEMPLE-003", status: "warning", label: "À préparer", amount: "Exemple" },
];

/**
 * Internal reference of the Studio components (review only). Not found unless
 * STUDIO_COMPONENT_GALLERY=true (default false), and then owners only. Every value on this
 * page is a labelled example.
 */
export default async function ComponentGalleryPage() {
	if (process.env.STUDIO_COMPONENT_GALLERY !== "true") notFound();
	const { allowed } = await guardPage(["gallery.view"]);
	if (!allowed) return <AccessDenied />;

	return (
		<>
			<PageHeader
				title="Bibliothèque de composants"
				description="Référence interne. Toutes les valeurs de cette page sont des exemples, pas des données de la boutique."
				breadcrumbs={[{ label: "Mon compte", href: "/compte" }, { label: "Composants" }]}
				actions={<StatusBadge tone="warning">Données d&apos;exemple</StatusBadge>}
			/>

			<div className="space-y-6">
				<CardSection title="Indicateurs">
					<div className="grid gap-4 sm:grid-cols-3">
						<SummaryCard
							label="Indicateur avec valeur (exemple)"
							value="Exemple"
							icon={Wallet}
							hint="Affiché uniquement avec une donnée réelle."
						/>
						<SummaryCard
							label="Indicateur indisponible"
							icon={Clock}
							hint="État par défaut tant que la donnée n'existe pas."
						/>
						<SummaryCard label="Alertes" icon={Boxes} unavailableLabel="Non calculé" />
					</div>
				</CardSection>

				<CardSection title="Statuts">
					<div className="flex flex-wrap gap-2">
						<StatusBadge tone="pending">En attente de règlement</StatusBadge>
						<StatusBadge tone="success">Réglée</StatusBadge>
						<StatusBadge tone="warning">À préparer</StatusBadge>
						<StatusBadge tone="info">Expédiée</StatusBadge>
						<StatusBadge tone="danger">Annulée</StatusBadge>
						<StatusBadge tone="neutral">Brouillon</StatusBadge>
					</div>
				</CardSection>

				<CardSection title="Recherche, filtres et tableau">
					<SearchFilterBar
						searchLabel="Rechercher (exemple)"
						filters={[{ name: "statut", label: "Statut", options: [{ value: "a", label: "Exemple A" }] }]}
					/>
					<DataTable
						caption="Exemple de tableau"
						columns={[
							{ key: "reference", header: "Référence", cell: (row: SampleRow) => row.reference },
							{
								key: "statut",
								header: "Statut",
								cell: (row: SampleRow) => <StatusBadge tone={row.status}>{row.label}</StatusBadge>,
							},
							{ key: "montant", header: "Montant", align: "right", cell: (row: SampleRow) => row.amount },
						]}
						rows={SAMPLE}
						rowKey={(row) => row.id}
						empty={<EmptyState title="Aucun résultat" />}
					/>
				</CardSection>

				<GalleryInteractive />

				<div className="grid gap-6 lg:grid-cols-2">
					<CardSection title="État vide">
						<EmptyState
							title="Aucun élément"
							description="Message d'état vide avec une action facultative."
						/>
					</CardSection>
					<CardSection title="Chargement">
						<div className="space-y-3">
							<Skeleton className="h-4 w-2/3" />
							<Skeleton className="h-4 w-1/2" />
							<Skeleton className="h-24" />
						</div>
					</CardSection>
				</div>

				<ErrorState description="Exemple d'état d'erreur, avec une action pour réessayer." />
			</div>
		</>
	);
}
