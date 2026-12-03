"use client";

import { Input } from "@/ui/components/ui/input";
import { Button } from "@studio/ui/button";
import { CardSection } from "@studio/ui/card";
import { ConfirmDialog } from "@studio/ui/confirm-dialog";
import { FormField } from "@studio/ui/form-field";
import { useToast } from "@studio/ui/toast";

export function GalleryInteractive() {
	const notify = useToast();
	return (
		<div className="grid gap-6 lg:grid-cols-2">
			<CardSection title="Formulaire">
				<form className="space-y-4" onSubmit={(event) => event.preventDefault()}>
					<FormField id="exemple-nom" label="Nom (exemple)" hint="Texte d'aide sous le champ." required>
						<Input className="rounded-md" />
					</FormField>
					<FormField
						id="exemple-telephone"
						label="Téléphone (exemple)"
						error="Message d'erreur de validation."
					>
						<Input className="rounded-md" inputMode="tel" />
					</FormField>
				</form>
			</CardSection>
			<CardSection title="Confirmation et notifications">
				<div className="flex flex-wrap gap-2">
					<ConfirmDialog
						trigger={
							<Button type="button" variant="outline-solid" size="sm">
								Ouvrir une confirmation
							</Button>
						}
						title="Confirmer l'opération ?"
						description="Exemple de boîte de confirmation avant une opération sensible."
						confirmLabel="Confirmer"
						onConfirm={() => notify("Opération confirmée (exemple).", "success")}
					/>
					<Button
						type="button"
						variant="outline-solid"
						size="sm"
						onClick={() => notify("Enregistré (exemple).", "success")}
					>
						Notification de succès
					</Button>
					<Button
						type="button"
						variant="outline-solid"
						size="sm"
						onClick={() => notify("Échec de l'enregistrement (exemple).", "error")}
					>
						Notification d&apos;erreur
					</Button>
				</div>
			</CardSection>
		</div>
	);
}
