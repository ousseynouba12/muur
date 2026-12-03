import type { Metadata } from "next";
import { Package } from "lucide-react";
import { guardPage } from "@studio/lib/auth/guard";
import { breadcrumbsFor } from "@studio/lib/navigation";
import { AccessDenied } from "@studio/ui/access-denied";
import { ModulePlaceholder } from "@studio/ui/module-placeholder";
import { PageHeader } from "@studio/ui/page-header";

export const metadata: Metadata = { title: "Produits" };

export default async function CatalogueProduitsPage() {
	const { allowed } = await guardPage(["catalogue.manage"]);
	return (
		<>
			<PageHeader
				title="Produits"
				description="Créez et publiez vos créations : photos, descriptions, prix, tailles et couleurs."
				breadcrumbs={breadcrumbsFor("/catalogue/produits")}
			/>
			{allowed ? (
				<ModulePlaceholder
					icon={Package}
					title="Module Produits en préparation"
					description="La gestion des créations arrive dans la phase Catalogue. Aucun produit n'est affiché pour l'instant."
				/>
			) : (
				<AccessDenied />
			)}
		</>
	);
}
