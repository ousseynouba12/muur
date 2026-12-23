"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowDown, ArrowUp, Package, Plus, Search, X } from "lucide-react";
import { COLLECTION_LIMITS } from "@studio/lib/collections/rules";
import { plural } from "@studio/lib/format";
import type { ProductRow } from "@studio/lib/services/products";
import { Button } from "@studio/ui/button";
import { ConfirmDialog } from "@studio/ui/confirm-dialog";
import { EmptyState } from "@studio/ui/empty-state";
import { FormDialog } from "@studio/ui/form-dialog";
import { Input } from "@studio/ui/input";
import { useToast } from "@studio/ui/toast";
import { ProductStatus, ProductThumb } from "../categories/category-products";
import {
	addCollectionProductsAction,
	moveCollectionProductAction,
	removeCollectionProductsAction,
	searchProductsAction,
} from "./actions";
import { useCollectionSync } from "./collection-sync";

/**
 * The collection's products in Saleor's order (the storefront's default order for this
 * collection). Up / down buttons move one place at a time; each move is checked on the
 * server against the order shown here.
 */
export function CollectionProducts({ number, products }: { number: number; products: ProductRow[] }) {
	const router = useRouter();
	const toast = useToast();
	const sync = useCollectionSync();
	const [busy, setBusy] = useState(false);
	const [announce, setAnnounce] = useState("");
	const order = products.map((product) => product.id);

	async function run(
		task: () => Promise<{ ok: boolean; message: string; syncFailed?: boolean }>,
		done?: string,
	) {
		if (busy) return;
		setBusy(true);
		try {
			const result = await task();
			if (result.ok) sync.report(result);
			toast(result.message, !result.ok || result.syncFailed ? "error" : "success");
			if (result.ok && done) setAnnounce(done);
			router.refresh();
		} catch {
			toast("La connexion a été interrompue. Rechargez la page pour vérifier.", "error");
		} finally {
			setBusy(false);
		}
	}

	return (
		<div className="space-y-3">
			<div className="flex flex-wrap items-center justify-between gap-3">
				<p className="text-sm text-muted-foreground">
					{plural(products.length, "produit", "produits")} · ordre affiché sur la boutique
				</p>
				<AddProducts number={number} currentIds={order} onDone={(result) => sync.report(result)} />
			</div>
			{products.length === 0 ? (
				<EmptyState
					icon={Package}
					title="Aucun produit dans cette collection"
					description="Ajoutez des produits existants : ils gardent leur catégorie et leurs autres collections."
					className="py-8"
				/>
			) : (
				<ol className="divide-y divide-border rounded-md border border-border">
					{products.map((product, index) => (
						<li key={product.id} className="flex items-center gap-2 px-2 py-2.5 sm:gap-3 sm:px-3">
							<span className="w-6 shrink-0 text-right text-xs tabular-nums text-muted-foreground">
								{index + 1}
							</span>
							<ProductThumb product={product} />
							<span className="min-w-0 flex-1">
								<Link
									href={`/catalogue/produits/${product.number}`}
									className="block text-sm font-medium text-foreground [overflow-wrap:anywhere] hover:text-hibiscus focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
								>
									{product.name}
								</Link>
								<span className="mt-1 block sm:hidden">
									<ProductStatus product={product} />
								</span>
							</span>
							<span className="hidden sm:block">
								<ProductStatus product={product} />
							</span>
							<span className="flex shrink-0 items-center">
								<Button
									type="button"
									variant="ghost"
									size="sm"
									className="h-9 w-9 px-0"
									disabled={busy || index === 0}
									aria-label={`Monter « ${product.name} »`}
									onClick={() =>
										run(
											() => moveCollectionProductAction(String(number), product.id, "up", order),
											`« ${product.name} » est maintenant en position ${index}.`,
										)
									}
								>
									<ArrowUp className="h-4 w-4" aria-hidden="true" />
								</Button>
								<Button
									type="button"
									variant="ghost"
									size="sm"
									className="h-9 w-9 px-0"
									disabled={busy || index === products.length - 1}
									aria-label={`Descendre « ${product.name} »`}
									onClick={() =>
										run(
											() => moveCollectionProductAction(String(number), product.id, "down", order),
											`« ${product.name} » est maintenant en position ${index + 2}.`,
										)
									}
								>
									<ArrowDown className="h-4 w-4" aria-hidden="true" />
								</Button>
								<ConfirmDialog
									trigger={
										<Button
											type="button"
											variant="ghost"
											size="sm"
											className="h-9 w-9 px-0"
											disabled={busy}
											aria-label={`Retirer « ${product.name} » de la collection`}
										>
											<X className="h-4 w-4" aria-hidden="true" />
										</Button>
									}
									title="Retirer ce produit de la collection ?"
									description={`« ${product.name} » ne sera plus dans cette collection. Il n'est pas supprimé : il garde sa catégorie, ses autres collections et sa publication.`}
									confirmLabel="Retirer de la collection"
									onConfirm={() => run(() => removeCollectionProductsAction(String(number), [product.id]))}
								/>
							</span>
						</li>
					))}
				</ol>
			)}
			<p className="sr-only" aria-live="polite">
				{announce}
			</p>
		</div>
	);
}

