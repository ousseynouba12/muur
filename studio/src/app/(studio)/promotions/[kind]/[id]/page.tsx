import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AlertTriangle } from "lucide-react";
import { guardPage } from "@studio/lib/auth/guard";
import { getStudioEnv } from "@studio/lib/env";
import { formatMoney } from "@studio/lib/format";
import { instantToZonedDateTime } from "@studio/lib/metrics/time";
import { breadcrumbsFor } from "@studio/lib/navigation";
import { conditionOf, periodOf } from "@studio/lib/promotions/display";
import {
	KIND_LABELS,
	STACKING_RULES,
	STATUS_LABELS,
	formatDiscount,
	overlapMessage,
	type PromotionKind,
} from "@studio/lib/promotions/rules";
import {
	overlapsOf,
	readPromotion,
	readPromotionTargets,
	type PromotionView,
} from "@studio/lib/promotions/service";
import { AccessDenied } from "@studio/ui/access-denied";
import { Card, CardSection } from "@studio/ui/card";
import { ErrorState } from "@studio/ui/error-state";
import { PageHeader } from "@studio/ui/page-header";
import { StatusBadge } from "@studio/ui/status-badge";
import { PromotionActions } from "../../promotion-actions";
import { PromotionForm, type PromotionFormValues } from "../../promotion-form";

export const metadata: Metadata = { title: "Promotion" };

const KINDS: readonly PromotionKind[] = ["articles", "code", "panier"];

function formValues(item: PromotionView, timeZone: string): PromotionFormValues {
	const local = (iso: string | null) => (iso ? instantToZonedDateTime(new Date(iso), timeZone) : "");
	return {
		name: item.name,
		startsAt: local(item.startDate),
		endsAt: local(item.endDate),
		valueType: item.valueType,
		value: item.value ? String(item.value) : "",
		targetKind: item.target?.kind ?? (item.kind === "articles" ? "tout" : "categories"),
		targetIds: item.target?.ids ?? [],
		scope: item.scope ?? "commande",
		codes: item.codes.map((code) => code.code).join("\n"),
		minSpent: item.minSpent !== null ? String(item.minSpent) : "",
		minItems: item.minItems ? String(item.minItems) : "",
		usageLimit: item.usageLimit ? String(item.usageLimit) : "",
		oncePerCustomer: item.oncePerCustomer,
		singleUse: item.singleUse,
	};
}

