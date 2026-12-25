import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { guardPage } from "@studio/lib/auth/guard";
import { newCreationRequest } from "@studio/lib/giftcards/operations";
import { AccessDenied } from "@studio/ui/access-denied";
import { PageHeader } from "@studio/ui/page-header";
import { CreateGiftCardForm } from "./create-form";

export const metadata: Metadata = { title: "Nouvelle carte cadeau" };

export default async function NouvelleCarteCadeauPage() {
	const { allowed } = await guardPage(["giftcards.create"]);
	return (
		<>
			<Link
				href="/cartes-cadeaux"
				className="mb-3 inline-flex items-center gap-1 rounded-sm text-sm text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
			>
				<ArrowLeft className="h-4 w-4" aria-hidden="true" /> Cartes cadeaux
			</Link>
			<PageHeader
				title="Nouvelle carte cadeau"
				description="Une carte d'un montant libre, envoyée par e-mail à sa destinataire. Réservé à la propriétaire ; un mot de passe récent est demandé."
			/>
			{allowed ? (
				<CreateGiftCardForm request={newCreationRequest()} currencyLabel="F CFA" />
			) : (
				<AccessDenied />
			)}
		</>
	);
}