/** Search existing products and add several at once (already present ones are greyed out). */
function AddProducts({
	number,
	currentIds,
	onDone,
}: {
	number: number;
	currentIds: string[];
	onDone: (result: { syncFailed?: boolean }) => void;
}) {
	const [query, setQuery] = useState("");
	const [results, setResults] = useState<ProductRow[]>([]);
	const [searching, setSearching] = useState(false);
	const [searchError, setSearchError] = useState<string | null>(null);
	const [picked, setPicked] = useState<Map<string, string>>(new Map());
	const [open, setOpen] = useState(false);
	const latest = useRef(0);
	const present = new Set(currentIds);

	useEffect(() => {
		if (!open) return;
		const ticket = ++latest.current;
		const timer = window.setTimeout(async () => {
			setSearching(true);
			try {
				const result = await searchProductsAction(query);
				if (ticket !== latest.current) return; // a newer search is on its way
				if (result.ok) {
					setResults(result.products);
					setSearchError(null);
				} else setSearchError(result.message);
			} catch {
				if (ticket === latest.current) setSearchError("La recherche n'a pas abouti. Réessayez.");
			} finally {
				if (ticket === latest.current) setSearching(false);
			}
		}, 250);
		return () => window.clearTimeout(timer);
	}, [query, open]);

	const toggle = (product: ProductRow) =>
		setPicked((current) => {
			const next = new Map(current);
			if (next.has(product.id)) next.delete(product.id);
			else if (next.size < COLLECTION_LIMITS.add) next.set(product.id, product.name);
			return next;
		});

	return (
		<FormDialog
			trigger={
				<Button type="button" size="sm">
					<Plus className="h-4 w-4" aria-hidden="true" />
					Ajouter des produits
				</Button>
			}
			title="Ajouter des produits"
			description="Les produits ajoutés se placent en fin de collection. Rien d'autre ne change pour eux."
			wide
			submitLabel={picked.size > 0 ? `Ajouter ${plural(picked.size, "produit", "produits")}` : "Ajouter"}
			submitDisabled={picked.size === 0}
			onOpen={() => {
				setPicked(new Map());
				setQuery("");
				setOpen(true);
			}}
			onSubmit={async () => {
				const result = await addCollectionProductsAction(String(number), [...picked.keys()]);
				if (result.ok) {
					onDone(result);
					setPicked(new Map());
					setOpen(false);
				}
				return result.ok ? { ok: true, message: result.message } : { ok: false, message: result.message };
			}}
		>
			{() => (
				<>
					<label className="relative block">
						<span className="sr-only">Rechercher un produit</span>
						<Search
							className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
							aria-hidden="true"
						/>
						<Input
							value={query}
							onChange={(event) => setQuery(event.target.value)}
							placeholder="Nom du produit ou référence…"
							className="h-10 pl-9"
							autoFocus
						/>
					</label>
					<p className="text-xs text-muted-foreground" aria-live="polite">
						{searching
							? "Recherche…"
							: searchError
								? searchError
								: `${plural(picked.size, "produit sélectionné", "produits sélectionnés")} · ${COLLECTION_LIMITS.add} au maximum par ajout`}
					</p>
					<ul className="max-h-72 divide-y divide-border overflow-y-auto rounded-md border border-border">
						{results.length === 0 && !searching ? (
							<li className="px-3 py-6 text-center text-sm text-muted-foreground">Aucun produit trouvé.</li>
						) : null}
						{results.map((product) => {
							const inside = present.has(product.id);
							return (
								<li key={product.id}>
									<label
										className={`flex items-center gap-3 px-3 py-2 ${inside ? "opacity-60" : "cursor-pointer hover:bg-accent/40"}`}
									>
										<input
											type="checkbox"
											checked={inside || picked.has(product.id)}
											disabled={inside}
											onChange={() => toggle(product)}
											className="h-4 w-4 shrink-0 accent-primary"
										/>
										<ProductThumb product={product} />
										<span className="min-w-0 flex-1 text-sm text-foreground [overflow-wrap:anywhere]">
											{product.name}
											{inside ? (
												<span className="block text-xs text-muted-foreground">Déjà dans la collection</span>
											) : null}
										</span>
										<ProductStatus product={product} />
									</label>
								</li>
							);
						})}
					</ul>
				</>
			)}
		</FormDialog>
	);
}
