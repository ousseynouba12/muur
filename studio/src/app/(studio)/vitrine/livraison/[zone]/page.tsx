import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { guardPage } from "@studio/lib/auth/guard";
import { areaById, deliveryRevision, readDeliveryState } from "@studio/lib/delivery/service";
import { AccessDenied } from "@studio/ui/access-denied";
import { ErrorState } from "@studio/ui/error-state";
import { PageHeader } from "@studio/ui/page-header";
import { countryOptions } from "../countries";
import { AreaEditor } from "../area-editor";

export const metadata: Metadata = { title: "Zone de livraison" };

type Params = Promise<{ zone: string }>;

export default async function AreaPage({ params }: { params: Params }) {
	const { zone } = await params;
	const { session, allowed } = await guardPage(["livraison.view"]);
	const crumbs = [
		{ label: "Ma vitrine", href: "/vitrine" },
		{ label: "Livraison", href: "/vitrine/livraison" },
	];
	if (!allowed)
		return (
			<>
				<PageHeader title="Zone de livraison" breadcrumbs={crumbs} />
				<AccessDenied />
			</>
		);
	const state = await readDeliveryState(session);
	if (state.status !== "ok")
		return (
			<>
				<PageHeader title="Zone de livraison" breadcrumbs={crumbs} />
				{state.status === "forbidden" ? <AccessDenied /> : <ErrorState description={state.message} />}
			</>
		);
	const area = areaById(state.data, decodeURIComponent(zone));
	if (!area) notFound();
	const canEdit = session.can("livraison.manage").allowed && !area.problem?.includes("supprimé en dehors");
	return (
		<>
			<PageHeader
				title={area.name}
				description={
					area.active ? "Zone proposée à la caisse." : "Zone inactive : elle n'est pas proposée à la caisse."
				}
				breadcrumbs={[...crumbs, { label: area.name }]}
			/>
			{area.problem ? (
				<p className="mb-6 rounded-lg border border-warning/30 bg-warning/5 p-3 text-sm text-foreground">
					{area.problem}
				</p>
			) : null}
			<AreaEditor
				areaId={area.id}
				rev={deliveryRevision(state.data.raw)}
				currency={state.data.channel.currency}
				canEdit={canEdit}
				countries={countryOptions(state.data.channel.country)}
				initial={{
					name: area.name,
					pricing: area.pricing,
					scope: area.countries.length > 0 ? "international" : "local",
					countries: area.countries,
					acceptOthers: area.acceptOthers,
					destinations: area.destinations.join("\n"),
					fee: area.fee === null ? "" : String(area.fee),
					freeFromEnabled: area.freeFrom !== null,
					freeFrom: area.freeFrom === null ? "" : String(area.freeFrom),
					minDays: area.minDays === null ? "" : String(area.minDays),
					maxDays: area.maxDays === null ? "" : String(area.maxDays),
					active: area.active,
				}}
			/>
		</>
	);
}
