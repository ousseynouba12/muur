import type { Metadata } from "next";
import { Gift } from "lucide-react";
import { guardPage } from "@studio/lib/auth/guard";
import { breadcrumbsFor } from "@studio/lib/navigation";
import { AccessDenied } from "@studio/ui/access-denied";
import { ModulePlaceholder } from "@studio/ui/module-placeholder";
import { PageHeader } from "@studio/ui/page-header";

export const metadata: Metadata = { title: "Cartes cadeaux" };

export default async function CartesCadeauxPage() {
	const { allowed } = await guardPage(["giftcards.manage"]);
	return (
		<>
			<PageHeader
				title="Cartes cadeaux"
				description="Création, solde et activation des cartes cadeaux."
				breadcrumbs={breadcrumbsFor("/cartes-cadeaux")}
			/>
			{allowed ? (
				<ModulePlaceholder
					icon={Gift}
					title="Module Cartes cadeaux en préparation"
					description="La gestion des cartes cadeaux arrive dans une prochaine phase."
				/>
			) : (
				<AccessDenied />
			)}
		</>
	);
}
