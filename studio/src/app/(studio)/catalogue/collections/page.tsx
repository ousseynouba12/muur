import type { Metadata } from "next";
import { Layers } from "lucide-react";
import { guardPage } from "@studio/lib/auth/guard";
import { breadcrumbsFor } from "@studio/lib/navigation";
import { AccessDenied } from "@studio/ui/access-denied";
import { ModulePlaceholder } from "@studio/ui/module-placeholder";
import { PageHeader } from "@studio/ui/page-header";

export const metadata: Metadata = { title: "Collections" };

export default async function CatalogueCollectionsPage() {
	const { allowed } = await guardPage(["catalogue.manage"]);
	return (
		<>
			<PageHeader
				title="Collections"
				description="Composez vos collections et leur présentation."
				breadcrumbs={breadcrumbsFor("/catalogue/collections")}
			/>
			{allowed ? (
				<ModulePlaceholder
					icon={Layers}
					title="Module Collections en préparation"
					description="La gestion des collections arrive dans la phase Catalogue."
				/>
			) : (
				<AccessDenied />
			)}
		</>
	);
}
