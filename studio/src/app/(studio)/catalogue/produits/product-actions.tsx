"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Copy, Eye, EyeOff, Trash2 } from "lucide-react";
import { Button } from "@studio/ui/button";
import { ConfirmDialog } from "@studio/ui/confirm-dialog";
import { useToast } from "@studio/ui/toast";
import { deleteProductAction, duplicateProductAction, publishProductAction } from "./actions";

const requestId = () =>
	typeof crypto !== "undefined" && "randomUUID" in crypto
		? crypto.randomUUID()
		: `${Date.now()}-${Math.random().toString(36).slice(2)}-req`;

/**
 * Publish / unpublish, duplicate and delete. Each one asks for confirmation; the server
 * re-checks everything (category and prices before publishing, order history and
 * reservations before deleting) and answers with what actually happened.
 */
export function ProductActions({
	number,
	name,
	published,
	canDelete,
	deleteBlocker,
}: {
	number: number;
	name: string;
	published: boolean;
	canDelete: boolean;
	/** Known reason the product cannot be deleted (the server checks again anyway). */
	deleteBlocker: string | null;
}) {
	const router = useRouter();
	const toast = useToast();
	const duplicateId = useRef(requestId());
	const [busy, setBusy] = useState(false);

	async function run(
		task: () => Promise<{ ok: boolean; message: string; number?: number }>,
		after?: (result: { ok: boolean; number?: number }) => void,
	) {
		if (busy) return;
		setBusy(true);
		try {
			const result = await task();
			toast(result.message, result.ok ? "success" : "error");
			if (after) after(result);
			else router.refresh();
		} catch {
			toast("La connexion a été interrompue. Rechargez la page pour vérifier.", "error");
		} finally {
			setBusy(false);
		}
	}

	return (
		<>
			{published ? (
				<ConfirmDialog
					trigger={
						<Button type="button" variant="outline-solid" size="sm" disabled={busy}>
							<EyeOff className="h-4 w-4" aria-hidden="true" />
							Dépublier
						</Button>
					}
					title="Retirer ce produit de la boutique ?"
					description={`« ${name} » repassera en brouillon : il ne sera plus visible ni commandable. Les commandes déjà passées ne changent pas.`}
					confirmLabel="Dépublier"
					onConfirm={() => run(() => publishProductAction(String(number), false))}
				/>
			) : (
				<ConfirmDialog
					trigger={
						<Button type="button" size="sm" disabled={busy}>
							<Eye className="h-4 w-4" aria-hidden="true" />
							Publier
						</Button>
					}
					title="Publier ce produit ?"
					description={`« ${name} » sera visible et commandable sur la boutique, au prix et avec le stock indiqués.`}
					confirmLabel="Publier"
					onConfirm={() => run(() => publishProductAction(String(number), true))}
				/>
			)}
			<ConfirmDialog
				trigger={
					<Button type="button" variant="outline-solid" size="sm" disabled={busy}>
						<Copy className="h-4 w-4" aria-hidden="true" />
						Dupliquer
					</Button>
				}
				title="Dupliquer ce produit ?"
				description="Une copie est créée en brouillon, avec les mêmes informations, options et prix, de nouvelles références et un stock à zéro. Les photos ne sont pas copiées."
				confirmLabel="Dupliquer"
				onConfirm={() =>
					run(
						() => duplicateProductAction(String(number), duplicateId.current),
						(result) => {
							duplicateId.current = requestId();
							if (result.ok && result.number) router.push(`/catalogue/produits/${result.number}`);
							else router.refresh();
						},
					)
				}
			/>
			{canDelete ? (
				<ConfirmDialog
					trigger={
						<Button
							type="button"
							variant="outline-solid"
							size="sm"
							disabled={busy}
							className="text-destructive"
						>
							<Trash2 className="h-4 w-4" aria-hidden="true" />
							Supprimer
						</Button>
					}
					title={
						deleteBlocker ? "Suppression impossible pour l'instant" : "Supprimer définitivement ce produit ?"
					}
					description={
						deleteBlocker ??
						`« ${name} », ses déclinaisons, son stock et ses photos seront supprimés définitivement. Le Studio vérifie d'abord qu'aucune commande ne le concerne.`
					}
					confirmLabel={deleteBlocker ? "Compris" : "Supprimer définitivement"}
					destructive={!deleteBlocker}
					onConfirm={() =>
						deleteBlocker
							? undefined
							: run(
									() => deleteProductAction(String(number)),
									(result) => {
										if (result.ok) router.push("/catalogue/produits");
										else router.refresh();
									},
								)
					}
				/>
			) : null}
		</>
	);
}
