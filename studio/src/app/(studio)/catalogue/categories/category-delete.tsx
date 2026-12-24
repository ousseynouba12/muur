"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Trash2 } from "lucide-react";
import { Button } from "@studio/ui/button";
import { ConfirmDialog } from "@studio/ui/confirm-dialog";
import { useToast } from "@studio/ui/toast";
import { deleteCategoryAction } from "./actions";

/**
 * Deleting is offered only for an empty, unreferenced category; otherwise the dialog explains
 * what must be reorganised first. The server re-checks right before deleting.
 */
export function CategoryDelete({
	number,
	name,
	blockers,
}: {
	number: number;
	name: string;
	blockers: string[];
}) {
	const router = useRouter();
	const toast = useToast();
	const [serverBlockers, setServerBlockers] = useState<string[] | null>(null);
	const reasons = serverBlockers ?? blockers;
	const blocked = reasons.length > 0;
	return (
		<ConfirmDialog
			trigger={
				<Button type="button" variant="outline-solid" size="sm" className="text-destructive">
					<Trash2 className="h-4 w-4" aria-hidden="true" />
					Supprimer
				</Button>
			}
			title={blocked ? "Suppression impossible pour l'instant" : "Supprimer définitivement cette catégorie ?"}
			description={
				blocked ? (
					<span className="block space-y-2">
						<span className="block">
							Pour éviter toute suppression en cascade, « {name} » doit d&apos;abord être vide :
						</span>
						<span className="block space-y-1">
							{reasons.map((reason) => (
								<span key={reason} className="block">
									• {reason}
								</span>
							))}
						</span>
						<span className="block">
							Utilisez « Déplacer les produits vers… » et la liste des sous-catégories ci-dessous.
						</span>
					</span>
				) : (
					`« ${name} » sera supprimée définitivement de toute la boutique, tous canaux compris. Elle est vide : aucun produit ni sous-catégorie n'est touché. Sa page sur la boutique disparaîtra.`
				)
			}
			confirmLabel={blocked ? "Compris" : "Supprimer définitivement"}
			destructive={!blocked}
			onConfirm={async () => {
				if (blocked) return;
				const result = await deleteCategoryAction(String(number));
				if (result.ok) {
					toast(result.message, "success");
					router.push("/catalogue/categories");
					return;
				}
				if (result.blockers) setServerBlockers(result.blockers);
				toast(result.message, "error");
				router.refresh();
			}}
		/>
	);
}
