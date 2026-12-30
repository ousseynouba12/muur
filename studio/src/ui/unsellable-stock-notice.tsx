import Link from "next/link";
import { TriangleAlert } from "lucide-react";
import type { BlockCause } from "@studio/lib/inventory/reach";

/**
 * Stock recorded in a warehouse that no delivery area or pickup point reaches: Saleor keeps the
 * units, but the storefront shows the products out of stock and the cart refuses them
 * (lib/inventory/reach.ts). Studio counts those units as physical stock, never as available.
 */
const CAUSES: Record<BlockCause, { title: string; reason: (names: string, plural: boolean) => string }> = {
	livraison: {
		title: "Livraison à configurer",
		reason: (names, plural) =>
			`Aucune zone de livraison n'est configurée et le retrait est désactivé : ${plural ? "les entrepôts" : "l'entrepôt"} ${names} ne ${plural ? "peuvent" : "peut"} pas encore vendre.`,
	},
	"non-commercialisable": {
		title: "Stock non commercialisable",
		reason: (names, plural) =>
			`${plural ? "Les entrepôts" : "L'entrepôt"} ${names} ${plural ? "ne sont desservis" : "n'est desservi"} par aucune zone de livraison de la boutique et le retrait y est désactivé.`,
	},
};

export function UnsellableStockNotice({
	warehouses,
}: {
	warehouses: readonly { name: string; cause: BlockCause }[];
}) {
	if (warehouses.length === 0) return null;
	const causes = (Object.keys(CAUSES) as BlockCause[]).flatMap((cause) => {
		const names = warehouses
			.filter((warehouse) => warehouse.cause === cause)
			.map((warehouse) => `« ${warehouse.name} »`);
		return names.length > 0
			? [{ cause, text: CAUSES[cause].reason(names.join(", "), names.length > 1) }]
			: [];
	});
	return (
		<div
			role="status"
			className="mb-4 space-y-1 rounded-md border border-warning/40 bg-warning/10 p-3 text-sm text-foreground"
			data-testid="unsellable-stock"
		>
			<p className="flex items-center gap-1.5 font-medium">
				<TriangleAlert className="h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
				{causes.map(({ cause }) => CAUSES[cause].title).join(" · ")}
			</p>
			{causes.map(({ cause, text }) => (
				<p key={cause}>{text}</p>
			))}
			<p>
				Les quantités restent enregistrées (« en stock ») mais ne sont pas disponibles à la vente : la
				boutique en ligne affiche ces articles indisponibles. Elles le deviennent dès qu&apos;une zone de
				livraison desservant l&apos;entrepôt ou le retrait est configuré. Ce n&apos;est pas une rupture de
				stock.
			</p>
			<Link
				href="/vitrine/livraison"
				className="inline-block font-medium text-hibiscus underline underline-offset-2"
			>
				Configurer la livraison ou le retrait
			</Link>
		</div>
	);
}