export default async function PromotionPage({ params }: { params: Promise<{ kind: string; id: string }> }) {
	const { allowed, session } = await guardPage(["promotions.manage"]);
	const { kind: rawKind, id: rawId } = await params;
	const kind = KINDS.find((k) => k === rawKind);
	if (!kind) notFound();
	const id = decodeURIComponent(rawId);
	const crumbs = breadcrumbsFor("/promotions");
	if (!allowed)
		return (
			<>
				<PageHeader title="Promotion" breadcrumbs={crumbs} />
				<AccessDenied />
			</>
		);
	const [found, targets] = await Promise.all([
		readPromotion(session, kind, id),
		readPromotionTargets(session),
	]);
	if (found.status !== "ok" || targets.status !== "ok")
		return (
			<>
				<PageHeader title="Promotion" breadcrumbs={crumbs} />
				<ErrorState
					title="Promotion indisponible"
					description="Le service est momentanément indisponible. Rechargez la page."
				/>
			</>
		);
	if (!found.data) notFound();
	const { item, data } = found.data;
	const money = (amount: number) => formatMoney(amount, data.currency);
	const overlaps = overlapsOf(item, data.items);
	const overlap = overlapMessage(
		item.kind,
		overlaps.map((other) => other.name),
	);
	const status = STATUS_LABELS[item.status];
	return (
		<>
			<PageHeader
				title={item.name}
				description={KIND_LABELS[item.kind]}
				breadcrumbs={[...crumbs, { label: item.name }]}
				actions={<StatusBadge tone={status.tone}>{status.label}</StatusBadge>}
			/>
			{overlap ? (
				<p
					className="mb-4 flex items-start gap-2 rounded-lg border border-warning/30 bg-warning/5 p-3 text-sm"
					data-testid="promotion-overlap"
				>
					<AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
					<span>{overlap}</span>
				</p>
			) : null}
			{item.giftCardRisk ? (
				<p className="mb-4 rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm">
					Cette promotion n&apos;exclut pas les cartes cadeaux (elle n&apos;a pas été créée par le Studio).
					Terminez-la et recréez-la ici.
				</p>
			) : null}
			{item.uncovered.length > 0 && item.status !== "terminee" ? (
				<p
					className="mb-4 rounded-lg border border-warning/30 bg-warning/5 p-3 text-sm"
					data-testid="promotion-uncovered"
				>
					{item.uncovered.length > 1 ? "Des catégories créées" : "Une catégorie créée"} après
					l&apos;enregistrement de cette promotion n&apos;{item.uncovered.length > 1 ? "en font" : "en fait"}{" "}
					pas encore partie ({item.uncovered.map((id) => data.guard.names[id] ?? "catégorie").join(", ")}).
					Enregistrez la promotion pour l&apos;étendre.
				</p>
			) : null}
			<div className="grid gap-6 xl:grid-cols-3">
				<div className="space-y-6 xl:col-span-2">
					<CardSection title="Modifier">
						<PromotionForm
							kind={item.kind}
							mode="edit"
							id={item.id}
							initial={formValues(item, getStudioEnv().timeZone)}
							targets={targets.data}
							currency={data.currency}
							limited={item.status === "en-cours" || item.status === "terminee"}
						/>
					</CardSection>
				</div>
				<div className="space-y-6">
					<Card className="space-y-3 p-5 text-sm" data-testid="promotion-overview">
						<dl className="space-y-2">
							<div className="flex justify-between gap-3">
								<dt className="text-muted-foreground">Réduction</dt>
								<dd className="text-right font-medium">
									{formatDiscount(item.valueType, item.value, money, item.scope ?? undefined)}
								</dd>
							</div>
							<div className="flex justify-between gap-3">
								<dt className="text-muted-foreground">
									{item.kind === "panier" ? "Condition" : "Articles ou condition"}
								</dt>
								<dd className="text-right">{conditionOf(item, money)}</dd>
							</div>
							<div className="flex justify-between gap-3">
								<dt className="text-muted-foreground">Période</dt>
								<dd className="text-right">{periodOf(item)}</dd>
							</div>
							{item.used !== null ? (
								<div className="flex justify-between gap-3">
									<dt className="text-muted-foreground">Utilisations</dt>
									<dd className="text-right tabular-nums" data-testid="promotion-uses">
										{item.used}
										{item.usageLimit ? ` / ${item.usageLimit}` : " (sans limite)"}
									</dd>
								</div>
							) : null}
						</dl>
						{item.kind === "code" && item.codes.length > 0 ? (
							<div>
								<p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Codes</p>
								<ul className="mt-1 max-h-48 space-y-0.5 overflow-y-auto font-mono text-xs">
									{item.codes.map((code) => (
										<li key={code.code} className="flex justify-between gap-3">
											<span>{code.code}</span>
											<span className="text-muted-foreground">
												{code.used ? `utilisé ${code.used}×` : "jamais utilisé"}
											</span>
										</li>
									))}
								</ul>
							</div>
						) : null}
						{item.kind === "panier" ? (
							<p className="text-xs text-muted-foreground">
								Appliquée automatiquement par la boutique, sans code visible par la cliente. Jamais sur un
								achat de carte cadeau.
							</p>
						) : null}
						<PromotionActions kind={item.kind} id={item.id} status={item.status} />
					</Card>
					<Card className="p-5 text-sm">
						<p className="font-medium text-foreground">Comment les réductions se cumulent</p>
						<ul className="mt-2 list-disc space-y-1.5 pl-5 text-muted-foreground">
							{STACKING_RULES.map((rule) => (
								<li key={rule}>{rule}</li>
							))}
						</ul>
					</Card>
				</div>
			</div>
		</>
	);
}
