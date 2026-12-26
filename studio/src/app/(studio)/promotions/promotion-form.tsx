"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Info, Sparkles } from "lucide-react";
import { formatMoney } from "@studio/lib/format";
import {
	KIND_LABELS,
	TARGET_LABELS,
	formatDiscount,
	type CodeScope,
	type PromotionKind,
	type TargetKind,
	type ValueType,
} from "@studio/lib/promotions/rules";
import { Button } from "@studio/ui/button";
import { FormField } from "@studio/ui/form-field";
import { Input } from "@studio/ui/input";
import { SelectField } from "@studio/ui/select-field";
import { useToast } from "@studio/ui/toast";
import { createPromotionAction, updatePromotionAction } from "./actions";

export type PromotionFormValues = {
	name: string;
	startsAt: string;
	endsAt: string;
	valueType: ValueType;
	value: string;
	targetKind: TargetKind;
	targetIds: string[];
	scope: CodeScope;
	codes: string;
	minSpent: string;
	minItems: string;
	usageLimit: string;
	oncePerCustomer: boolean;
	singleUse: boolean;
};

type Targets = {
	categories: { id: string; name: string }[];
	collections: { id: string; name: string }[];
	products: { id: string; name: string }[];
};

const textareaClass =
	"bg-surface flex min-h-24 w-full rounded-md border border-input px-3 py-2 font-mono text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50";

const newRequestId = () =>
	typeof crypto !== "undefined" && "randomUUID" in crypto
		? crypto.randomUUID()
		: `${Date.now()}-${Math.random().toString(36).slice(2)}`;

const HELP: Record<PromotionKind, string> = {
	articles:
		"Le prix réduit s'affiche sur la boutique (prix barré). Les cartes cadeaux ne sont jamais remisées. Si un article est concerné par plusieurs promotions, seule la plus avantageuse s'applique.",
	code: "La cliente saisit le code au moment de commander. Il s'ajoute aux promotions sur des articles et remplace une offre sur le panier : le nouveau total lui est montré avant qu'elle valide. Jamais utilisable pour acheter une carte cadeau. « Livraison offerte » ne s'applique pas aux livraisons sur devis.",
	panier:
		"Appliquée automatiquement dès que le panier atteint le montant minimum, sans code à saisir. Jamais sur un achat de carte cadeau. Si la cliente saisit un code promo, il remplace l'offre. Si plusieurs offres sont possibles, la plus avantageuse s'applique.",
};

