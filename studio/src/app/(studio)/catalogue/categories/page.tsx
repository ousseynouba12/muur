import type { Metadata } from "next";
import { FolderTree } from "lucide-react";
import { guardPage } from "@studio/lib/auth/guard";
import { breadcrumbsFor } from "@studio/lib/navigation";
import { AccessDenied } from "@studio/ui/access-denied";
import { ModulePlaceholder } from "@studio/ui/module-placeholder";
import { PageHeader } from "@studio/ui/page-header";

export const metadata: Metadata = { title: "Catégories" };

export default async function CatalogueCategoriesPage() {
	const { allowed } = await guardPage(["catalogue.manage"]);
	return (
		<>
			<PageHeader
				title="Catégories"
				description="Organisez vos catégories et sous-catégories."
				breadcrumbs={breadcrumbsFor("/catalogue/categories")}
			/>
			{allowed ? (
				<ModulePlaceholder
					icon={FolderTree}
					title="Module Catégories en préparation"
					description="L'arborescence des catégories arrive dans la phase Catalogue."
				/>
			) : (
				<AccessDenied />
			)}
		</>
	);
}
