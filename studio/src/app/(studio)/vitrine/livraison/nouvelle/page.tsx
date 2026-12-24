import type { Metadata } from "next";
import { guardPage } from "@studio/lib/auth/guard";
import { deliveryRevision, readDeliveryState } from "@studio/lib/delivery/service";
import { AccessDenied } from "@studio/ui/access-denied";
import { ErrorState } from "@studio/ui/error-state";
import { PageHeader } from "@studio/ui/page-header";
import { countryOptions } from "../countries";
import { AreaEditor, EMPTY_AREA_DRAFT } from "../area-editor";

export const metadata: Metadata = { title: "Nouvelle zone de livraison" };

export default async function NewAreaPage() {
	const { session, allowed } = await guardPage(["livraison.manage"]);
	const header = (
		<PageHeader
			title="Nouvelle zone"
			description="Destinations, frais et délai. Rien n'est proposé à la caisse avant l'enregistrement."
			breadcrumbs={[
				{ label: "Ma vitrine", href: "/vitrine" },
				{ label: "Livraison", href: "/vitrine/livraison" },
				{ label: "Nouvelle zone" },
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
	const state = await readDeliveryState(session);
	if (state.status !== "ok")
		return (
			<>
				{header}
				{state.status === "forbidden" ? <AccessDenied /> : <ErrorState description={state.message} />}
			</>
		);
	return (
		<>
			{header}
			<AreaEditor
				areaId={null}
				rev={deliveryRevision(state.data.raw)}
				currency={state.data.channel.currency}
				countries={countryOptions(state.data.channel.country)}
				canEdit={session.can("livraison.manage").allowed}
				initial={EMPTY_AREA_DRAFT}
			/>
		</>
	);
}
