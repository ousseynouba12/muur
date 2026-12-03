import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { guardPage } from "@studio/lib/auth/guard";
import { findVitrineSection } from "@studio/lib/vitrine";
import { AccessDenied } from "@studio/ui/access-denied";
import { ModulePlaceholder } from "@studio/ui/module-placeholder";
import { PageHeader } from "@studio/ui/page-header";
import { VITRINE_ICONS } from "../icons";

type Params = Promise<{ section: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
	const section = findVitrineSection((await params).section);
	return { title: section ? section.title : "Ma vitrine" };
}

export default async function VitrineSectionPage({ params }: { params: Params }) {
	const section = findVitrineSection((await params).section);
	if (!section) notFound();
	const { allowed } = await guardPage([section.capability]);
	return (
		<>
			<PageHeader
				title={section.title}
				description={section.description}
				breadcrumbs={[{ label: "Ma vitrine", href: "/vitrine" }, { label: section.title }]}
			/>
			{allowed ? (
				<ModulePlaceholder
					icon={VITRINE_ICONS[section.slug]}
					title="Modification bientôt disponible"
					description={
						section.slug === "reglement"
							? "Les numéros Wave et Orange Money se modifieront ici, avec confirmation et reconnexion récente. Les réglages actuels restent ceux de Saleor."
							: "Cette section sera modifiable dans la phase Ma vitrine. La boutique continue d'afficher le contenu actuel."
					}
				/>
			) : (
				<AccessDenied />
			)}
		</>
	);
}
