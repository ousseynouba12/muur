"use client";

import { useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button, studioButtonClassName } from "@studio/ui/button";
import { CardSection } from "@studio/ui/card";
import { FormField } from "@studio/ui/form-field";
import { Input } from "@studio/ui/input";
import { SelectField } from "@studio/ui/select-field";
import { useToast } from "@studio/ui/toast";
import { formatMoney } from "@studio/lib/format";
import { DELIVERY_LIMITS, formatDeliveryDelayFr, type AreaErrors } from "@/lib/merchant-settings/delivery";
import { createAreaAction, updateAreaAction } from "./actions";
import type { CountryOption } from "./countries";

const TEXTAREA =
	"bg-surface w-full rounded-md border border-input px-3 py-2 text-sm leading-relaxed text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

export type AreaDraft = {
	name: string;
	/** « Tarif fixe » or « Tarif sur devis » (fixed once the area exists). */
	pricing: "fixed" | "quote";
	/** National (destinations) or international (whole countries); fixed once the area exists. */
	scope: "local" | "international";
	countries: string[];
	acceptOthers: boolean;
	destinations: string;
	fee: string;
	freeFromEnabled: boolean;
	freeFrom: string;
	minDays: string;
	maxDays: string;
	active: boolean;
};

export const EMPTY_AREA_DRAFT: AreaDraft = {
	name: "",
	pricing: "fixed",
	scope: "local",
	countries: [],
	acceptOthers: false,
	destinations: "",
	fee: "",
	freeFromEnabled: false,
	freeFrom: "",
	minDays: "",
	maxDays: "",
	active: true,
};

const PRESETS: { value: string; label: string; min: number; max: number }[] = [
	{ value: "0-0", label: "Le jour même", min: 0, max: 0 },
	{ value: "0-1", label: "Le jour même ou le lendemain", min: 0, max: 1 },
	{ value: "1-1", label: "Le lendemain", min: 1, max: 1 },
	{ value: "2-3", label: "2 à 3 jours", min: 2, max: 3 },
	{ value: "3-5", label: "3 à 5 jours", min: 3, max: 5 },
];
const CUSTOM = "custom";
/** Quote areas only: no estimated delay (sent with the fee). */
const NO_DELAY = "none";

const newRequestId = () =>
	typeof crypto !== "undefined" && "randomUUID" in crypto
		? crypto.randomUUID()
		: `${Date.now()}-${Math.random().toString(36).slice(2)}`;

const lines = (value: string) =>
	value
		.split(/\n|,|;/)
		.map((line) => line.replace(/\s+/g, " ").trim())
		.filter(Boolean);

const fold = (value: string) => value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();

function Choice<T extends string>({
	name,
	value,
	options,
	onChange,
	testId,
}: {
	name: string;
	value: T;
	options: readonly (readonly [T, string, string])[];
	onChange: (value: T) => void;
	testId: string;
}) {
	return (
		<div className="grid gap-2 sm:grid-cols-2" data-testid={testId}>
			{options.map(([option, label, hint]) => (
				<label
					key={option}
					className={`flex cursor-pointer items-start gap-2.5 rounded-lg border p-3 text-sm ${value === option ? "border-primary bg-accent/40" : "border-border"}`}
				>
					<input
						type="radio"
						name={name}
						value={option}
						checked={value === option}
						onChange={() => onChange(option)}
						className="mt-0.5 h-4 w-4 accent-[var(--color-primary)]"
					/>
					<span>
						<span className="block font-medium text-foreground">{label}</span>
						<span className="block text-muted-foreground">{hint}</span>
					</span>
				</label>
			))}
		</div>
	);
}

function Fixed({ children }: { children: ReactNode }) {
	return <p className="text-xs text-muted-foreground">{children}</p>;
}

/**
 * Create or edit one delivery area: name, destinations (localities in the shop's country, or
 * whole foreign countries), pricing (fixed fee with optional free delivery, or on request), delay.
 */
