"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Store } from "lucide-react";
import { ConfirmDialog } from "@studio/ui/confirm-dialog";
import { Button } from "@studio/ui/button";
import { useToast } from "@studio/ui/toast";
import { markReadyForPickupAction } from "../actions";

const newRequestId = () =>
	typeof crypto !== "undefined" && "randomUUID" in crypto
		? crypto.randomUUID()
		: `${Date.now()}-${Math.random()}`.replace(".", "");

/**
 * « Prête au retrait »: records the state and e-mails the customer the pickup address, hours and
 * instructions. Nothing is handed over yet: no Saleor fulfilment, the items stay reserved.
 */
export function PickupReadyButton({ orderNumber, resend }: { orderNumber: string; resend: boolean }) {
	const router = useRouter();
	const toast = useToast();
	const [requestId, setRequestId] = useState(newRequestId);
	return (
		<ConfirmDialog
			trigger={
				<Button variant="outline-solid" className="w-full">
					<Store className="mr-1.5 h-4 w-4" aria-hidden="true" />
					{resend ? "Renvoyer l'e-mail « Prête au retrait »" : "Prête au retrait"}
				</Button>
			}
			title={`Commande n° ${orderNumber} prête au retrait ?`}
			description="La cliente reçoit un e-mail avec l'adresse, les horaires et les instructions du point de retrait. Les articles restent réservés : ils ne sont comptés comme remis qu'avec « Remettre », quand la cliente vient les chercher."
			confirmLabel={resend ? "Renvoyer l'e-mail" : "Prête au retrait"}
			onConfirm={async () => {
				try {
					const result = await markReadyForPickupAction(orderNumber, { requestId });
					toast(result.message, result.ok ? "success" : "error");
					setRequestId(newRequestId());
					if (result.ok) router.refresh();
				} catch {
					toast("La connexion a été interrompue. Rechargez la commande pour vérifier.", "error");
				}
			}}
		/>
	);
}
