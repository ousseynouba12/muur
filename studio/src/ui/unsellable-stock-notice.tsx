import Link from "next/link";
import { TriangleAlert } from "lucide-react";

/**
 * Stock recorded in a warehouse that no delivery area or pickup point reaches: Saleor keeps the
 * units, but the storefront shows the products out of stock and the cart refuses them
 * (lib/inventory/reach.ts). Studio counts those units as physical stock, never as available.
 */
export function UnsellableStockNotice({ warehouses }: { warehouses: readonly string[] }) {
	if (warehouses.length === 0) return null;
	const names = warehouses.map((name) => `« ${name} »`).join(", ");
	return (
		<div
			role="status"
			className="mb-4 space-y-1 rounded-md border border-warning/40 bg-warning/10 p-3 text-sm text-foreground"
			data-testid="unsellable-stock"
		>
			<p className="flex items-center gap-1.5 font-medium">
				<TriangleAlert className="h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
				Stock non vendable en boutique
			</p>
			<p>
				{warehouses.length === 1 ? "L'entrepôt" : "Les entrepôts"} {names}{" "}
				{warehouses.length === 1 ? "n'est desservi" : "ne sont desservis"} par aucune zone de livraison et le
				retrait y est désactivé. Les quantités restent enregistrées (« en stock »), mais elles ne sont pas
				disponibles à la vente : la boutique affiche ces articles en rupture. Elles le deviennent dès
				qu&apos;une zone de livraison ou le retrait est configuré.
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
