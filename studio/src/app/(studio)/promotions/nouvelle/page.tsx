import type { Metadata } from "next";
import Link from "next/link";
import { BadgePercent, ShoppingBasket, TicketPercent } from "lucide-react";
import { guardPage } from "@studio/lib/auth/guard";
import { getStudioEnv } from "@studio/lib/env";
import { instantToZonedDateTime } from "@studio/lib/metrics/time";
import { breadcrumbsFor } from "@studio/lib/navigation";
import { KIND_LABELS, type PromotionKind } from "@studio/lib/promotions/rules";
import { readPromotionTargets, readPromotions } from "@studio/lib/promotions/service";
import { AccessDenied } from "@studio/ui/access-denied";
import { Card } from "@studio/ui/card";
import { ErrorState } from "@studio/ui/error-state";
import { PageHeader } from "@studio/ui/page-header";
import { PromotionForm, type PromotionFormValues } from "../promotion-form";

export const metadata: Metadata = { title: "Nouvelle promotion" };

const CHOICES: { kind: PromotionKind; icon: typeof BadgePercent; text: string }[] = [
	{
		kind: "articles",
		icon: BadgePercent,
		text: "Baisse le prix d'articles, de catégories, de collections ou de toute la boutique. Prix barré sur la boutique.",
	},
	{
		kind: "code",
		icon: TicketPercent,
		text: "Un code que la cliente saisit : réduction sur la commande, sur des articles, ou livraison offerte.",
	},
	{
		kind: "panier",
		icon: ShoppingBasket,
		text: "Une réduction appliquée automatiquement dès qu'un panier atteint un montant minimum.",
	},
];

export default async function NewPromotionPage({
	searchParams,
}: {
	searchParams: Promise<{ type?: string }>;
}) {
	const { allowed, session } = await guardPage(["promotions.manage"]);
	const { type } = await searchParams;
	const kind = CHOICES.find((choice) => choice.kind === type)?.kind ?? null;
	const header = (
		<PageHeader
			title={kind ? KIND_LABELS[kind] : "Nouvelle promotion"}
			description={
				kind ? "Enregistrez un brouillon, ou programmez-la directement." : "Choisissez le type de promotion."
			}
			breadcrumbs={[...breadcrumbsFor("/promotions"), { label: "Nouvelle" }]}
		/>
	);
	if (!allowed)
		return (
			<>
				{header}
				<AccessDenied />
			</>
		);
	if (!kind)
		return (
			<>
				{header}
				<div className="grid gap-3 md:grid-cols-3">
					{CHOICES.map(({ kind: choice, icon: Icon, text }) => (
						<Card key={choice} className="relative p-5 transition-colors hover:border-hibiscus/40">
							<Icon className="h-6 w-6 text-hibiscus" aria-hidden="true" />
							<Link
								href={`/promotions/nouvelle?type=${choice}`}
								className="mt-3 block font-medium text-foreground after:absolute after:inset-0 after:content-[''] focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-ring"
							>
								{KIND_LABELS[choice]}
							</Link>
							<p className="mt-1 text-sm text-muted-foreground">{text}</p>
						</Card>
					))}
				</div>
			</>
		);
	const [targets, all] = await Promise.all([readPromotionTargets(session), readPromotions(session)]);
	if (targets.status !== "ok" || all.status !== "ok")
		return (
			<>
				{header}
				<ErrorState
					title="Formulaire indisponible"
					description={targets.status === "unavailable" ? targets.message : "Rechargez la page."}
				/>
			</>
		);
	const initial: PromotionFormValues = {
		name: "",
		startsAt: instantToZonedDateTime(new Date(), getStudioEnv().timeZone),
		endsAt: "",
		valueType: "PERCENTAGE",
		value: "",
		targetKind: kind === "articles" ? "tout" : "categories",
		targetIds: [],
		scope: "commande",
		codes: "",
		minSpent: "",
		minItems: "",
		usageLimit: "",
		oncePerCustomer: false,
		singleUse: false,
	};
	return (
		<>
			{header}
			<Card className="p-5 sm:p-6">
				<PromotionForm
					kind={kind}
					mode="create"
					initial={initial}
					targets={targets.data}
					currency={all.data.currency}
					limited={false}
				/>
			</Card>
		</>
	);
}
