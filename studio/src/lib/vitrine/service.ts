import "server-only";

import {
	VitrineCollectionsDocument,
	VitrineLatestProductsDocument,
	VitrineProductSearchDocument,
	VitrineProductsByIdsDocument,
	VitrineSettingsDocument,
	type VitrineCollectionFragment,
	type VitrineProductFragment,
} from "@studio/gql/graphql";
import type { StaffSession } from "@studio/lib/auth/session";
import { getStudioEnv } from "@studio/lib/env";
import { collectPages } from "@studio/lib/metrics/pagination";
import { MESSAGES, unavailable, type ServiceResult } from "@studio/lib/services/result";
import { defaultStorefrontContent } from "@/lib/content/defaults";
import {
	LIMITS,
	STOREFRONT_SETTINGS_KEYS,
	STOREFRONT_SETTINGS_KEY_LIST,
	normalizeInstagram,
	parseStorefrontSettings,
	type StorefrontSettings,
} from "@/lib/merchant-settings/storefront";
import {
	SETTLEMENT_METADATA_KEYS,
	SETTLEMENT_METADATA_KEY_LIST,
	parseMerchantSettlementMetadata,
	type MerchantSettlementSettings,
} from "@/lib/merchant-settings/settlement";

/** Read model of « Ma vitrine » for the Studio channel (Saleor channel public metadata). */
export type VitrineState = {
	channel: { id: string; slug: string; currency: string };
	/** Raw metadata values (for stale-form fingerprints). */
	raw: Record<string, string>;
	settings: StorefrontSettings;
	settlement: MerchantSettlementSettings;
	/** « Voir ma boutique »: the storefront home of the Studio channel, when configured. */
	storefrontHome: string | null;
};

export const ALL_VITRINE_KEYS = [...STOREFRONT_SETTINGS_KEY_LIST, ...SETTLEMENT_METADATA_KEY_LIST];

export function storefrontHome(channel: string): string | null {
	const base = getStudioEnv().storefrontUrl;
	return base ? new URL(`/fr/${channel}`, base).toString() : null;
}

export async function readVitrineState(session: StaffSession): Promise<ServiceResult<VitrineState>> {
	if (!session.can("vitrine.view").allowed && !session.can("settlement.view").allowed)
		return { status: "forbidden" };
	const result = await session.saleor(VitrineSettingsDocument, {
		variables: { slug: getStudioEnv().channel, keys: ALL_VITRINE_KEYS },
	});
	if (!result.ok)
		return result.error.kind === "forbidden" ? { status: "forbidden" } : unavailable(MESSAGES.saleor);
	const channel = result.data.channel;
	if (!channel) return unavailable(MESSAGES.noChannel);
	const raw = (channel.metafields ?? {}) as Record<string, string>;
	return {
		status: "ok",
		data: {
			channel: { id: channel.id, slug: channel.slug, currency: channel.currencyCode },
			raw,
			settings: parseStorefrontSettings(raw),
			settlement: parseMerchantSettlementMetadata(raw),
			storefrontHome: storefrontHome(channel.slug),
		},
	};
}

/** Fingerprint of some raw keys: a form saved over a newer version is refused. */
export function fingerprint(raw: Record<string, string>, keys: readonly string[]): string {
	return JSON.stringify(keys.map((key) => raw[key] ?? null));
}

export const CONTACT_KEYS = [
	SETTLEMENT_METADATA_KEYS.whatsapp,
	STOREFRONT_SETTINGS_KEYS.instagram,
	STOREFRONT_SETTINGS_KEYS.tiktok,
	STOREFRONT_SETTINGS_KEYS.email,
] as const;

export const SETTLEMENT_KEYS = SETTLEMENT_METADATA_KEY_LIST.filter(
	(key) => key !== SETTLEMENT_METADATA_KEYS.whatsapp,
);

/* ------------------------------------------------------------- catalogue */

export type Availability = "available" | "draft" | "scheduled" | "hidden" | "outside";

