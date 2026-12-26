"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, Gift } from "lucide-react";
import { Button } from "@studio/ui/button";
import { Card } from "@studio/ui/card";
import { FormField } from "@studio/ui/form-field";
import { Input } from "@studio/ui/input";
import { useToast } from "@studio/ui/toast";
import { saveFreeDeliveryAction } from "./actions";

const newRequestId = () =>
	typeof crypto !== "undefined" && "randomUUID" in crypto
		? crypto.randomUUID()
		: `${Date.now()}-${Math.random().toString(36).slice(2)}`;

const fcfa = (amount: number) => `${new Intl.NumberFormat("fr-FR").format(amount)} F CFA`;

/**
 * « Livraison offerte partout au Sénégal »: one national threshold on the original amount of the
 * articles (before promotions, codes, offers and gift cards). Below it, each zone keeps its own fee;
 * international delivery is not concerned.
 */
export function FreeDeliveryCard({
	enabled,
	threshold,
	issues,
	legacy,
	rev,
	canEdit,
}: {
	enabled: boolean;
	threshold: number | null;
	/** What Saleor is missing (the policy stays off until fixed). */
	issues: { name: string; message: string }[];
	/** Zones still carrying their own (Phase 7B) threshold. */
	legacy: { name: string; freeFrom: number }[];
	rev: string;
	canEdit: boolean;
}) {
	const router = useRouter();
	const toast = useToast();
	const [on, setOn] = useState(enabled);
	const [amount, setAmount] = useState(threshold === null ? "" : String(threshold));
	const [error, setError] = useState<string | null>(null);
	const [message, setMessage] = useState<string | null>(null);
	const [pending, setPending] = useState(false);
	const parsed = /^\d+$/.test(amount.trim()) ? Number(amount.trim()) : null;
	const changed = on !== enabled || (on && parsed !== threshold);

	async function save() {
		setPending(true);
		setError(null);
		setMessage(null);
		try {
			const result = await saveFreeDeliveryAction({
				value: { enabled: on, threshold: parsed },
				rev,
				requestId: newRequestId(),
			});
			if (result.ok) {
				toast(result.message, "success");
				router.refresh();
				return;
			}
			const fields = (result.fieldErrors ?? {}) as Record<string, string | undefined>;
			setError(fields.freeFrom ?? null);
			setMessage(result.message);
		} catch {
			setMessage("La connexion a été interrompue. Rechargez la page pour vérifier ce qui est enregistré.");
		} finally {
			setPending(false);
		}
	}

	return (
		<Card className="mb-6 p-5 sm:p-6" data-testid="free-delivery-card">
			<h2 className="flex items-center gap-2 text-base font-semibold text-foreground">
				<Gift className="h-4 w-4" aria-hidden="true" />
				Livraison offerte partout au Sénégal
			</h2>
			<p className="mt-1 text-sm text-muted-foreground" data-testid="free-delivery-status">
				{enabled && threshold !== null
					? `Active dès ${fcfa(threshold)}.`
					: "Désactivée : chaque zone applique ses frais."}
			</p>
			<fieldset disabled={!canEdit || pending} className="mt-4 min-w-0 space-y-4">
				<div className="flex items-start justify-between gap-4">
					<span className="min-w-0 text-sm">
						<span className="block font-medium text-foreground" id="free-delivery-enabled-label">
							Offrir la livraison à partir d&apos;un montant
						</span>
						<span className="block text-muted-foreground">
							Prix d&apos;origine des articles, hors cartes cadeaux. Hors international.
						</span>
					</span>
					<button
						id="free-delivery-enabled"
						type="button"
						role="switch"
						aria-checked={on}
						aria-labelledby="free-delivery-enabled-label"
						onClick={() => setOn((value) => !value)}
						className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:opacity-50 ${on ? "bg-primary" : "bg-muted"}`}
					>
						<span
							className={`inline-block h-5 w-5 rounded-full bg-card shadow-sm transition-transform ${on ? "translate-x-5" : "translate-x-0.5"}`}
						/>
					</button>
				</div>
				{on ? (
					<FormField
						id="free-delivery-threshold"
						label="Montant minimum d'achat (F CFA)"
						required
						hint="Par exemple 25000."
						error={error ?? undefined}
					>
						<Input
							inputMode="numeric"
							value={amount}
							onChange={(event) => setAmount(event.target.value.replace(/[^\d]/g, ""))}
							className="h-10 max-w-xs"
							autoComplete="off"
						/>
					</FormField>
				) : null}
				{on && parsed !== null ? (
					<p className="text-sm text-muted-foreground" data-testid="free-delivery-preview">
						En boutique : « Livraison offerte partout au Sénégal dès {fcfa(parsed)} ».
					</p>
				) : null}
				{legacy.length > 0 ? (
					<p className="text-sm text-muted-foreground">
						{legacy.map((zone) => `« ${zone.name} » (offerte dès ${fcfa(zone.freeFrom)})`).join(", ")} :{" "}
						{legacy.length === 1 ? "ce seuil de zone sera remplacé" : "ces seuils de zone seront remplacés"}{" "}
						par le montant national à l&apos;enregistrement.
					</p>
				) : null}
				{enabled && issues.length > 0 ? (
					<div className="flex items-start gap-2.5 rounded-lg border border-warning/30 bg-warning/5 p-3 text-sm text-foreground">
						<AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
						<p>
							À corriger : {issues.map((issue) => `« ${issue.name} » — ${issue.message}`).join(" ")}{" "}
							Enregistrez à nouveau pour réparer.
						</p>
					</div>
				) : null}
				{message ? (
					<p role="alert" className="text-sm text-destructive">
						{message}
					</p>
				) : null}
				{canEdit ? (
					<Button type="button" onClick={save} disabled={pending || (!changed && issues.length === 0)}>
						{pending ? "Enregistrement…" : "Enregistrer"}
					</Button>
				) : null}
			</fieldset>
		</Card>
	);
}
