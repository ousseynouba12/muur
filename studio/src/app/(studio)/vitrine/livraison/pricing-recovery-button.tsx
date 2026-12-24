"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@studio/ui/button";
import { ConfirmDialog } from "@studio/ui/confirm-dialog";
import { useToast } from "@studio/ui/toast";
import { cleanupPricingListingsAction } from "./actions";

export function PricingRecoveryButton() {
	const router = useRouter();
	const toast = useToast();
	const [pending, setPending] = useState(false);
	return (
		<ConfirmDialog
			trigger={
				<Button size="sm" variant="outline-solid" disabled={pending}>
					Retirer le tarif temporaire
				</Button>
			}
			title="Retirer le tarif temporaire ?"
			description="Le tarif temporaire est retiré. Aucune commande n'est modifiée : les frais déjà fixés et leur historique restent tels quels."
			confirmLabel="Retirer"
			onConfirm={async () => {
				setPending(true);
				try {
					const result = await cleanupPricingListingsAction();
					toast(result.message, result.ok ? "success" : "error");
					router.refresh();
				} catch {
					toast("La connexion a été interrompue. Rechargez la page pour vérifier.", "error");
				} finally {
					setPending(false);
				}
			}}
		/>
	);
}