export function AreaEditor({
	areaId,
	initial,
	rev,
	currency,
	canEdit,
	countries: allCountries,
}: {
	areaId: string | null;
	initial: AreaDraft;
	rev: string;
	currency: string;
	canEdit: boolean;
	/** Foreign countries offered, named on the server (identical server and browser render). */
	countries: CountryOption[];
}) {
	const router = useRouter();
	const toast = useToast();
	const [draft, setDraft] = useState(initial);
	const [errors, setErrors] = useState<AreaErrors>({});
	const [message, setMessage] = useState<string | null>(null);
	const [pending, setPending] = useState(false);
	const presetOf = (d: AreaDraft) =>
		PRESETS.find((p) => String(p.min) === d.minDays && String(p.max) === d.maxDays)?.value;
	const [preset, setPreset] = useState(
		presetOf(initial) ??
			(initial.minDays === "" ? (initial.pricing === "quote" && areaId ? NO_DELAY : "") : CUSTOM),
	);
	const set = <K extends keyof AreaDraft>(key: K, value: AreaDraft[K]) =>
		setDraft((d) => ({ ...d, [key]: value }));
	const destinations = useMemo(() => lines(draft.destinations), [draft.destinations]);
	const changed = JSON.stringify(draft) !== JSON.stringify(initial);
	const quote = draft.pricing === "quote";
	const international = draft.scope === "international";
	const editing = areaId !== null;

	const [countrySearch, setCountrySearch] = useState("");
	const shownCountries = useMemo(() => {
		const wanted = fold(countrySearch);
		return wanted ? allCountries.filter((c) => fold(`${c.name} ${c.code}`).includes(wanted)) : allCountries;
	}, [allCountries, countrySearch]);
	const nameOf = (code: string) => allCountries.find((c) => c.code === code)?.name ?? code;
	const toggleCountry = (code: string, on: boolean) =>
		setDraft((d) => ({
			...d,
			countries: on ? [...new Set([...d.countries, code])] : d.countries.filter((c) => c !== code),
		}));

	function choosePreset(value: string) {
		setPreset(value);
		if (value === NO_DELAY) {
			setDraft((d) => ({ ...d, minDays: "", maxDays: "" }));
			return;
		}
		const found = PRESETS.find((p) => p.value === value);
		if (found) setDraft((d) => ({ ...d, minDays: String(found.min), maxDays: String(found.max) }));
	}

	async function save() {
		setPending(true);
		setMessage(null);
		try {
			const value = {
				name: draft.name,
				pricing: draft.pricing,
				countries: international ? draft.countries : [],
				international,
				acceptOthers: quote && !international && draft.acceptOthers,
				destinations: international ? [] : destinations,
				fee: quote ? "0" : draft.fee,
				freeFrom: !quote && draft.freeFromEnabled ? draft.freeFrom : null,
				minDays: draft.minDays,
				maxDays: draft.maxDays,
				active: draft.active,
			};
			const result = areaId
				? await updateAreaAction({ id: areaId, value, rev, requestId: newRequestId() })
				: await createAreaAction({ value, rev, requestId: newRequestId() });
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

	const feeNumber = Number(draft.fee.replace(/\s/g, ""));
	const delay = formatDeliveryDelayFr({
		min: draft.minDays === "" ? null : Number(draft.minDays),
		max: draft.maxDays === "" ? null : Number(draft.maxDays),
	});
	const money = currency === "XOF" ? "F CFA" : currency;

	return (
		<div className="max-w-2xl space-y-6">
			<fieldset disabled={!canEdit || pending} className="min-w-0 space-y-6">
				<CardSection title="Zone" description="Le nom est affiché à la caisse, avec les frais et le délai.">
					<div className="space-y-5">
						<FormField
							id="area-name"
							label="Nom de la zone"
							required
							hint="Par exemple « Dakar centre » ou « Livraison internationale »."
							error={errors.name}
						>
							<Input
								value={draft.name}
								maxLength={DELIVERY_LIMITS.areaName}
								onChange={(event) => set("name", event.target.value)}
								className="h-10"
								autoComplete="off"
							/>
						</FormField>

						<fieldset className="space-y-2" disabled={editing}>
							<legend className="mb-2 text-sm font-medium text-foreground">Destinations</legend>
							<Choice
								name="area-scope"
								testId="area-scope"
								value={draft.scope}
								onChange={(value) => set("scope", value)}
								options={[
									["local", "Dans le pays de la boutique", "Quartiers, villes ou localités"],
									["international", "À l'international", "Pays entiers"],
								]}
							/>
							{editing ? (
								<Fixed>Fixé à la création de la zone : créez une autre zone pour changer.</Fixed>
							) : null}
						</fieldset>

						{international ? (
							<div className="space-y-2">
								<FormField
									id="area-country-search"
									label="Pays desservis"
									required
									hint="Cochez chaque pays où vous acceptez de livrer. Aucun pays n'est ajouté automatiquement."
									error={errors.countries}
								>
									<Input
										value={countrySearch}
										onChange={(event) => setCountrySearch(event.target.value)}
										placeholder="Rechercher un pays"
										className="h-10"
										autoComplete="off"
									/>
								</FormField>
								<p className="text-sm text-foreground" data-testid="country-selection">
									{draft.countries.length === 0
										? "Aucun pays choisi."
										: `${draft.countries.length} pays : ${draft.countries.map(nameOf).join(", ")}`}
								</p>
								<div
									className="max-h-56 overflow-y-auto rounded-md border border-border p-2"
									data-testid="country-list"
								>
									{shownCountries.map((country) => (
										<label
											key={country.code}
											className="flex cursor-pointer items-center gap-2.5 rounded px-2 py-1.5 text-sm hover:bg-accent/40"
										>
											<input
												type="checkbox"
												value={country.code}
												checked={draft.countries.includes(country.code)}
												onChange={(event) => toggleCountry(country.code, event.target.checked)}
												className="h-4 w-4 accent-[var(--color-primary)]"
											/>
											{country.name}
										</label>
									))}
								</div>
							</div>
						) : (
							<>
								<FormField
									id="area-destinations"
									label="Destinations desservies"
									required={!(quote && draft.acceptOthers)}
									hint="Un quartier, une ville ou une localité par ligne : la cliente choisit dans cette liste à la caisse. Une destination ne peut appartenir qu'à une seule zone."
									error={errors.destinations}
								>
									<textarea
										rows={6}
										value={draft.destinations}
										onChange={(event) => set("destinations", event.target.value)}
										className={TEXTAREA}
									/>
								</FormField>
								<p className="-mt-3 text-xs text-muted-foreground" data-testid="destination-count">
									{destinations.length} destination{destinations.length > 1 ? "s" : ""}
								</p>
							</>
						)}
					</div>
				</CardSection>

				<CardSection title="Tarif et délai" description="Ces frais s'ajoutent au total de la commande.">
					<div className="space-y-5">
						<fieldset className="space-y-2" disabled={editing}>
							<legend className="mb-2 text-sm font-medium text-foreground">Tarif</legend>
							<Choice
								name="area-pricing"
								testId="area-pricing"
								value={draft.pricing}
								onChange={(value) => {
									setDraft((d) => ({ ...d, pricing: value }));
									if (value === "fixed" && preset === NO_DELAY) setPreset("");
								}}
								options={[
									["fixed", "Tarif fixe", "Les mêmes frais pour chaque commande"],
									["quote", "Tarif sur devis", "Frais fixés commande par commande, après accord"],
								]}
							/>
							{editing ? (
								<Fixed>Fixé à la création de la zone : les commandes déjà passées gardent leur sens.</Fixed>
							) : null}
						</fieldset>

						{quote ? (
							<>
								<p className="rounded-md bg-accent/50 p-3 text-sm text-foreground">
									À la caisse : « Frais de livraison à confirmer ». La cliente envoie une demande sans payer ;
									vous fixez les frais dans la commande après accord sur WhatsApp, puis Studio lui envoie les
									instructions de règlement.
								</p>
								{!international ? (
									<label className="flex items-start gap-3 text-sm text-foreground">
										<input
											type="checkbox"
											name="area-accept-others"
											checked={draft.acceptOthers}
											onChange={(event) => set("acceptOthers", event.target.checked)}
											className="mt-0.5 h-4 w-4 accent-[var(--color-primary)]"
										/>
										<span>
											Accepter aussi les demandes pour des localités absentes de la liste
											<span className="block text-muted-foreground">
												La cliente saisit sa localité. Une destination desservie par une autre zone reste
												proposée avec celle-ci. Désactivé par défaut.
											</span>
											{errors.acceptOthers ? (
												<span className="block text-destructive">{errors.acceptOthers}</span>
											) : null}
										</span>
									</label>
								) : null}
							</>
						) : (
							<>
								<FormField
									id="area-fee"
									label={`Frais de livraison (${money})`}
									required
									hint="Montant fixe. 0 pour une livraison gratuite."
									error={errors.fee}
								>
									<Input
										value={draft.fee}
										inputMode="numeric"
										onChange={(event) => set("fee", event.target.value)}
										className="h-10 max-w-48"
										autoComplete="off"
									/>
								</FormField>
								<label className="flex items-start gap-3 text-sm text-foreground">
									<input
										type="checkbox"
										checked={draft.freeFromEnabled}
										onChange={(event) => set("freeFromEnabled", event.target.checked)}
										className="mt-0.5 h-4 w-4 accent-[var(--color-primary)]"
									/>
									<span>Offrir la livraison à partir d&apos;un montant d&apos;achat</span>
								</label>
								{draft.freeFromEnabled ? (
									<FormField
										id="area-free-from"
										label={`Livraison offerte dès (${money})`}
										required
										hint="Montant des articles après réductions, hors frais de livraison. Une carte cadeau ne change pas ce montant."
										error={errors.freeFrom}
									>
										<Input
											value={draft.freeFrom}
											inputMode="numeric"
											onChange={(event) => set("freeFrom", event.target.value)}
											className="h-10 max-w-48"
											autoComplete="off"
										/>
									</FormField>
								) : null}
							</>
						)}

						<div className="space-y-1.5">
							<label htmlFor="area-delay" className="text-sm font-medium text-foreground">
								Délai de livraison estimé {quote ? null : <span className="text-destructive">*</span>}
							</label>
							<SelectField
								id="area-delay"
								label="Délai de livraison estimé"
								options={[
									...(quote ? [{ value: NO_DELAY, label: "Communiqué avec les frais" }] : []),
									...PRESETS.map(({ value, label }) => ({ value, label })),
									{ value: CUSTOM, label: "Autre délai…" },
								]}
								value={preset}
								onValueChange={choosePreset}
								placeholder="Choisissez un délai"
								invalid={Boolean(errors.days)}
							/>
							{errors.days ? <p className="text-sm text-destructive">{errors.days}</p> : null}
						</div>
						{preset === CUSTOM ? (
							<div className="grid max-w-sm grid-cols-2 gap-3">
								<FormField id="area-min-days" label="De (jours)">
									<Input
										value={draft.minDays}
										inputMode="numeric"
										onChange={(event) => set("minDays", event.target.value)}
										className="h-10"
									/>
								</FormField>
								<FormField id="area-max-days" label="À (jours)">
									<Input
										value={draft.maxDays}
										inputMode="numeric"
										onChange={(event) => set("maxDays", event.target.value)}
										className="h-10"
									/>
								</FormField>
							</div>
						) : null}
						<label className="flex items-start gap-3 text-sm text-foreground">
							<input
								type="checkbox"
								checked={draft.active}
								onChange={(event) => set("active", event.target.checked)}
								className="mt-0.5 h-4 w-4 accent-[var(--color-primary)]"
							/>
							<span>
								Proposer cette zone à la caisse
								<span className="block text-muted-foreground">
									Décochez pour la préparer sans la proposer encore.
								</span>
							</span>
						</label>
					</div>
				</CardSection>

				<CardSection title="À la caisse" description="Ce que verront vos clientes et clients de cette zone.">
					<div className="rounded-lg border border-border p-4 text-sm" data-testid="area-preview">
						<div className="flex items-start justify-between gap-3">
							<span>
								<span className="block font-medium text-foreground">
									{draft.name.trim() || "Nom de la zone"}
								</span>
								{delay ? <span className="block text-muted-foreground">{delay}</span> : null}
								{quote ? (
									<span className="block text-muted-foreground">
										Nous vous communiquerons les frais de livraison sur WhatsApp, avant tout paiement.
									</span>
								) : null}
							</span>
							<span className="whitespace-nowrap font-medium text-foreground">
								{quote
									? "Frais à confirmer"
									: Number.isInteger(feeNumber) && draft.fee.trim() !== ""
										? feeNumber === 0
											? "Gratuit"
											: formatMoney(feeNumber, currency)
										: "—"}
							</span>
						</div>
						{!quote && draft.freeFromEnabled && draft.freeFrom.trim() ? (
							<p className="mt-2 text-muted-foreground">
								Gratuit dès {formatMoney(Number(draft.freeFrom.replace(/\s/g, "")) || 0, currency)}{" "}
								d&apos;articles.
							</p>
						) : null}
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
						<Button
							type="button"
							onClick={() => void save()}
							disabled={pending || (!changed && areaId !== null)}
						>
							{pending ? "Enregistrement…" : areaId ? "Enregistrer" : "Créer la zone"}
						</Button>
					) : null}
				</div>
			</div>
		</div>
	);
}