export type VitrineCollectionView = {
	id: string;
	name: string;
	image: string | null;
	/** The collection's own cover image (the banner's « Image de la collection sélectionnée »). */
	cover: { url: string; alt: string } | null;
	availability: Availability;
};

export type VitrineProductView = {
	id: string;
	name: string;
	image: string | null;
	created: string;
	price: { min: number; max: number; currency: string } | null;
	availability: Availability;
};

export const AVAILABILITY_LABEL: Record<Availability, string> = {
	available: "Visible sur la boutique",
	draft: "Non publiée",
	scheduled: "Publication programmée",
	hidden: "Masquée des listes",
	outside: "Absente de la boutique",
};

type Listing = {
	channel: { id: string };
	isPublished: boolean;
	publishedAt?: string | null;
	visibleInListings?: boolean;
};

function availability(
	listings: readonly Listing[] | null | undefined,
	channelId: string,
	needsListing: boolean,
): Availability {
	const listing = listings?.find((entry) => entry.channel.id === channelId);
	if (!listing) return "outside";
	if (!listing.isPublished) return "draft";
	if (listing.publishedAt && new Date(listing.publishedAt).getTime() > Date.now()) return "scheduled";
	if (needsListing && listing.visibleInListings === false) return "hidden";
	return "available";
}

const toCollection = (node: VitrineCollectionFragment, channelId: string): VitrineCollectionView => ({
	id: node.id,
	name: node.name,
	image: node.backgroundImage?.url ?? null,
	cover: node.cover?.url ? { url: node.cover.url, alt: node.cover.alt || node.name } : null,
	availability: availability(node.channelListings, channelId, false),
});

function toProduct(node: VitrineProductFragment, channelId: string): VitrineProductView {
	const range = node.pricing?.priceRange;
	const start = range?.start?.gross;
	const stop = range?.stop?.gross ?? start;
	return {
		id: node.id,
		name: node.name,
		image: node.thumbnail?.url ?? null,
		created: node.created,
		price: start && stop ? { min: start.amount, max: stop.amount, currency: start.currency } : null,
		availability: availability(node.channelListings, channelId, true),
	};
}

/** Every collection, with its availability in the Studio channel (catalogue reading rights). */
export async function readVitrineCollections(
	session: StaffSession,
	channelId: string,
): Promise<ServiceResult<VitrineCollectionView[]>> {
	if (!session.can("vitrine.merchandising").allowed) return { status: "forbidden" };
	const pages = await collectPages(async (after) => {
		const result = await session.saleor(VitrineCollectionsDocument, { variables: { after } });
		if (!result.ok) return { error: result.error };
		const connection = result.data.collections;
		return {
			items: (connection?.edges ?? []).map(({ node }) => node),
			hasNextPage: connection?.pageInfo.hasNextPage ?? false,
			endCursor: connection?.pageInfo.endCursor ?? null,
		};
	}, 5);
	if (!pages.ok) return unavailable(MESSAGES.saleor);
	return { status: "ok", data: pages.items.map((node) => toCollection(node, channelId)) };
}

/** Saved products resolved by id, in the saved order; ids Saleor no longer knows are reported apart. */
export async function readVitrineProductsByIds(
	session: StaffSession,
	channel: VitrineState["channel"],
	ids: readonly string[],
): Promise<ServiceResult<{ products: VitrineProductView[]; missing: string[] }>> {
	if (!session.can("vitrine.merchandising").allowed) return { status: "forbidden" };
	if (ids.length === 0) return { status: "ok", data: { products: [], missing: [] } };
	const result = await session.saleor(VitrineProductsByIdsDocument, {
		variables: { channel: channel.slug, ids: [...ids].slice(0, LIMITS.featuredProducts) },
	});
	if (!result.ok)
		return result.error.kind === "forbidden" ? { status: "forbidden" } : unavailable(MESSAGES.saleor);
	const byId = new Map(
		(result.data.products?.edges ?? []).map(({ node }) => [node.id, toProduct(node, channel.id)]),
	);
	return {
		status: "ok",
		data: {
			products: ids.flatMap((id) => (byId.has(id) ? [byId.get(id)!] : [])),
			missing: ids.filter((id) => !byId.has(id)),
		},
	};
}

