import type { Metadata } from "next";
import { guardPage } from "@studio/lib/auth/guard";
import { breadcrumbsFor } from "@studio/lib/navigation";
import { AccessDenied } from "@studio/ui/access-denied";
import { PageHeader } from "@studio/ui/page-header";
import { CollectionEditor } from "../collection-editor";

export const metadata: Metadata = { title: "Nouvelle collection" };

export default async function NewCollectionPage() {
	const { allowed } = await guardPage(["catalogue.manage"]);
	const crumbs = [...breadcrumbsFor("/catalogue/collections"), { label: "Nouvelle collection" }];
	return (
		<>
			<PageHeader
				title="Nouvelle collection"
				description="Elle sera créée en brouillon ; vous ajouterez ses produits ensuite."
				breadcrumbs={crumbs}
			/>
			{allowed ? <CollectionEditor /> : <AccessDenied />}
		</>
	);
}
