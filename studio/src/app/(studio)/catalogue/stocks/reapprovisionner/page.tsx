import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronRight, ImageOff, PackageSearch } from "lucide-react";
import { guardPage } from "@studio/lib/auth/guard";
import { searchable } from "@studio/lib/catalogue/ids";
import { plural } from "@studio/lib/format";
import { breadcrumbsFor } from "@studio/lib/navigation";
import { parseProductNumber, productIdFromNumber } from "@studio/lib/products/rules";
import { readInventory, readProductStock } from "@studio/lib/services/inventory";
import { unsellableWarehouses } from "@studio/lib/services/channel";
import { UnsellableStockNotice } from "@studio/ui/unsellable-stock-notice";
import { AccessDenied } from "@studio/ui/access-denied";
import { Card } from "@studio/ui/card";
import { EmptyState } from "@studio/ui/empty-state";
import { ErrorState } from "@studio/ui/error-state";
import { PageHeader } from "@studio/ui/page-header";
import { SearchFilterBar } from "@studio/ui/search-filter-bar";
import { RestockForm } from "../restock-form";

export const metadata: Metadata = { title: "Réapprovisionner" };

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

export default async function RestockPage({
	searchParams,
}: {
	searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
	const { allowed, session } = await guardPage(["inventory.manage"]);
	const crumbs = [...breadcrumbsFor("/catalogue/stocks"), { label: "Réapprovisionner" }];
	const header = (description: string) => (
		<PageHeader title="Réapprovisionner" description={description} breadcrumbs={crumbs} />
	);
	if (!allowed) {
		return (
			<>
				{header("Ajoutez les quantités reçues au stock existant.")}
				<AccessDenied />
			</>
		);
	}
	const raw = await searchParams;
	const productRaw = first(raw.produit);

	if (productRaw) {
		const number = parseProductNumber(productRaw);
		if (number === null) notFound();
		const result = await readProductStock(session, productIdFromNumber(number));
		if (result.status !== "ok") {
			return (
				<>
					{header("Ajoutez les quantités reçues au stock existant.")}
					{result.status === "forbidden" ? (
						<AccessDenied />
					) : (
						<ErrorState title="Produit indisponible" description={result.message} />
					)}
				</>
			);
		}
		const product = result.data;
		if (!product || !product.inChannel) notFound();
		return (
			<>
				{header(`${product.productName} : indiquez les quantités reçues pour chaque déclinaison.`)}
				<UnsellableStockNotice
					warehouses={unsellableWarehouses(product.channel).map((warehouse) => warehouse.name)}
				/>
				<p className="mb-4 text-sm">
					<Link
						href="/catalogue/stocks/reapprovisionner"
						className="font-medium text-hibiscus hover:underline"
					>
						Choisir un autre produit
					</Link>
					{product.productNumber !== null ? (
						<>
							{" · "}
							<Link
								href={`/catalogue/produits/${product.productNumber}`}
								className="font-medium text-hibiscus hover:underline"
							>
								Fiche du produit
							</Link>
						</>
					) : null}
				</p>
				<RestockForm
					key={product.variants
						.map((variant) => `${variant.variantId}:${variant.row.figures.physical}`)
						.join("|")}
					productId={product.productId}
					productName={product.productName}
					warehouses={product.channel.warehouses}
					variants={product.variants.map(({ variantId, row }) => ({
						variantId,
						label:
							row.options.map((option) => option.value).join(" / ") ||
							row.variantName ||
							"Déclinaison unique",
						sku: row.sku,
						physical: row.figures.physical,
						held: row.figures.allocated + row.figures.reserved,
						available: row.figures.available,
						status: row.status,
					}))}
				/>
			</>
		);
	}

	// Step 1: choose the product (search by name or reference).
	const q = first(raw.q)?.trim().slice(0, 100) ?? "";
	const inventory = await readInventory(session);
	if (inventory.status !== "ok") {
		return (
			<>
				{header("Choisissez le produit reçu.")}
				{inventory.status === "forbidden" ? (
					<AccessDenied />
				) : (
					<ErrorState title="Stocks indisponibles" description={inventory.message} />
				)}
			</>
		);
	}
	const products = new Map<
		string,
		{
			number: number;
			name: string;
			thumbnail: string | null;
			variants: number;
			alerts: number;
			haystack: string;
		}
	>();
	for (const row of inventory.data.rows) {
		if (row.productNumber === null) continue;
		const entry = products.get(row.productId) ?? {
			number: row.productNumber,
			name: row.productName,
			thumbnail: row.thumbnail,
			variants: 0,
			alerts: 0,
			haystack: searchable(row.productName),
		};
		entry.variants++;
		if (row.status === "faible" || row.status === "rupture") entry.alerts++;
		entry.haystack += ` ${searchable(row.sku ?? "")}`;
		products.set(row.productId, entry);
	}
	const needle = searchable(q);
	const list = [...products.values()]
		.filter((product) => !needle || product.haystack.includes(needle))
		.sort((a, b) => b.alerts - a.alerts || a.name.localeCompare(b.name, "fr"))
		.slice(0, 50);

	return (
		<>
			{header("Choisissez le produit reçu, puis indiquez les quantités par déclinaison.")}
			<SearchFilterBar
				searchLabel="Rechercher un produit"
				searchPlaceholder="Nom du produit ou référence…"
				values={{ q: q || undefined }}
				resetHref={q ? "/catalogue/stocks/reapprovisionner" : undefined}
			/>
			<p className="mb-2 text-sm text-muted-foreground">
				{plural(list.length, "produit", "produits")}
				{q ? "" : " · ceux qui ont des déclinaisons en alerte d'abord"}
			</p>
			<Card className="overflow-hidden">
				{list.length === 0 ? (
					<EmptyState
						icon={PackageSearch}
						title="Aucun produit ne correspond"
						description="Vérifiez l'orthographe ou cherchez par référence."
					/>
				) : (
					<ul className="divide-y divide-border">
						{list.map((product) => (
							<li key={product.number}>
								<Link
									href={`/catalogue/stocks/reapprovisionner?produit=${product.number}`}
									className="flex items-center gap-3 px-4 py-3 hover:bg-accent/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
								>
									<span className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-md border border-border bg-accent/40">
										{product.thumbnail ? (
											// eslint-disable-next-line @next/next/no-img-element
											<img
												src={product.thumbnail}
												alt=""
												className="h-full w-full object-cover"
												loading="lazy"
											/>
										) : (
											<ImageOff className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
										)}
									</span>
									<span className="min-w-0 flex-1">
										<span className="block font-medium text-foreground [overflow-wrap:anywhere]">
											{product.name}
										</span>
										<span className="block text-xs text-muted-foreground">
											{plural(product.variants, "déclinaison", "déclinaisons")}
											{product.alerts > 0 ? ` · ${product.alerts} en alerte` : ""}
										</span>
									</span>
									<ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
								</Link>
							</li>
						))}
					</ul>
				)}
			</Card>
		</>
	);
}