export async function searchVitrineProducts(
	session: StaffSession,
	channel: VitrineState["channel"],
	search: string,
): Promise<ServiceResult<VitrineProductView[]>> {
	if (!session.can("vitrine.merchandising").allowed) return { status: "forbidden" };
	const result = await session.saleor(VitrineProductSearchDocument, {
		variables: { channel: channel.slug, search: search.trim().slice(0, 100) || null },
	});
	if (!result.ok)
		return result.error.kind === "forbidden" ? { status: "forbidden" } : unavailable(MESSAGES.saleor);
	return {
		status: "ok",
		data: (result.data.products?.edges ?? []).map(({ node }) => toProduct(node, channel.id)),
	};
}

/** What automatic mode shows: the 8 newest creations visible on the shop (creation date). */
export async function readAutomaticSelection(
	session: StaffSession,
	channel: VitrineState["channel"],
): Promise<ServiceResult<VitrineProductView[]>> {
	if (!session.can("vitrine.merchandising").allowed) return { status: "forbidden" };
	const result = await session.saleor(VitrineLatestProductsDocument, {
		variables: { channel: channel.slug },
	});
	if (!result.ok)
		return result.error.kind === "forbidden" ? { status: "forbidden" } : unavailable(MESSAGES.saleor);
	return {
		status: "ok",
		data: (result.data.products?.edges ?? [])
			.map(({ node }) => toProduct(node, channel.id))
			.filter((product) => product.availability === "available")
			.slice(0, LIMITS.featuredProducts),
	};
}

/* --------------------------------------------- editor starting values */

const home = defaultStorefrontContent.surfaces.homepage;
const about = defaultStorefrontContent.surfaces.about;

export function heroDraft(settings: StorefrontSettings) {
	return settings.hero
		? {
				heading: settings.hero.heading,
				subheading: settings.hero.subheading,
				ctaLabel: settings.hero.ctaLabel,
				destination: settings.hero.destination,
				imageSource: settings.hero.imageSource,
				image: settings.hero.image,
			}
		: {
				heading: home.hero.heading,
				subheading: home.hero.subheading,
				ctaLabel: home.hero.primaryCtaLabel,
				destination: { type: "all" as const },
				// Today's banner shows the signature motif; choosing a collection as the destination
				// switches a new banner to that collection's image (editor).
				imageSource: "signature" as const,
				image: null,
			};
}

export const DEFAULT_HERO_EYEBROW = home.hero.eyebrow ?? "";

export function announcementDraft(settings: StorefrontSettings) {
	const bar = defaultStorefrontContent.chrome.announcementBar;
	return settings.announcement
		? { enabled: settings.announcement.enabled, message: settings.announcement.message }
		: { enabled: (bar.enabled as boolean | undefined) ?? true, message: bar.message };
}

export function aboutDraft(settings: StorefrontSettings) {
	return settings.about
		? {
				title: settings.about.title,
				intro: settings.about.intro,
				body: settings.about.body,
				image: settings.about.image,
			}
		: { title: about.title, intro: about.intro, body: about.paragraphs.join("\n\n"), image: null };
}

export function contactDraft(settings: StorefrontSettings, settlement: MerchantSettlementSettings) {
	const defaultHandle = normalizeInstagram(defaultStorefrontContent.contact.instagram);
	return {
		instagram: settings.instagram === undefined ? defaultHandle : settings.instagram,
		// No default TikTok account: the link appears only once the merchant enters one.
		tiktok: settings.tiktok ?? null,
		email: settings.email === undefined ? defaultStorefrontContent.contact.email : settings.email,
		whatsapp: settlement.whatsapp,
	};
}

/** Section key → its saved `rev` ("none" when never saved): the stale-form token. */
export function sectionRev(
	settings: StorefrontSettings,
	section: "hero" | "announcement" | "featuredCollections" | "featuredProducts" | "about",
) {
	return settings[section]?.rev ?? "none";
}
