import type { Metadata } from "next";
import { Users } from "lucide-react";
import { guardPage } from "@studio/lib/auth/guard";
import { breadcrumbsFor } from "@studio/lib/navigation";
import { AccessDenied } from "@studio/ui/access-denied";
import { ModulePlaceholder } from "@studio/ui/module-placeholder";
import { PageHeader } from "@studio/ui/page-header";

export const metadata: Metadata = { title: "Clients" };

export default async function ClientsPage() {
	const { allowed } = await guardPage(["customers.view"]);
	return (
		<>
			<PageHeader
				title="Clients"
				description="Coordonnées et historique de commandes de vos clientes et clients."
				breadcrumbs={breadcrumbsFor("/clients")}
			/>
			{allowed ? (
				<ModulePlaceholder
					icon={Users}
					title="Module Clients en préparation"
					description="La consultation des fiches clients arrive dans la phase Clients. Ni export, ni suppression ne seront proposés."
				/>
			) : (
				<AccessDenied />
			)}
		</>
	);
}
