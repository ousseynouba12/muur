import type { Metadata } from "next";
import { guardPage } from "@studio/lib/auth/guard";
import { breadcrumbsFor } from "@studio/lib/navigation";
import { AccessDenied } from "@studio/ui/access-denied";
import { PageHeader } from "@studio/ui/page-header";
import { CustomerCreateForm } from "../customer-create-form";

export const metadata: Metadata = { title: "Nouveau client" };

export default async function NewCustomerPage() {
	const { allowed } = await guardPage(["customers.edit"]);
	return (
		<>
			<PageHeader
				title="Nouveau client"
				description="Crée un compte client dans Saleor, sans mot de passe et sans e-mail envoyé."
				breadcrumbs={[...breadcrumbsFor("/clients"), { label: "Nouveau client" }]}
			/>
			{allowed ? <CustomerCreateForm /> : <AccessDenied />}
		</>
	);
}
