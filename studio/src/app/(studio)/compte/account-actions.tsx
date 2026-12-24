"use client";

import { Button } from "@studio/ui/button";
import { ConfirmDialog } from "@studio/ui/confirm-dialog";

export function AccountActions({
	signOutAction,
	signOutEverywhereAction,
}: {
	signOutAction: () => Promise<void>;
	signOutEverywhereAction: () => Promise<void>;
}) {
	return (
		<div className="flex flex-col gap-2 sm:flex-row">
			<form action={signOutAction}>
				<Button type="submit" variant="outline-solid" size="sm" className="w-full sm:w-auto">
					Se déconnecter
				</Button>
			</form>
			<ConfirmDialog
				trigger={
					<Button type="button" variant="ghost" size="sm">
						Se déconnecter de tous les appareils
					</Button>
				}
				title="Déconnecter tous les appareils ?"
				description="Toutes vos sessions ouvertes (Studio et outil d'administration de la boutique) seront fermées. Vous devrez vous reconnecter."
				confirmLabel="Tout déconnecter"
				destructive
				onConfirm={signOutEverywhereAction}
			/>
		</div>
	);
}
