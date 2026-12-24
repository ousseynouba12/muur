"use client";

import { useRef, useState } from "react";
import { Info, Loader2, Search } from "lucide-react";
import { Button } from "@studio/ui/button";
import { CardSection } from "@studio/ui/card";
import { Input } from "@studio/ui/input";
import { LIMITS } from "@/lib/merchant-settings/storefront";
import { cn } from "@/lib/utils";
import { AVAILABILITY, formatRange } from "@studio/lib/vitrine/format";
import { saveFeaturedProductsAction, searchProductsAction } from "../actions";
import { ReadOnlyNotice, SaveBar, useVitrineEditor } from "../editor-kit";
import { RailPreview } from "../previews";
import { SelectionList, Thumb, type SelectionItem } from "./selection";

export type ProductChoice = {
	id: string;
	name: string;
	image: string | null;
	price: string | null;
	problem: string | null;
};

type Draft = { mode: "automatic" | "manual"; productIds: string[] };

export function ProductsEditor({
	initial,
	rev,
	known,
	automatic,
	heading,
	canEdit,
	problems,
}: {
	initial: Draft;
	rev: string;
	/** Saved picks resolved on the server (name, photo, price, availability). */
	known: ProductChoice[];
	/** What automatic mode shows right now. */
	automatic: ProductChoice[];
	heading: string;
	canEdit: boolean;
	problems: Record<string, string>;
}) {
	const editor = useVitrineEditor<Draft>(initial, rev);
	const { draft, setDraft, errors } = editor;
	const [catalog, setCatalog] = useState<Map<string, ProductChoice>>(
		() => new Map(known.map((product) => [product.id, product])),
	);
	const [results, setResults] = useState<ProductChoice[] | null>(null);
	const [query, setQuery] = useState("");
	const [searching, setSearching] = useState(false);
	const [searchError, setSearchError] = useState<string | null>(null);
	const latest = useRef(0);

	const selected: SelectionItem[] = draft.productIds.map((id) => {
		const product = catalog.get(id);
		return product
			? { id, name: product.name, image: product.image, detail: product.price, problem: product.problem }
			: { id, name: "Création introuvable", image: null, problem: problems[id] ?? "Introuvable" };
	});
	const full = draft.productIds.length >= LIMITS.featuredProducts;

	async function search(event?: React.FormEvent) {
		event?.preventDefault();
		const ticket = ++latest.current;
		setSearching(true);
		setSearchError(null);
		const result = await searchProductsAction(query).catch(() => ({
			ok: false as const,
			message: "La recherche a échoué. Réessayez.",
		}));
		if (ticket !== latest.current) return;
		setSearching(false);
		if (!result.ok) return setSearchError(result.message);
		const found = result.products.map((product) => ({
			id: product.id,
			name: product.name,
			image: product.image,
			price: product.price ? formatRange(product.price) : null,
			problem:
				product.availability === "available" ? null : (AVAILABILITY[product.availability] ?? "Non visible"),
		}));
		setResults(found);
		setCatalog(
			(previous) => new Map([...previous, ...found.map((product) => [product.id, product] as const)]),
		);
	}

	const toggle = (product: ProductChoice, checked: boolean) =>
		setDraft({
			...draft,
			productIds: checked
				? [...draft.productIds, product.id]
				: draft.productIds.filter((id) => id !== product.id),
		});

	const save = () =>
		void editor.save((input) =>
			saveFeaturedProductsAction({ value: input.value, rev: input.token, requestId: input.requestId }),
		);

	const preview =
		draft.mode === "automatic"
			? automatic.map((product) => ({
					id: product.id,
					name: product.name,
					image: product.image,
					detail: product.price,
				}))
			: selected
					.filter((item) => !item.problem)
					.map((item) => ({ id: item.id, name: item.name, image: item.image, detail: item.detail }));

	return (
		<div className="space-y-6">
			{!canEdit ? (
				<ReadOnlyNotice>Votre compte peut consulter cette section, mais pas la modifier.</ReadOnlyNotice>
			) : null}
			<fieldset disabled={!canEdit || editor.pending} className="min-w-0 space-y-6">
				<CardSection title="Mode">
					<div role="radiogroup" aria-label="Mode de sélection" className="grid gap-3 sm:grid-cols-2">
						{(
							[
								[
									"automatic",
									"Mode automatique",
									"Les 8 dernières créations publiées, par date de création.",
								],
								["manual", "Mode manuel", "Jusqu'à 8 créations choisies par vous, dans votre ordre."],
							] as const
						).map(([mode, title, text]) => (
							<label
								key={mode}
								className={cn(
									"flex cursor-pointer items-start gap-3 rounded-md border p-4",
									draft.mode === mode ? "border-primary bg-accent/40" : "border-border",
								)}
							>
								<input
									type="radio"
									name="mode"
									value={mode}
									checked={draft.mode === mode}
									onChange={() => setDraft({ ...draft, mode })}
									className="mt-1 h-4 w-4 accent-primary"
								/>
								<span>
									<span className="block text-sm font-medium text-foreground">{title}</span>
									<span className="block text-sm text-muted-foreground">{text}</span>
								</span>
							</label>
						))}
					</div>
					{draft.mode === "automatic" && draft.productIds.length > 0 ? (
						<p className="mt-3 flex items-start gap-2 text-sm text-muted-foreground">
							<Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
							Votre sélection manuelle ({draft.productIds.length} création
							{draft.productIds.length > 1 ? "s" : ""}) est conservée : repassez en mode manuel pour la
							retrouver.
						</p>
					) : null}
				</CardSection>

				{draft.mode === "manual" ? (
					<div className="grid gap-6 lg:grid-cols-2 [&>*]:min-w-0">
						<CardSection
							title="Votre sélection"
							description={`${draft.productIds.length} création${draft.productIds.length > 1 ? "s" : ""} sur ${LIMITS.featuredProducts} · dans l'ordre d'affichage`}
						>
							{selected.length > 0 ? (
								<SelectionList
									items={selected}
									noun="création"
									onChange={(productIds) => setDraft({ ...draft, productIds })}
								/>
							) : (
								<p className="rounded-md border border-dashed border-border p-4 text-sm text-muted-foreground">
									Aucune création : la section « {heading} » sera masquée sur la boutique.
								</p>
							)}
							{errors.selection ? (
								<p role="alert" className="mt-3 text-sm text-destructive">
									{errors.selection}
								</p>
							) : null}
							{selected.some((item) => item.problem) ? (
								<p className="mt-3 text-sm text-muted-foreground">
									Les créations signalées ne s&apos;affichent pas sur la boutique (elles ne sont pas
									remplacées automatiquement). Retirez-les ou remplacez-les.
								</p>
							) : null}
						</CardSection>
						<CardSection
							title="Ajouter des créations"
							description="Recherchez par nom, puis cochez les créations à mettre en avant."
						>
							<form onSubmit={search} className="flex gap-2">
								<div className="relative flex-1">
									<Search
										className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
										aria-hidden="true"
									/>
									<Input
										type="search"
										aria-label="Rechercher une création"
										placeholder="Nom de la création"
										value={query}
										onChange={(event) => setQuery(event.target.value)}
										className="h-10 pl-9"
									/>
								</div>
								<Button type="submit" variant="outline-solid" disabled={searching}>
									{searching ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
									Rechercher
								</Button>
							</form>
							{full ? (
								<p className="mt-3 text-sm text-muted-foreground">
									8 créations au maximum : retirez-en une pour en ajouter une autre.
								</p>
							) : null}
							{searchError ? (
								<p role="alert" className="mt-3 text-sm text-destructive">
									{searchError}
								</p>
							) : null}
							{results ? (
								<ul
									className="mt-3 max-h-[28rem] divide-y divide-border overflow-y-auto rounded-md border border-border"
									aria-live="polite"
								>
									{results.length === 0 ? (
										<li className="p-4 text-sm text-muted-foreground">Aucune création trouvée.</li>
									) : (
										results.map((product) => {
											const checked = draft.productIds.includes(product.id);
											const blocked = !checked && (full || product.problem !== null);
											return (
												<li key={product.id}>
													<label
														className={cn(
															"flex items-center gap-3 p-3",
															blocked ? "opacity-60" : "cursor-pointer",
														)}
													>
														<input
															type="checkbox"
															checked={checked}
															disabled={blocked}
															onChange={(event) => toggle(product, event.target.checked)}
															className="h-4 w-4 accent-primary"
														/>
														<Thumb src={product.image} />
														<span className="min-w-0 flex-1">
															<span className="block truncate text-sm text-foreground">{product.name}</span>
															<span className="block text-xs text-muted-foreground">
																{product.problem ?? product.price ?? "Prix non défini"}
															</span>
														</span>
													</label>
												</li>
											);
										})
									)}
								</ul>
							) : (
								<p className="mt-3 text-sm text-muted-foreground">
									Lancez une recherche (vide = les plus récentes).
								</p>
							)}
						</CardSection>
					</div>
				) : null}
			</fieldset>
			<CardSection
				title="Aperçu"
				description={
					draft.mode === "automatic"
						? "Mode automatique : ce que la boutique affiche aujourd'hui (non publié avant « Enregistrer »)."
						: "Non publié : la boutique change seulement après « Enregistrer »."
				}
			>
				<RailPreview heading={heading} aspect="product" cards={preview} />
			</CardSection>
			<SaveBar editor={editor} onSave={save} canEdit={canEdit} />
		</div>
	);
}
