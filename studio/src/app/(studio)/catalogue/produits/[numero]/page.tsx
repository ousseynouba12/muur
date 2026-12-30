import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CheckCircle2, TriangleAlert } from "lucide-react";
import { guardPage } from "@studio/lib/auth/guard";
import { formatDateTime, formatMoney, plural } from "@studio/lib/format";
import { breadcrumbsFor } from "@studio/lib/navigation";
import { MAX_PHOTOS } from "@studio/lib/products/operations";
import {
	mediaAssociation,
	parseProductNumber,
	PUBLICATION_STATUSES,
	type MediaAssociation,
} from "@studio/lib/products/rules";
import { isUnsellableStatus, STOCK_STATUSES, stockStatus } from "@studio/lib/inventory/rules";
import { readProduct } from "@studio/lib/services/products";
import { homepageProductReferences, readHomepageSettings } from "@studio/lib/services/catalogue-references";
import { AccessDenied } from "@studio/ui/access-denied";
import { Card } from "@studio/ui/card";
import { ErrorState } from "@studio/ui/error-state";
import { PageHeader } from "@studio/ui/page-header";
import { StatusBadge } from "@studio/ui/status-badge";
import { UnsellableStockNotice } from "@studio/ui/unsellable-stock-notice";
import { PhotoManager } from "../photo-manager";
import { ProductActions } from "../product-actions";
import { ProductEditor } from "../product-editor";
import { readEditorReference } from "../reference";

export const metadata: Metadata = { title: "Produit" };

