"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { RotateCw } from "lucide-react";
import { Button } from "@studio/ui/button";
import { ConfirmDialog } from "@studio/ui/confirm-dialog";
import { useToast } from "@studio/ui/toast";
import { resendNotificationAction } from "../actions";

const newRequestId = () =>
	typeof crypto !== "undefined" && "randomUUID" in crypto
		? crypto.randomUUID()
		: `${Date.now()}-${Math.random()}`.replace(".", "");

/** Resend one e-mail. Only the e-mail is sent again: no payment, shipment or stock operation. */
export function ResendButton({
	orderNumber,
	kind,
	refKey,
	label,
}: {
	orderNumber: string;
	kind: string;
	refKey: string | null;
	label: string;
}) {
	const router = useRouter();
	const toast = useToast();
	const [requestId, setRequestId] = useState(newRequestId);
	const [pending, setPending] = useState(false);
	return (
		<ConfirmDialog
			trigger={
				<Button
					size="sm"
					variant="ghost"
					disabled={pending}
					aria-label={`Renvoyer « ${label} »`}
					className="h-7 shrink-0 px-2 text-xs"
				>
					<RotateCw className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
					Renvoyer
				</Button>
			}
			title={`Renvoyer « ${label} » ?`}
			description="La cliente reçoit à nouveau le même e-mail, avec les mêmes montants et instructions. Rien d'autre n'est refait : aucun paiement, remboursement, expédition ni mouvement de stock."
			confirmLabel="Renvoyer l'e-mail"
			onConfirm={async () => {
				setPending(true);
				try {
					const result = await resendNotificationAction(orderNumber, { kind, ref: refKey, requestId });
					toast(result.message, result.ok ? "success" : "error");
					setRequestId(newRequestId());
					router.refresh();
				} catch {
					toast("La connexion a été interrompue. Rechargez la commande pour vérifier.", "error");
				} finally {
					setPending(false);
				}
			}}
		/>
	);
}
