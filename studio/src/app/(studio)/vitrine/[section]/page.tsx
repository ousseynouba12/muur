import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ExternalLink } from "lucide-react";
import { guardPage } from "@studio/lib/auth/guard";
import type { StaffSession } from "@studio/lib/auth/session";
import { findVitrineSection } from "@studio/lib/vitrine/sections";
import {
	AVAILABILITY_LABEL,
	CONTACT_KEYS,
	DEFAULT_HERO_EYEBROW,
	SETTLEMENT_KEYS,
	aboutDraft,
	announcementDraft,
	contactDraft,
	fingerprint,
	heroDraft,
	readAutomaticSelection,
	readVitrineCollections,
	readVitrineProductsByIds,
	readVitrineState,
	sectionRev,
	type VitrineProductView,
	type VitrineState,
} from "@studio/lib/vitrine/service";
import { AccessDenied } from "@studio/ui/access-denied";
import { studioButtonClassName } from "@studio/ui/button";
import { ErrorState } from "@studio/ui/error-state";
import { PageHeader } from "@studio/ui/page-header";
import { defaultStorefrontContent } from "@/lib/content/defaults";
import { formatPhoneForDisplay } from "@/lib/merchant-settings/settlement";
import { AboutEditor } from "./about-editor";
import { AnnouncementEditor } from "./announcement-editor";
import { CollectionsEditor } from "./collections-editor";
import { ContactEditor } from "./contact-editor";
import { HeroEditor } from "./hero-editor";
import { ProductsEditor } from "./products-editor";
import { formatRange } from "@studio/lib/vitrine/format";
import { SettlementEditor } from "./settlement-editor";

type Params = Promise<{ section: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
	const section = findVitrineSection((await params).section);
	return { title: section ? section.title : "Ma vitrine" };
}

const UNAVAILABLE = (
	<ErrorState description="Le service est momentanément indisponible. Rechargez la page dans un instant." />
);

const toChoice = (product: VitrineProductView) => ({
	id: product.id,
	name: product.name,
	image: product.image,
	price: product.price ? formatRange(product.price) : null,
	problem: product.availability === "available" ? null : AVAILABILITY_LABEL[product.availability],
});

