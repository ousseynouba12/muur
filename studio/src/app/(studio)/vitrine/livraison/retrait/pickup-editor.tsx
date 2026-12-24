"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button, studioButtonClassName } from "@studio/ui/button";
import { CardSection } from "@studio/ui/card";
import { FormField } from "@studio/ui/form-field";
import { Input } from "@studio/ui/input";
import { SelectField } from "@studio/ui/select-field";
import { useToast } from "@studio/ui/toast";
import { DELIVERY_LIMITS, type PickupErrors } from "@/lib/merchant-settings/delivery";
import { savePickupAction } from "../actions";

const TEXTAREA =
	"bg-surface w-full rounded-md border border-input px-3 py-2 text-sm leading-relaxed text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

export type PickupDraft = {
	enabled: boolean;
	warehouseId: string;
	name: string;
	streetAddress1: string;
	streetAddress2: string;
	city: string;
	phone: string;
	hours: string;
	instructions: string;
};

const newRequestId = () =>
	typeof crypto !== "undefined" && "randomUUID" in crypto
		? crypto.randomUUID()
		: `${Date.now()}-${Math.random().toString(36).slice(2)}`;

/** Optional pickup (Saleor click & collect on the stock warehouse): free, off by default. */
export function PickupEditor({
	initial,
	rev,
	canEdit,
	warehouses,
}: {
	initial: PickupDraft;
	rev: string;
	canEdit: boolean;
	warehouses: { id: string; name: string }[];
}) {
	const router = useRouter();
	const toast = useToast();
	const [draft, setDraft] = useState(initial);
	const [errors, setErrors] = useState<PickupErrors>({});
	const [message, setMessage] = useState<string | null>(null);
	const [pending, setPending] = useState(false);
	const set = <K extends keyof PickupDraft>(key: K, value: PickupDraft[K]) =>
		setDraft((d) => ({ ...d, [key]: value }));
	const changed = JSON.stringify(draft) !== JSON.stringify(initial);

	async function save() {
		setPending(true);
		setMessage(null);
		try {
			const result = await savePickupAction({ value: draft, rev, requestId: newRequestId() });
			if (result.ok) {
				toast(result.message, "success");
				router.push("/vitrine/livraison");
				router.refresh();
				return;
			}
			setErrors(result.fieldErrors ?? {});
			setMessage(result.message);
		} catch {
			setMessage("La connexion a été interrompue. Rechargez la page pour vérifier ce qui est enregistré.");
		} finally {
			setPending(false);
		}
	}

	return (
		<div className="max-w-2xl space-y-6">
			<fieldset disabled={!canEdit || pending} className="min-w-0 space-y-6">
				<CardSection
					title="Retrait"
					description="Vos clientes viennent chercher leur commande : aucune adresse de livraison ne leur est demandée."
				>
					<label className="flex items-start gap-3 text-sm text-foreground">
						<input
							type="checkbox"
							checked={draft.enabled}
							onChange={(event) => set("enabled", event.target.checked)}
							className="mt-0.5 h-4 w-4 accent-[var(--color-primary)]"
						/>
						<span>
							Proposer le retrait à la caisse (gratuit)
							<span className="block text-muted-foreground">
								Il n&apos;est proposé que lorsque tous les articles du panier sont en stock au point de
								retrait.
							</span>
						</span>
					</label>
				</CardSection>

				<CardSection
					title="Point de retrait"
					description="L'adresse est celle de l'entrepôt où se trouve votre stock : la modifier ici met à jour l'adresse de cet entrepôt."
				>
					<div className="space-y-5">
						{warehouses.length > 1 ? (
							<div className="space-y-1.5">
								<label htmlFor="pickup-warehouse" className="text-sm font-medium text-foreground">
									Entrepôt servant de point de retrait
								</label>
								<SelectField
									id="pickup-warehouse"
									label="Entrepôt servant de point de retrait"
									options={warehouses.map((warehouse) => ({ value: warehouse.id, label: warehouse.name }))}
									value={draft.warehouseId}
									onValueChange={(value) => set("warehouseId", value)}
									placeholder="Choisissez un entrepôt"
								/>
							</div>
						) : null}
						<FormField
							id="pickup-name"
							label="Nom du point de retrait"
							required={draft.enabled}
							hint="Affiché aux clientes, par exemple « Atelier MURIDEEN »."
							error={errors.name}
						>
							<Input
								value={draft.name}
								maxLength={DELIVERY_LIMITS.pickupName}
								onChange={(event) => set("name", event.target.value)}
								className="h-10"
								autoComplete="off"
							/>
						</FormField>
						<FormField
							id="pickup-street"
							label="Adresse"
							required={draft.enabled}
							error={errors.streetAddress1}
						>
							<Input
								value={draft.streetAddress1}
								onChange={(event) => set("streetAddress1", event.target.value)}
								className="h-10"
								autoComplete="off"
							/>
						</FormField>
						<FormField
							id="pickup-street2"
							label="Complément d'adresse"
							hint="Facultatif."
							error={errors.streetAddress2}
						>
							<Input
								value={draft.streetAddress2}
								onChange={(event) => set("streetAddress2", event.target.value)}
								className="h-10"
								autoComplete="off"
							/>
						</FormField>
						<FormField id="pickup-city" label="Ville" required={draft.enabled} error={errors.city}>
							<Input
								value={draft.city}
								onChange={(event) => set("city", event.target.value)}
								className="h-10 max-w-sm"
								autoComplete="off"
							/>
						</FormField>
						<FormField
							id="pickup-phone"
							label="Téléphone du point de retrait"
							hint="Facultatif."
							error={errors.phone}
						>
							<Input
								value={draft.phone}
								inputMode="tel"
								onChange={(event) => set("phone", event.target.value)}
								className="h-10 max-w-sm"
								autoComplete="off"
							/>
						</FormField>
						<FormField
							id="pickup-hours"
							label="Horaires d'ouverture"
							required={draft.enabled}
							hint="Une ligne par jour ou par période."
							error={errors.hours}
						>
							<textarea
								rows={3}
								value={draft.hours}
								maxLength={DELIVERY_LIMITS.pickupHours}
								onChange={(event) => set("hours", event.target.value)}
								className={TEXTAREA}
							/>
						</FormField>
						<FormField
							id="pickup-instructions"
							label="Informations complémentaires"
							hint="Facultatif. Par exemple : présentez votre numéro de commande."
							error={errors.instructions}
						>
							<textarea
								rows={3}
								value={draft.instructions}
								maxLength={DELIVERY_LIMITS.pickupInstructions}
								onChange={(event) => set("instructions", event.target.value)}
								className={TEXTAREA}
							/>
						</FormField>
					</div>
				</CardSection>
			</fieldset>

			<div className="bg-surface sticky bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-10 rounded-lg border border-border px-4 py-3 shadow-sm sm:px-5 lg:bottom-3">
				{message ? (
					<p
						role="alert"
						className="mb-3 rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive"
					>
						{message}
					</p>
				) : null}
				<div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-end">
					<Link href="/vitrine/livraison" className={studioButtonClassName({ variant: "outline-solid" })}>
						{canEdit ? "Annuler" : "Retour"}
					</Link>
					{canEdit ? (
						<Button type="button" onClick={() => void save()} disabled={pending || !changed}>
							{pending ? "Enregistrement…" : "Enregistrer"}
						</Button>
					) : null}
				</div>
			</div>
		</div>
	);
}
