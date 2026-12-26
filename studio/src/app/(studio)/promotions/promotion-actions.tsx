"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Ban, CalendarCheck, Copy, Trash2 } from "lucide-react";
import type { PromotionKind, PromotionStatus } from "@studio/lib/promotions/rules";
import { Button } from "@studio/ui/button";
import { ConfirmDialog } from "@studio/ui/confirm-dialog";
import { useToast } from "@studio/ui/toast";
import {
	activatePromotionAction,
	deletePromotionAction,
	duplicatePromotionAction,
	terminatePromotionAction,
} from "./actions";

const newRequestId = () =>
	typeof crypto !== "undefined" && "randomUUID" in crypto
		? crypto.randomUUID()
		: `${Date.now()}-${Math.random().toString(36).slice(2)}`;

/** Activation, end, duplication and deletion of one promotion (each confirmed). */
export function PromotionActions({
	kind,
	id,
	status,
}: {
	kind: PromotionKind;
	id: string;
	status: PromotionStatus;
}) {
	const router = useRouter();
	const toast = useToast();
	const [pending, setPending] = useState(false);
	const run = async (
		action: (
			kind: string,
			id: string,
			requestId: string,
		) => Promise<{ ok: boolean; message: string; id?: string }>,
		after?: (result: { id?: string }) => void,
	) => {
		setPending(true);
		try {
			const result = await action(kind, id, newRequestId());
			toast(result.message, result.ok ? "success" : "error");
			if (result.ok && after) after(result);
			else router.refresh();
		} catch {
			toast("La connexion a été interrompue. Rechargez la page pour vérifier.", "error");
		} finally {
			setPending(false);
		}
	};
	return (
		<div className="flex flex-wrap gap-2">
			{status === "brouillon" ? (
				<ConfirmDialog
					trigger={
						<Button size="sm" disabled={pending}>
							<CalendarCheck className="mr-1.5 h-4 w-4" aria-hidden="true" />
							Programmer
						</Button>
					}
					title="Programmer cette promotion ?"
					description="Elle s'appliquera sur la boutique à sa date de début (tout de suite si elle est passée)."
					confirmLabel="Programmer"
					onConfirm={() => run(activatePromotionAction)}
				/>
			) : null}
			{status === "en-cours" || status === "programmee" ? (
				<ConfirmDialog
					trigger={
						<Button size="sm" variant="outline-solid" disabled={pending}>
							<Ban className="mr-1.5 h-4 w-4" aria-hidden="true" />
							{status === "programmee" ? "Annuler la programmation" : "Terminer maintenant"}
						</Button>
					}
					title={
						status === "programmee" ? "Annuler la programmation ?" : "Terminer cette promotion maintenant ?"
					}
					description={
						status === "programmee"
							? "Elle ne commencera pas et redeviendra un brouillon."
							: "Elle ne s'appliquera plus aux paniers (ils sont recalculés avant chaque commande). Les commandes déjà passées gardent leur réduction."
					}
					confirmLabel={status === "programmee" ? "Annuler la programmation" : "Terminer"}
					destructive
					onConfirm={() => run(terminatePromotionAction)}
				/>
			) : null}
			<ConfirmDialog
				trigger={
					<Button size="sm" variant="outline-solid" disabled={pending}>
						<Copy className="mr-1.5 h-4 w-4" aria-hidden="true" />
						Dupliquer
					</Button>
				}
				title="Dupliquer cette promotion ?"
				description="Une copie est enregistrée en brouillon, avec de nouveaux codes pour un code promo."
				confirmLabel="Dupliquer"
				onConfirm={() =>
					run(duplicatePromotionAction, (result) =>
						result.id
							? router.push(`/promotions/${kind}/${encodeURIComponent(result.id)}`)
							: router.refresh(),
					)
				}
			/>
			{status === "brouillon" ? (
				<ConfirmDialog
					trigger={
						<Button
							size="sm"
							variant="ghost"
							className="text-destructive hover:text-destructive"
							disabled={pending}
						>
							<Trash2 className="mr-1.5 h-4 w-4" aria-hidden="true" />
							Supprimer le brouillon
						</Button>
					}
					title="Supprimer ce brouillon ?"
					description="Il n'a jamais été appliqué. Cette suppression est définitive."
					confirmLabel="Supprimer"
					destructive
					onConfirm={() => run(deletePromotionAction, () => router.push("/promotions"))}
				/>
			) : null}
		</div>
	);
}
