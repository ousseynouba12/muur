import type { Metadata } from "next";
import { BarChart3 } from "lucide-react";
import { guardPage } from "@studio/lib/auth/guard";
import { breadcrumbsFor } from "@studio/lib/navigation";
import { AccessDenied } from "@studio/ui/access-denied";
import { ModulePlaceholder } from "@studio/ui/module-placeholder";
import { PageHeader } from "@studio/ui/page-header";

export const metadata: Metadata = { title: "Statistiques" };

export default async function StatistiquesPage() {
	const { allowed } = await guardPage(["overview.view"]);
	return (
		<>
			<PageHeader
				title="Statistiques"
				description="Analyse des ventes et de l'activité."
				breadcrumbs={breadcrumbsFor("/statistiques")}
			/>
			{allowed ? (
				<ModulePlaceholder
					icon={BarChart3}
					title="Bientôt disponible"
					description="Les statistiques sont prévues dans une phase ultérieure. Rien n'est calculé pour l'instant."
				/>
			) : (
				<AccessDenied />
			)}
		</>
	);
}