async function Editor({
	slug,
	session,
	state,
}: {
	slug: string;
	session: StaffSession;
	state: VitrineState;
}) {
	const { settings, settlement, raw, channel } = state;
	const canEdit = session.can(
		slug === "banniere" || slug === "collections" || slug === "a-decouvrir"
			? "vitrine.merchandising"
			: "vitrine.edit",
	).allowed;
	const home = defaultStorefrontContent.surfaces.homepage;

	switch (slug) {
		case "banniere": {
			const collections = await readVitrineCollections(session, channel.id);
			if (collections.status === "unavailable") return UNAVAILABLE;
			return (
				<HeroEditor
					initial={heroDraft(settings)}
					rev={sectionRev(settings, "hero")}
					configured={Boolean(settings.hero)}
					eyebrow={DEFAULT_HERO_EYEBROW}
					canEdit={canEdit}
					collections={
						collections.status === "ok"
							? collections.data.map((collection) => ({
									id: collection.id,
									name: collection.name,
									available: collection.availability === "available",
									cover: collection.cover,
								}))
							: []
					}
				/>
			);
		}
		case "annonce":
			return (
				<AnnouncementEditor
					initial={announcementDraft(settings)}
					rev={sectionRev(settings, "announcement")}
					canEdit={canEdit}
				/>
			);
		case "collections": {
			const collections = await readVitrineCollections(session, channel.id);
			if (collections.status === "unavailable") return UNAVAILABLE;
			return (
				<CollectionsEditor
					initial={settings.featuredCollections?.collectionIds ?? []}
					rev={sectionRev(settings, "featuredCollections")}
					configured={Boolean(settings.featuredCollections)}
					heading={home.featuredCollections.heading}
					canEdit={canEdit}
					catalogue={
						collections.status === "ok"
							? collections.data.map((collection) => ({
									id: collection.id,
									name: collection.name,
									image: collection.image,
									problem:
										collection.availability === "available"
											? null
											: AVAILABILITY_LABEL[collection.availability],
								}))
							: []
					}
				/>
			);
		}
		case "a-decouvrir": {
			const saved = settings.featuredProducts ?? { mode: "automatic" as const, productIds: [] };
			const [known, automatic] = await Promise.all([
				readVitrineProductsByIds(session, channel, saved.productIds),
				readAutomaticSelection(session, channel),
			]);
			if (known.status === "unavailable" || automatic.status === "unavailable") return UNAVAILABLE;
			return (
				<ProductsEditor
					initial={{ mode: saved.mode, productIds: saved.productIds }}
					rev={sectionRev(settings, "featuredProducts")}
					heading={home.featuredProducts.heading}
					canEdit={canEdit}
					known={known.status === "ok" ? known.data.products.map(toChoice) : []}
					automatic={automatic.status === "ok" ? automatic.data.map(toChoice) : []}
					problems={
						known.status === "ok"
							? Object.fromEntries(
									known.data.missing.map((id) => [id, "Supprimée ou absente de la boutique"]),
								)
							: {}
					}
				/>
			);
		}
		case "a-propos":
			return (
				<AboutEditor
					initial={aboutDraft(settings)}
					rev={sectionRev(settings, "about")}
					configured={Boolean(settings.about)}
					eyebrow={defaultStorefrontContent.surfaces.about.eyebrow ?? ""}
					pageUrl={state.storefrontHome ? `${state.storefrontHome}/a-propos` : null}
					canEdit={canEdit}
				/>
			);
		case "contact": {
			const draft = contactDraft(settings, settlement);
			const sensitive = session.can("settlement.manage");
			const whatsappNeedsReauth = !sensitive.allowed && sensitive.reason === "reauthentication_required";
			return (
				<ContactEditor
					initial={{
						instagram: draft.instagram ? `@${draft.instagram}` : "",
						tiktok: draft.tiktok ? `@${draft.tiktok}` : "",
						whatsapp: draft.whatsapp ? formatPhoneForDisplay(draft.whatsapp) : "",
						email: draft.email ?? "",
					}}
					fingerprint={fingerprint(raw, CONTACT_KEYS)}
					canEdit={session.can("vitrine.contact").allowed}
					whatsappNeedsReauth={whatsappNeedsReauth}
				/>
			);
		}
		case "reglement": {
			const can = session.can("settlement.manage");
			const method = (value: typeof settlement.wave) => ({
				enabled: value.enabled,
				phone: value.phone ? formatPhoneForDisplay(value.phone) : "",
				holderName: value.holderName ?? "",
			});
			return (
				<SettlementEditor
					initial={{ wave: method(settlement.wave), orangeMoney: method(settlement.orangeMoney) }}
					fingerprint={fingerprint(raw, SETTLEMENT_KEYS)}
					canEdit={can.allowed}
					needsReauth={!can.allowed && can.reason === "reauthentication_required"}
				/>
			);
		}
		default:
			notFound();
	}
}

export default async function VitrineSectionPage({ params }: { params: Params }) {
	const section = findVitrineSection((await params).section);
	if (!section) notFound();
	const { session, allowed } = await guardPage([section.capability]);
	const state = allowed ? await readVitrineState(session) : null;
	const viewUrl =
		state?.status === "ok" && state.data.storefrontHome
			? section.slug === "a-propos"
				? `${state.data.storefrontHome}/a-propos`
				: state.data.storefrontHome
			: null;
	return (
		<>
			<PageHeader
				title={section.title}
				description={section.description}
				breadcrumbs={[{ label: "Ma vitrine", href: "/vitrine" }, { label: section.title }]}
				actions={
					viewUrl ? (
						<a
							href={viewUrl}
							target="_blank"
							rel="noopener noreferrer"
							className={studioButtonClassName({ variant: "outline-solid" })}
						>
							<ExternalLink className="h-4 w-4" aria-hidden="true" />
							Voir ma boutique
						</a>
					) : null
				}
			/>
			{!allowed ? (
				<AccessDenied />
			) : state?.status !== "ok" ? (
				state?.status === "forbidden" ? (
					<AccessDenied />
				) : (
					UNAVAILABLE
				)
			) : (
				<Editor slug={section.slug} session={session} state={state.data} />
			)}
		</>
	);
}