export default async function ProductPage({
	params,
	searchParams,
}: {
	params: Promise<{ numero: string }>;
	searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
	const { allowed, session } = await guardPage(["catalogue.manage"]);
	const crumbs = breadcrumbsFor("/catalogue/produits");
	if (!allowed) {
		return (
			<>
				<PageHeader title="Produit" breadcrumbs={crumbs} />
				<AccessDenied />
			</>
		);
	}
	const number = parseProductNumber((await params).numero);
	if (number === null) notFound();
	const query = await searchParams;
	const [result, reference, homepage] = await Promise.all([
		readProduct(session, number),
		readEditorReference(session),
		readHomepageSettings(session),
	]);

	if (result.status !== "ok" || reference.status !== "ok") {
		const forbidden = result.status === "forbidden" || reference.status === "forbidden";
		return (
			<>
				<PageHeader title="Produit" breadcrumbs={crumbs} />
				{forbidden ? (
					<AccessDenied />
				) : (
					<ErrorState
						title="Produit indisponible"
						description={
							result.status === "unavailable"
								? result.message
								: reference.status === "unavailable"
									? reference.message
									: undefined
						}
					/>
				)}
			</>
		);
	}
	const product = result.data;
	if (!product) notFound();

	const type = reference.data.types.find((entry) => entry.id === product.productType.id);
	const colourOption = type?.options.find((option) => option.id === type.colourOptionId);
	const colours = (colourOption?.values ?? [])
		.filter((value) =>
			product.variants.some((variant) => variant.values.some((entry) => entry.valueId === value.id)),
		)
		.map((value) => ({ id: value.id, name: value.name }));
	const associations: Record<string, MediaAssociation> = Object.fromEntries(
		product.media.map((media) => [
			media.id,
			mediaAssociation(media.id, product.variants, type?.colourOptionId ?? null),
		]),
	);
	const status = PUBLICATION_STATUSES[product.publication];
	const trackedVariants = product.variants.filter((variant) => variant.tracked);
	const tracked = trackedVariants.length > 0;
	const available = trackedVariants.reduce((sum, variant) => sum + variant.stock.available, 0);
	const blocked = trackedVariants.reduce((sum, variant) => sum + variant.stock.blocked, 0);
	const productStatus = stockStatus(available, product.lowStockThreshold, tracked, {
		units: blocked,
		cause: trackedVariants.find((variant) => variant.stock.blockedCause)?.stock.blockedCause ?? null,
	});
	const alerts = trackedVariants.filter(
		(variant) =>
			variant.stockStatus === "faible" ||
			variant.stockStatus === "rupture" ||
			isUnsellableStatus(variant.stockStatus),
	).length;
	const prices = product.variants.flatMap((variant) => (variant.price === null ? [] : [variant.price]));
	const range = prices.length > 0 ? { min: Math.min(...prices), max: Math.max(...prices) } : null;
	const { descriptionRaw: _raw, ...editorProduct } = product;
	const photosFailed = Number(query.photos);
	// Unknown (Saleor unreadable) counts as used: the server re-checks before deleting anyway.
	const onHomepage = homepage ? homepageProductReferences(product.id, homepage).length > 0 : true;

	return (
		<>
			<PageHeader
				title={product.name}
				breadcrumbs={[...crumbs, { label: product.name }]}
				actions={
					<ProductActions
						number={product.number}
						name={product.name}
						published={product.listingPublished}
						canDelete={reference.data.canDelete}
						deleteBlocker={
							product.listingPublished
								? "Dépubliez d'abord le produit : un produit en ligne ne peut pas être supprimé."
								: onHomepage
									? "Ce produit est mis en avant sur la page d'accueil (« À découvrir ») : retirez-le d'abord dans Ma vitrine → À découvrir."
									: null
						}
					/>
				}
			/>
			{trackedVariants.some((variant) => variant.stock.physical > 0) ? (
				<UnsellableStockNotice warehouses={product.unsellableWarehouses} />
			) : null}

			{homepage && onHomepage ? (
				<p className="mb-5 flex flex-wrap items-start gap-x-2 gap-y-1 rounded-md border border-border bg-accent/40 p-3 text-sm text-foreground">
					<TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-hibiscus" aria-hidden="true" />
					Mis en avant sur la page d&apos;accueil (« À découvrir »). S&apos;il est dépublié, il n&apos;y
					apparaîtra plus.
					<Link
						href="/vitrine/a-decouvrir"
						className="font-medium text-hibiscus underline-offset-2 hover:underline"
					>
						Ouvrir Ma vitrine → À découvrir
					</Link>
				</p>
			) : null}
			{query.cree === "1" ? (
				<p
					role="status"
					className="mb-5 flex items-start gap-2 rounded-md border border-success/30 bg-success/5 p-3 text-sm text-success"
				>
					<CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
					Brouillon créé. Vérifiez les photos et les déclinaisons, puis publiez-le quand il est prêt.
				</p>
			) : null}
			{Number.isInteger(photosFailed) && photosFailed > 0 ? (
				<p
					role="alert"
					className="mb-5 flex items-start gap-2 rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive"
				>
					<TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
					{plural(
						photosFailed,
						"photo n'a pas pu être enregistrée",
						"photos n'ont pas pu être enregistrées",
					)}{" "}
					: ajoutez-les ci-dessous.
				</p>
			) : null}

			<Card className="mb-6 grid grid-cols-2 gap-4 p-4 sm:grid-cols-4 sm:p-5">
				<div>
					<p className="text-xs text-muted-foreground">Statut</p>
					<div className="mt-1">
						<StatusBadge tone={status.tone}>{status.label}</StatusBadge>
					</div>
					{product.publication === "publie" && product.publishedAt ? (
						<p className="mt-1 text-xs text-muted-foreground">
							depuis le {formatDateTime(product.publishedAt)}
						</p>
					) : null}
				</div>
				<div>
					<p className="text-xs text-muted-foreground">Prix</p>
					<p className="mt-1 text-sm font-medium tabular-nums text-foreground">
						{range
							? range.min === range.max
								? formatMoney(range.min, product.currency)
								: `${formatMoney(range.min, product.currency)} – ${formatMoney(range.max, product.currency)}`
							: "À définir"}
					</p>
				</div>
				<div>
					<p className="text-xs text-muted-foreground">Disponible à la vente</p>
					<div className="mt-1 flex flex-wrap items-center gap-1.5 text-sm font-medium tabular-nums text-foreground">
						{tracked ? plural(available, "unité", "unités") : "Stock non suivi"}
						{productStatus === "faible" ||
						productStatus === "rupture" ||
						isUnsellableStatus(productStatus) ? (
							<StatusBadge tone={STOCK_STATUSES[productStatus].tone}>
								{STOCK_STATUSES[productStatus].label}
							</StatusBadge>
						) : null}
					</div>
					{alerts > 0 && productStatus === "en-stock" ? (
						<p className="mt-1 text-xs text-warning">
							{plural(alerts, "déclinaison", "déclinaisons")} en alerte
						</p>
					) : null}
					<Link
						href={`/catalogue/stocks/reapprovisionner?produit=${product.number}`}
						className="mt-1 inline-block text-xs font-medium text-hibiscus hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
					>
						Réapprovisionner
					</Link>
				</div>
				<div>
					<p className="text-xs text-muted-foreground">Déclinaisons</p>
					<p className="mt-1 text-sm font-medium tabular-nums text-foreground">{product.variants.length}</p>
				</div>
			</Card>

			<ProductEditor
				// Saved variants (new ones, new prices) reset the editor; photo changes do not.
				key={product.variants.map((variant) => `${variant.id}:${variant.price ?? ""}`).join("|")}
				reference={reference.data}
				product={editorProduct}
				photos={
					<PhotoManager
						number={product.number}
						media={product.media.filter((media) => media.type === "IMAGE")}
						associations={associations}
						colours={colours}
						maxPhotos={MAX_PHOTOS}
					/>
				}
			/>
		</>
	);
}
