import type { Metadata } from "next";
import { Boxes } from "lucide-react";
import { guardPage } from "@studio/lib/auth/guard";
import { breadcrumbsFor } from "@studio/lib/navigation";
import { AccessDenied } from "@studio/ui/access-denied";
import { ModulePlaceholder } from "@studio/ui/module-placeholder";
import { PageHeader } from "@studio/ui/page-header";

export const metadata: Metadata = { title: "Stocks" };

export default async function CatalogueStocksPage() {
	const { allowed } = await guardPage(["inventory.manage"]);
	return (
		<>
			<PageHeader
				title="Stocks"
				description="Quantités physiques, réservées et disponibles, par déclinaison et entrepôt."
				breadcrumbs={breadcrumbsFor("/catalogue/stocks")}
			/>
			{allowed ? (
				<ModulePlaceholder
					icon={Boxes}
					title="Module Stocks en préparation"
					description="Le suivi et la mise à jour des stocks arrivent dans la phase Stocks. Les quantités restent gérées par Saleor."
				/>
			) : (
				<AccessDenied />
			)}
		</>
	);
}
