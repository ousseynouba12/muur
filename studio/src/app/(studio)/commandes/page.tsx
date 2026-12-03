import type { Metadata } from "next";
import { ShoppingBag } from "lucide-react";
import { guardPage } from "@studio/lib/auth/guard";
import { breadcrumbsFor } from "@studio/lib/navigation";
import { AccessDenied } from "@studio/ui/access-denied";
import { DataTable } from "@studio/ui/data-table";
import { EmptyState } from "@studio/ui/empty-state";
import { PageHeader } from "@studio/ui/page-header";
import { SearchFilterBar } from "@studio/ui/search-filter-bar";

export const metadata: Metadata = { title: "Commandes" };

export default async function OrdersPage() {
	const { allowed } = await guardPage(["orders.view"]);
	return (
		<>
			<PageHeader
				title="Commandes"
				description="Suivi des règlements Wave et Orange Money, préparation et expédition."
				breadcrumbs={breadcrumbsFor("/commandes")}
			/>
			{allowed ? (
				<>
					<SearchFilterBar
						disabled
						searchLabel="Rechercher une commande"
						searchPlaceholder="N° de commande, client, e-mail…"
						filters={[
							{
								name: "reglement",
								label: "Règlement",
								options: [
									{ value: "attente", label: "En attente de règlement" },
									{ value: "regle", label: "Réglée" },
								],
							},
							{
								name: "preparation",
								label: "Préparation",
								options: [
									{ value: "a-preparer", label: "À préparer" },
									{ value: "expediee", label: "Expédiée" },
								],
							},
						]}
					/>
					<DataTable
						caption="Commandes"
						columns={[]}
						rows={[]}
						rowKey={() => ""}
						empty={
							<EmptyState
								icon={ShoppingBag}
								title="Module Commandes en préparation"
								description="La liste des commandes, la confirmation des règlements et l'expédition arrivent dans la prochaine phase. Aucune commande n'est affichée pour l'instant."
							/>
						}
					/>
				</>
			) : (
				<AccessDenied />
			)}
		</>
	);
}
