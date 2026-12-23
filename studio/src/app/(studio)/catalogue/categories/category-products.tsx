"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRightLeft, ImageOff, Package } from "lucide-react";
import type { CategoryPathOption } from "@studio/lib/categories/rules";
import { plural } from "@studio/lib/format";
import { PUBLICATION_STATUSES } from "@studio/lib/products/rules";
import type { ProductRow } from "@studio/lib/services/products";
import { Button } from "@studio/ui/button";
import { EmptyState } from "@studio/ui/empty-state";
import { FormDialog } from "@studio/ui/form-dialog";
import { FormField } from "@studio/ui/form-field";
import { SelectField } from "@studio/ui/select-field";
import { StatusBadge } from "@studio/ui/status-badge";
import { moveCategoryProductsAction } from "./actions";

/** Publication badge with the products module's rule, plus products outside the Studio channel. */
export function ProductStatus({ product }: { product: ProductRow }) {
	if (!product.inChannel) return <StatusBadge tone="neutral">Hors boutique</StatusBadge>;
	const status = PUBLICATION_STATUSES[product.publication];
	return <StatusBadge tone={status.tone}>{status.label}</StatusBadge>;
}

export function ProductThumb({ product }: { product: ProductRow }) {
	return (
		<span className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-md border border-border bg-accent/40">
			{product.thumbnail ? (
				// Saleor's 128 px thumbnail.
				// eslint-disable-next-line @next/next/no-img-element
				<img src={product.thumbnail.url} alt="" className="h-full w-full object-cover" loading="lazy" />
			) : (
				<ImageOff className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
			)}
		</span>
	);
}

/**
 * Products filed directly in the category, with « Déplacer les produits vers… ». Only the
 * category of each product changes. After a partial failure the products still to move stay
 * selected, so « Déplacer » again retries exactly those.
 */
export function CategoryProducts({
	number,
	categoryId,
	categoryName,
	products,
	destinations,
}: {
	number: number;
	categoryId: string;
	categoryName: string;
	products: ProductRow[];
	destinations: CategoryPathOption[];
}) {
	const router = useRouter();
	const [selected, setSelected] = useState<Set<string>>(new Set());
	const [destination, setDestination] = useState("");
	const all = products.length > 0 && products.every((product) => selected.has(product.id));
	const ids = products.map((product) => product.id).filter((id) => selected.has(id));
	const target = destinations.find((option) => option.id === destination);
	const choices = destinations.filter((option) => option.id !== categoryId);

	const toggle = (id: string) =>
		setSelected((current) => {
			const next = new Set(current);
			if (next.has(id)) next.delete(id);
			else next.add(id);
			return next;
		});

	if (products.length === 0) {
		return (
			<EmptyState
				icon={Package}
				title="Aucun produit rangé directement ici"
				description="Les produits des sous-catégories se gèrent depuis chaque sous-catégorie."
				className="py-8"
			/>
		);
	}

	return (
		<div className="space-y-3">
			<div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
				<label className="inline-flex items-center gap-2 text-sm text-foreground">
					<input
						type="checkbox"
						checked={all}
						onChange={() => setSelected(all ? new Set() : new Set(products.map((product) => product.id)))}
						className="h-4 w-4 accent-primary"
					/>
					Tout sélectionner ({products.length})
				</label>
				<FormDialog
					trigger={
						<Button type="button" size="sm" variant="outline-solid" disabled={ids.length === 0}>
							<ArrowRightLeft className="h-4 w-4" aria-hidden="true" />
							Déplacer les produits vers…
						</Button>
					}
					title="Déplacer les produits"
					wide
					submitLabel={ids.length > 0 ? `Déplacer ${plural(ids.length, "produit", "produits")}` : "Déplacer"}
					submitDisabled={!target || ids.length === 0}
					onSubmit={async () => {
						const result = await moveCategoryProductsAction(String(number), destination, ids);
						if (!result.ok && result.failed) {
							// Partial: what moved leaves this page; what failed stays selected for a retry.
							// The dialog stays open with Saleor's answer.
							setSelected(new Set(result.failed));
							router.refresh();
						}
						if (result.ok) {
							setSelected(new Set());
							setDestination("");
						}
						return result.ok ? { ok: true, message: result.message } : { ok: false, message: result.message };
					}}
				>
					{({ errors }) => (
						<>
							<FormField
								id="destination"
								label="Catégorie de destination"
								required
								error={errors.destination}
							>
								<SelectField
									label="Catégorie de destination"
									value={destination}
									onValueChange={setDestination}
									placeholder="Choisir la catégorie"
									options={choices.map((option) => ({ value: option.id, label: option.label }))}
								/>
							</FormField>
							<div
								className="rounded-md border border-border bg-accent/30 p-3 text-sm text-foreground"
								aria-live="polite"
							>
								<p className="font-medium">Récapitulatif</p>
								<p className="mt-1">
									{ids.length === 1
										? "Le produit sélectionné quittera"
										: `Les ${ids.length} produits sélectionnés quitteront`}{" "}
									« {categoryName} »{target ? ` pour « ${target.label} »` : " — choisissez la destination"}.
								</p>
								<p className="mt-1 text-muted-foreground">
									Seule la catégorie change : les produits gardent leur identité, leurs déclinaisons, leur
									stock, leurs prix, leurs photos et leurs collections. La catégorie « {categoryName} »
									n&apos;est pas supprimée.
								</p>
							</div>
						</>
					)}
				</FormDialog>
			</div>
			<ul className="divide-y divide-border rounded-md border border-border">
				{products.map((product) => (
					<li key={product.id} className="flex items-center gap-3 px-3 py-2.5">
						<input
							type="checkbox"
							checked={selected.has(product.id)}
							onChange={() => toggle(product.id)}
							aria-label={`Sélectionner « ${product.name} »`}
							className="h-4 w-4 shrink-0 accent-primary"
						/>
						<ProductThumb product={product} />
						<Link
							href={`/catalogue/produits/${product.number}`}
							className="min-w-0 flex-1 text-sm font-medium text-foreground [overflow-wrap:anywhere] hover:text-hibiscus focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
						>
							{product.name}
						</Link>
						<ProductStatus product={product} />
					</li>
				))}
			</ul>
			{ids.length > 0 ? (
				<p className="text-xs text-muted-foreground" aria-live="polite">
					{plural(ids.length, "produit sélectionné", "produits sélectionnés")}
				</p>
			) : null}
		</div>
	);
}
