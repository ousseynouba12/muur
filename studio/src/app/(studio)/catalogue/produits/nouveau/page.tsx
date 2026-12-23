import type { Metadata } from "next";
import { guardPage } from "@studio/lib/auth/guard";
import { breadcrumbsFor } from "@studio/lib/navigation";
import { AccessDenied } from "@studio/ui/access-denied";
import { ErrorState } from "@studio/ui/error-state";
import { PageHeader } from "@studio/ui/page-header";
import { ProductEditor } from "../product-editor";
import { readEditorReference } from "../reference";

export const metadata: Metadata = { title: "Nouveau produit" };

export default async function NewProductPage() {
	const { allowed, session } = await guardPage(["catalogue.manage"]);
	const header = (
		<PageHeader
			title="Nouveau produit"
			description="Le produit est créé en brouillon : publiez-le quand il est prêt."
			breadcrumbs={[...breadcrumbsFor("/catalogue/produits"), { label: "Nouveau produit" }]}
		/>
	);
	if (!allowed) {
		return (
			<>
				{header}
				<AccessDenied />
			</>
		);
	}
	const reference = await readEditorReference(session);
	return (
		<>
			{header}
			{reference.status === "ok" ? (
				<ProductEditor reference={reference.data} />
			) : reference.status === "forbidden" ? (
				<AccessDenied />
			) : (
				<ErrorState title="Éditeur indisponible" description={reference.message} />
			)}
		</>
	);
}
