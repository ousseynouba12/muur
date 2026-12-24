"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Eye, EyeOff, Trash2 } from "lucide-react";
import { Button } from "@studio/ui/button";
import { ConfirmDialog } from "@studio/ui/confirm-dialog";
import { useToast } from "@studio/ui/toast";
import { deleteCollectionAction, publishCollectionAction } from "./actions";
import { useCollectionSync } from "./collection-sync";

/**
 * Publish / unpublish in the Studio channel only, and delete. Each asks for confirmation; the
 * server re-reads the collection and its storefront references before acting.
 */
export function CollectionActions({
	number,
	name,
	published,
	productCount,
	otherChannels,
	blockers,
	homepageUses = [],
}: {
	number: number;
	name: string;
	published: boolean;
	productCount: number;
	otherChannels: number;
	blockers: string[];
	/** « Ma vitrine » sections that name this collection (links to their editors). */
	homepageUses?: { label: string; href: string }[];
}) {
	const router = useRouter();
	const toast = useToast();
	const sync = useCollectionSync();
	const [busy, setBusy] = useState(false);
	const [serverBlockers, setServerBlockers] = useState<string[] | null>(null);
	const reasons = serverBlockers ?? blockers;
	const others =
		otherChannels > 0
			? ` Sa publication sur ${otherChannels === 1 ? "l'autre canal" : `les ${otherChannels} autres canaux`} ne change pas.`
			: "";

	async function publish(next: boolean) {
		if (busy) return;
		setBusy(true);
		try {
			const result = await publishCollectionAction(String(number), next);
			toast(result.message, !result.ok || result.syncFailed ? "error" : "success");
			if (result.ok) sync.report(result);
			router.refresh();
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
					title="Retirer cette collection de la boutique ?"
					description={
						<span className="block space-y-2">
							<span className="block">{`« ${name} » repassera en brouillon : sa page ne sera plus visible. Ses produits restent en vente.${others}`}</span>
							{homepageUses.length > 0 ? (
								<span className="block font-medium text-foreground">
									Elle est utilisée sur la page d&apos;accueil (
									{homepageUses.map((use) => `« ${use.label} »`).join(", ")}) : elle n&apos;y apparaîtra plus.
								</span>
							) : null}
						</span>
					}
					confirmLabel="Dépublier"
					onConfirm={() => publish(false)}
				/>
			) : (
				<ConfirmDialog
					trigger={
						<Button type="button" size="sm" disabled={busy}>
							<Eye className="h-4 w-4" aria-hidden="true" />
							Publier
						</Button>
					}
					title="Publier cette collection ?"
					description={`« ${name} » sera visible sur la boutique avec ses produits publiés.${others}`}
					confirmLabel="Publier"
					onConfirm={() => publish(true)}
				/>
			)}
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
					reasons.length > 0
						? "Suppression impossible pour l'instant"
						: "Supprimer définitivement cette collection ?"
				}
				description={
					reasons.length > 0 ? (
						<span className="block space-y-1">
							{reasons.map((reason) => (
								<span key={reason} className="block">
									• {reason}
								</span>
							))}
							{homepageUses.map((use) => (
								<Link
									key={use.href}
									href={use.href}
									className="block font-medium text-hibiscus underline-offset-2 hover:underline"
								>
									Ouvrir Ma vitrine → {use.label}
								</Link>
							))}
						</span>
					) : (
						`« ${name} » sera supprimée de toute la boutique, tous canaux compris. Ses ${productCount} produits ne sont pas supprimés : ils gardent leur catégorie, leurs autres collections et leur publication.`
					)
				}
				confirmLabel={reasons.length > 0 ? "Compris" : "Supprimer définitivement"}
				destructive={reasons.length === 0}
				onConfirm={async () => {
					if (reasons.length > 0) return;
					const result = await deleteCollectionAction(String(number));
					toast(result.message, result.ok ? "success" : "error");
					if (result.ok) {
						router.push("/catalogue/collections");
						return;
					}
					if (result.blockers) setServerBlockers(result.blockers);
					router.refresh();
				}}
			/>
		</>
	);
}
