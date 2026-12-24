import type { Metadata } from "next";
import { guardPage } from "@studio/lib/auth/guard";
import { deliveryRevision, readDeliveryState } from "@studio/lib/delivery/service";
import { AccessDenied } from "@studio/ui/access-denied";
import { ErrorState } from "@studio/ui/error-state";
import { PageHeader } from "@studio/ui/page-header";
import { PickupEditor } from "./pickup-editor";

export const metadata: Metadata = { title: "Retrait" };

export default async function PickupPage() {
	const { session, allowed } = await guardPage(["livraison.view"]);
	const header = (
		<PageHeader
			title="Retrait"
			description="Point de retrait gratuit, horaires et consignes."
			breadcrumbs={[
				{ label: "Ma vitrine", href: "/vitrine" },
				{ label: "Livraison", href: "/vitrine/livraison" },
				{ label: "Retrait" },
			]}
		/>
	);
	if (!allowed)
		return (
			<>
				{header}
				<AccessDenied />
			</>
		);
	const result = await readDeliveryState(session);
	if (result.status !== "ok")
		return (
			<>
				{header}
				{result.status === "forbidden" ? <AccessDenied /> : <ErrorState description={result.message} />}
			</>
		);
	const state = result.data;
	const pickup = state.settings?.pickup;
	const warehouse =
		state.warehouses.find((entry) => entry.id === pickup?.warehouseId) ??
		(state.warehouses.length === 1 ? state.warehouses[0] : undefined);
	const canEdit = session.can("livraison.pickup").allowed;
	return (
		<>
			{header}
			{!canEdit ? (
				<p className="mb-6 rounded-lg border border-border p-3 text-sm text-muted-foreground">
					Consultation seulement : configurer le retrait modifie l&apos;entrepôt, ce qui demande aussi
					l&apos;autorisation « Produits ».
				</p>
			) : null}
			{state.warehouses.length === 0 ? (
				<ErrorState description="Aucun entrepôt n'est rattaché à la boutique : le retrait ne peut pas être proposé." />
			) : (
				<PickupEditor
					rev={deliveryRevision(state.raw)}
					canEdit={canEdit}
					warehouses={state.warehouses.map((entry) => ({ id: entry.id, name: entry.name }))}
					initial={{
						enabled: Boolean(pickup?.enabled),
						warehouseId: warehouse?.id ?? "",
						name: pickup?.name ?? "",
						streetAddress1: warehouse?.address?.streetAddress1 ?? "",
						streetAddress2: warehouse?.address?.streetAddress2 ?? "",
						city: warehouse?.address?.city ?? "",
						phone: warehouse?.address?.phone ?? "",
						hours: pickup?.hours ?? "",
						instructions: pickup?.instructions ?? "",
					}}
				/>
			)}
		</>
	);
}
