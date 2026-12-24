import "server-only";

import {
	CatalogueMenuReferencesDocument,
	CataloguePageReferencesDocument,
	CatalogueReferenceModelsDocument,
	VitrineSettingsDocument,
} from "@studio/gql/graphql";
import { getStudioEnv } from "@studio/lib/env";
import { defaultStorefrontContent } from "@/lib/content/defaults";
import {
	STOREFRONT_SETTINGS_KEY_LIST,
	parseStorefrontSettings,
	type StorefrontSettings,
} from "@/lib/merchant-settings/storefront";
import type { StaffSession } from "@studio/lib/auth/session";
import type { ProtectedReference } from "@studio/lib/categories/rules";
import { collectPages } from "@studio/lib/metrics/pagination";
import { MESSAGES, unavailable, type ServiceResult } from "./result";

type Target = { kind: "category" | "collection"; id: string; slug: string };
type MenuItem = {
	name: string;
	category?: { id: string } | null;
	collection?: { id: string } | null;
	children?: MenuItem[] | null;
};

/**
 * The homepage settings that name a collection: « Ma vitrine » (saved in the Studio channel's
 * metadata, by id) and, when a section was never saved there, the storefront's own content
 * configuration (code defaults, by slug) — the same precedence the homepage renders with.
 */
export function homepageCollectionReferences(
	target: { id: string; slug: string } | string,
	homepage: {
		hero: { collectionSlug: string };
		featuredCollections: { collectionSlugs: readonly string[] };
	} = defaultStorefrontContent.surfaces.homepage,
	settings: StorefrontSettings = { revision: null },
): ProtectedReference[] {
	const { id, slug } = typeof target === "string" ? { id: "", slug: target } : target;
	const references: ProtectedReference[] = [];
	const hero = settings.hero
		? settings.hero.destination.type === "collection" && settings.hero.destination.collectionId === id
		: homepage.hero.collectionSlug.trim() === slug;
	if (hero) references.push({ kind: "homepage", label: "Bannière principale", href: "/vitrine/banniere" });
	const featured = settings.featuredCollections
		? settings.featuredCollections.collectionIds.includes(id)
		: homepage.featuredCollections.collectionSlugs.some((entry) => entry.trim() === slug);
	if (featured)
		references.push({ kind: "homepage", label: "Collections à la une", href: "/vitrine/collections" });
	return references;
}

/** A product chosen in « À découvrir » (kept while automatic mode is on, so still protected). */
export function homepageProductReferences(
	productId: string,
	settings: StorefrontSettings,
): ProtectedReference[] {
	return settings.featuredProducts?.productIds.includes(productId)
		? [{ kind: "homepage", label: "À découvrir", href: "/vitrine/a-decouvrir" }]
		: [];
}

/**
 * The saved « Ma vitrine » settings, read from Saleor just before a deletion (channel public
 * metadata: readable by any staff account). An unreadable answer is a refusal, never "none".
 */
export async function readHomepageSettings(session: StaffSession): Promise<StorefrontSettings | null> {
	const result = await session.saleor(VitrineSettingsDocument, {
		variables: { slug: getStudioEnv().channel, keys: [...STOREFRONT_SETTINGS_KEY_LIST] },
	});
	if (!result.ok || !result.data.channel) return null;
	return parseStorefrontSettings(result.data.channel.metafields as Record<string, string> | null);
}

/**
 * Everything Saleor would silently delete or break with the entity, read just before deleting:
 * menu links, content-page references (homepage merchandising) and the homepage settings.
 *
 * Unpublished content pages are readable only with MANAGE_PAGES. Without it, if any
 * content-page model can reference this kind of entity, a reference could be hidden: the
 * result then contains an `unverified` entry, which blocks the deletion (fail safe).
 */
export async function readProtectedReferences(
	session: StaffSession,
	target: Target,
): Promise<ServiceResult<ProtectedReference[]>> {
	if (!session.can("catalogue.manage").allowed) return { status: "forbidden" };
	const readsDrafts = session.identity.permissions?.has("MANAGE_PAGES") ?? false;
	const [menus, models, pages, settings] = await Promise.all([
		session.saleor(CatalogueMenuReferencesDocument, {}),
		session.saleor(CatalogueReferenceModelsDocument, {}),
		collectPages(async (after) => {
			const result = await session.saleor(CataloguePageReferencesDocument, { variables: { after } });
			if (!result.ok) return { error: result.error };
			const connection = result.data.pages;
			return {
				items: (connection?.edges ?? []).map(({ node }) => node),
				hasNextPage: connection?.pageInfo.hasNextPage ?? false,
				endCursor: connection?.pageInfo.endCursor ?? null,
			};
		}, 10),
		target.kind === "collection" ? readHomepageSettings(session) : Promise.resolve({ revision: null }),
	]);
	if (!menus.ok)
		return menus.error.kind === "forbidden" ? { status: "forbidden" } : unavailable(MESSAGES.saleor);
	// Any doubt is a refusal: an unreadable list never counts as "no reference".
	if (!models.ok || !pages.ok || !settings) return unavailable(MESSAGES.saleor);

	const references: ProtectedReference[] = [];
	const links = (item: MenuItem) =>
		target.kind === "category" ? item.category?.id === target.id : item.collection?.id === target.id;
	for (const { node: menu } of menus.data.menus?.edges ?? []) {
		const walk = (items: readonly MenuItem[] | null | undefined): boolean =>
			(items ?? []).some((item) => links(item) || walk(item.children));
		if (walk(menu.items as MenuItem[] | null)) references.push({ kind: "menu", label: menu.name });
	}

	const entity = target.kind === "category" ? "CATEGORY" : "COLLECTION";
	for (const page of pages.items) {
		const uses = page.attributes.some(
			(assigned) =>
				assigned.attribute.inputType === "REFERENCE" &&
				assigned.attribute.entityType === entity &&
				assigned.values.some((value) => value.reference === target.id),
		);
		if (uses)
			references.push({ kind: "page", label: page.isPublished ? page.title : `${page.title} (non publiée)` });
	}

	if (!readsDrafts) {
		const referencingModels = (models.data.attributes?.edges ?? [])
			.map(({ node }) => node)
			.filter((attribute) => attribute.inputType === "REFERENCE" && attribute.entityType === entity);
		if (referencingModels.length > 0)
			references.push({
				kind: "unverified",
				label: referencingModels.map((attribute) => attribute.name).join(", "),
			});
	}

	if (target.kind === "collection")
		references.push(
			...homepageCollectionReferences(target, defaultStorefrontContent.surfaces.homepage, settings),
		);
	return { status: "ok", data: references };
}