export function PromotionForm({
	kind,
	mode,
	id,
	initial,
	targets,
	currency,
	limited,
}: {
	kind: PromotionKind;
	mode: "create" | "edit";
	id?: string;
	initial: PromotionFormValues;
	targets: Targets;
	currency: string;
	/** Live or ended: only the name, the end date and the use limit can change. */
	limited: boolean;
}) {
	const router = useRouter();
	const toast = useToast();
	const [values, setValues] = useState<PromotionFormValues>(initial);
	const [errors, setErrors] = useState<Record<string, string>>({});
	const [pending, setPending] = useState<null | "draft" | "activate" | "save">(null);
	const [requestId, setRequestId] = useState(newRequestId);
	const [filter, setFilter] = useState("");
	const [codeCount, setCodeCount] = useState("10");
	const set = <K extends keyof PromotionFormValues>(key: K, value: PromotionFormValues[K]) => {
		setValues((current) => ({ ...current, [key]: value }));
		setErrors((current) => {
			const next = { ...current };
			delete next[key];
			return next;
		});
	};
	const money = (amount: number) => formatMoney(amount, currency);
	const locked = limited && mode === "edit";
	const showTargets = kind === "articles" || (kind === "code" && values.scope === "articles");
	const visibleOptions = useMemo(() => {
		const options =
			values.targetKind === "categories"
				? targets.categories
				: values.targetKind === "collections"
					? targets.collections
					: values.targetKind === "produits"
						? targets.products
						: [];
		return options.filter((option) => option.name.toLowerCase().includes(filter.trim().toLowerCase()));
	}, [values.targetKind, targets, filter]);

	const summary = useMemo(() => {
		const value = Number(values.value.replace(",", "."));
		const discount =
			kind === "code" && values.scope === "livraison"
				? "la livraison offerte"
				: Number.isFinite(value) && value > 0
					? formatDiscount(values.valueType, value, money).replace("−", "")
					: "…";
		if (kind === "articles") {
			const where =
				values.targetKind === "tout"
					? "sur tous les articles (hors cartes cadeaux)"
					: `sur ${values.targetIds.length} ${values.targetKind === "categories" ? "catégorie(s)" : values.targetKind === "collections" ? "collection(s)" : "article(s)"}`;
			return `La cliente voit les prix baissés de ${discount} ${where}, avec le prix d'origine barré.`;
		}
		if (kind === "code") {
			const firstCode =
				values.codes
					.split(/[\n,;]+/)
					.map((code) => code.trim().toUpperCase())
					.find(Boolean) ?? "…";
			const min = values.minSpent ? ` dès ${money(Number(values.minSpent))} d'achats` : "";
			return `En saisissant ${firstCode}, la cliente obtient ${values.scope === "livraison" ? discount : `${discount} ${values.scope === "articles" ? "sur les articles choisis" : "sur sa commande"}`}${min}.`;
		}
		const min = values.minSpent ? money(Number(values.minSpent)) : "…";
		return `Dès ${min} d'articles dans le panier, la cliente obtient automatiquement ${discount} sur sa commande (« Offre : ${values.name || "…"} »).`;
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [values, kind, currency]);

	const generateCodes = () => {
		const prefix = (
			values.name
				.replace(/[^A-Za-z0-9]/g, "")
				.toUpperCase()
				.slice(0, 8) || "CODE"
		).replace(/^OFFRE/, "PROMO");
		const count = Math.min(100, Math.max(1, Math.floor(Number(codeCount) || 0)));
		if (!count) return;
		const codes = Array.from({ length: count }, () => {
			const bytes = crypto.getRandomValues(new Uint8Array(4));
			return `${prefix}-${Array.from(bytes, (b) => b.toString(16).padStart(2, "0"))
				.join("")
				.toUpperCase()}`;
		});
		set("codes", codes.join("\n"));
		set("singleUse", true);
	};

	const submit = async (action: "draft" | "activate" | "save") => {
		if (pending) return;
		setPending(action);
		try {
			const payload = { ...values };
			const result =
				mode === "create"
					? await createPromotionAction(kind, payload, action === "activate", requestId)
					: await updatePromotionAction(kind, id ?? "", payload, requestId);
			if (!result.ok) {
				setErrors(result.fieldErrors ?? {});
				setRequestId(newRequestId());
				toast(result.message, "error");
				return;
			}
			toast(result.message, "success");
			if (mode === "create" && result.id) router.push(`/promotions/${kind}/${encodeURIComponent(result.id)}`);
			else router.refresh();
		} catch {
			toast("La connexion a été interrompue. Rechargez la page pour vérifier avant de recommencer.", "error");
		} finally {
			setPending(null);
		}
	};

	const radio = (
		name: string,
		current: string,
		options: { value: string; label: string }[],
		onChange: (v: string) => void,
	) => (
		<div role="radiogroup" className="flex flex-wrap gap-2">
			{options.map((option) => (
				<label
					key={option.value}
					className={`flex cursor-pointer items-center gap-2 rounded-md border px-3 py-2 text-sm ${current === option.value ? "border-primary bg-accent/40" : "border-border"} ${locked ? "cursor-not-allowed opacity-60" : ""}`}
				>
					<input
						type="radio"
						name={name}
						value={option.value}
						checked={current === option.value}
						disabled={locked}
						onChange={() => onChange(option.value)}
					/>
					{option.label}
				</label>
			))}
		</div>
	);

	return (
		<form
			className="space-y-6"
			onSubmit={(event) => {
				event.preventDefault();
				void submit(mode === "create" ? "activate" : "save");
			}}
			noValidate
		>
			<p className="bg-surface flex items-start gap-2 rounded-lg border border-border p-3 text-sm text-muted-foreground">
				<Info className="mt-0.5 h-4 w-4 shrink-0 text-hibiscus" aria-hidden="true" />
				<span>{HELP[kind]}</span>
			</p>
			{locked ? (
				<p className="rounded-lg border border-warning/30 bg-warning/5 p-3 text-sm text-foreground">
					Cette promotion a déjà commencé : seuls le nom, la date de fin et la limite d&apos;utilisation
					peuvent changer. Pour modifier la réduction ou les articles, terminez-la puis dupliquez-la. Les
					commandes déjà passées gardent leur montant.
				</p>
			) : null}

			<FormField
				id="promotion-name"
				label={kind === "panier" ? "Nom de l'offre (vu par la cliente)" : "Nom"}
				hint={kind === "code" ? "Pour vous retrouver ; la cliente voit le code." : undefined}
				error={errors.name}
				required
			>
				<Input value={values.name} maxLength={80} onChange={(event) => set("name", event.target.value)} />
			</FormField>

			{kind === "code" ? (
				<fieldset className="space-y-2">
					<legend className="text-sm font-medium text-foreground">Le code offre</legend>
					{radio(
						"scope",
						values.scope,
						[
							{ value: "commande", label: "Une réduction sur la commande" },
							{ value: "articles", label: "Une réduction sur des articles" },
							{ value: "livraison", label: "La livraison offerte" },
						],
						(v) => set("scope", v as CodeScope),
					)}
				</fieldset>
			) : null}

			{kind !== "code" || values.scope !== "livraison" ? (
				<div className="grid gap-4 sm:grid-cols-2">
					<fieldset className="space-y-2">
						<legend className="text-sm font-medium text-foreground">Type de réduction</legend>
						{radio(
							"valueType",
							values.valueType,
							[
								{ value: "PERCENTAGE", label: "Pourcentage" },
								{ value: "FIXED", label: `Montant (${currency === "XOF" ? "F CFA" : currency})` },
							],
							(v) => set("valueType", v as ValueType),
						)}
					</fieldset>
					<FormField
						id="promotion-value"
						label={values.valueType === "PERCENTAGE" ? "Réduction (%)" : "Réduction (montant)"}
						error={errors.value}
						required
					>
						<Input
							inputMode="decimal"
							value={values.value}
							disabled={locked}
							onChange={(event) => set("value", event.target.value)}
						/>
					</FormField>
				</div>
			) : null}

			{kind === "code" ? (
				<div className="space-y-2">
					<FormField
						id="promotion-codes"
						label="Codes"
						hint="Un code par ligne : lettres, chiffres, tiret. Plusieurs codes partagent la même réduction."
						error={errors.codes}
						required
					>
						<textarea
							value={values.codes}
							disabled={locked}
							onChange={(event) => set("codes", event.target.value.toUpperCase())}
							className={textareaClass}
							rows={4}
							spellCheck={false}
						/>
					</FormField>
					{!locked ? (
						<div className="flex flex-wrap items-center gap-2">
							<Input
								type="number"
								min={1}
								max={100}
								value={codeCount}
								onChange={(event) => setCodeCount(event.target.value)}
								className="h-9 w-20"
								aria-label="Nombre de codes à générer"
							/>
							<Button type="button" variant="outline-solid" size="sm" onClick={generateCodes}>
								<Sparkles className="mr-1.5 h-4 w-4" aria-hidden="true" />
								Générer des codes à usage unique
							</Button>
						</div>
					) : null}
				</div>
			) : null}

			{showTargets ? (
				<fieldset className="space-y-3">
					<legend className="text-sm font-medium text-foreground">Articles concernés</legend>
					<SelectField
						id="promotion-target-kind"
						label="Articles concernés"
						value={values.targetKind}
						onValueChange={(v) => {
							set("targetKind", v as TargetKind);
							set("targetIds", []);
						}}
						options={(Object.keys(TARGET_LABELS) as TargetKind[])
							.filter((k) => kind === "articles" || k !== "tout")
							.map((k) => ({ value: k, label: TARGET_LABELS[k] }))}
					/>
					{values.targetKind !== "tout" ? (
						<div className="space-y-2">
							<Input
								placeholder="Filtrer la liste…"
								value={filter}
								onChange={(event) => setFilter(event.target.value)}
								disabled={locked}
								aria-label="Filtrer la liste"
							/>
							<ul
								className="max-h-56 space-y-1 overflow-y-auto rounded-md border border-border p-2"
								data-testid="promotion-targets"
							>
								{visibleOptions.map((option) => (
									<li key={option.id}>
										<label className="flex items-center gap-2 text-sm">
											<input
												type="checkbox"
												checked={values.targetIds.includes(option.id)}
												disabled={locked}
												onChange={(event) =>
													set(
														"targetIds",
														event.target.checked
															? [...values.targetIds, option.id]
															: values.targetIds.filter((x) => x !== option.id),
													)
												}
											/>
											{option.name}
										</label>
									</li>
								))}
								{visibleOptions.length === 0 ? (
									<li className="text-sm text-muted-foreground">Aucun élément.</li>
								) : null}
							</ul>
							{errors.target ? <p className="text-sm text-destructive">{errors.target}</p> : null}
							<p className="text-xs text-muted-foreground">{values.targetIds.length} sélectionné(s)</p>
						</div>
					) : null}
				</fieldset>
			) : null}

			{kind !== "articles" ? (
				<div className="grid gap-4 sm:grid-cols-3">
					<FormField
						id="promotion-min-spent"
						label={kind === "panier" ? "Panier minimum" : "Achat minimum (facultatif)"}
						hint="Montant des articles, avant livraison."
						error={errors.minSpent}
						required={kind === "panier"}
					>
						<Input
							inputMode="numeric"
							value={values.minSpent}
							disabled={locked}
							onChange={(event) => set("minSpent", event.target.value)}
						/>
					</FormField>
					{kind === "code" ? (
						<FormField id="promotion-min-items" label="Nombre d'articles minimum" error={errors.minItems}>
							<Input
								inputMode="numeric"
								value={values.minItems}
								disabled={locked}
								onChange={(event) => set("minItems", event.target.value)}
							/>
						</FormField>
					) : null}
					<FormField
						id="promotion-usage-limit"
						label="Utilisations au total (facultatif)"
						hint="Vide : sans limite."
						error={errors.usageLimit}
					>
						<Input
							inputMode="numeric"
							value={values.usageLimit}
							onChange={(event) => set("usageLimit", event.target.value)}
						/>
					</FormField>
				</div>
			) : null}

			{kind === "code" ? (
				<div className="space-y-2 text-sm">
					<label className="flex items-start gap-2">
						<input
							type="checkbox"
							className="mt-0.5 h-4 w-4"
							checked={values.oncePerCustomer}
							disabled={locked}
							onChange={(event) => set("oncePerCustomer", event.target.checked)}
						/>
						<span>Une seule fois par cliente (reconnue à son adresse e-mail)</span>
					</label>
					<label className="flex items-start gap-2">
						<input
							type="checkbox"
							className="mt-0.5 h-4 w-4"
							checked={values.singleUse}
							disabled={locked}
							onChange={(event) => set("singleUse", event.target.checked)}
						/>
						<span>Chaque code ne sert qu&apos;une fois</span>
					</label>
				</div>
			) : null}

			<div className="grid gap-4 sm:grid-cols-2">
				<FormField
					id="promotion-starts"
					label="Début"
					hint="Heure de Dakar. Vide : dès l'activation."
					error={errors.startsAt}
				>
					<Input
						type="datetime-local"
						value={values.startsAt}
						disabled={locked}
						onChange={(event) => set("startsAt", event.target.value)}
					/>
				</FormField>
				<FormField
					id="promotion-ends"
					label="Fin (facultatif)"
					hint="Vide : jusqu'à ce que vous la terminiez."
					error={errors.endsAt}
				>
					<Input
						type="datetime-local"
						value={values.endsAt}
						onChange={(event) => set("endsAt", event.target.value)}
					/>
				</FormField>
			</div>

			<div
				className="rounded-lg border border-petal/60 bg-rose-mist p-3 text-sm text-foreground"
				data-testid="promotion-summary"
			>
				<p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
					Ce que verra la cliente
				</p>
				<p className="mt-1">{summary}</p>
			</div>

			<div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
				{mode === "create" ? (
					<>
						<Button
							type="button"
							variant="outline-solid"
							disabled={Boolean(pending)}
							onClick={() => void submit("draft")}
						>
							{pending === "draft" ? "Enregistrement…" : "Enregistrer le brouillon"}
						</Button>
						<Button type="submit" disabled={Boolean(pending)}>
							{pending === "activate"
								? "Enregistrement…"
								: `Programmer ${kind === "code" ? "le code" : kind === "panier" ? "l'offre" : "la promotion"}`}
						</Button>
					</>
				) : (
					<Button type="submit" disabled={Boolean(pending)}>
						{pending === "save" ? "Enregistrement…" : "Enregistrer les modifications"}
					</Button>
				)}
			</div>
			<p className="sr-only">{KIND_LABELS[kind]}</p>
		</form>
	);
}
