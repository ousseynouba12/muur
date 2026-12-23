import "server-only";

import {
	CatalogueMenuReferencesDocument,
	CataloguePageReferencesDocument,
	CatalogueReferenceModelsDocument,
} from "@studio/gql/graphql";
import { defaultStorefrontContent } from "@/lib/content/defaults";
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
 * The storefront's homepage settings that name collections by slug: the main banner and the
 * featured collections. Today they come from the storefront's content configuration (code
 * defaults, overlaid later by « Ma vitrine »); this is the same object the homepage renders.
 */
export function homepageCollectionReferences(
	slug: string,
	homepage: {
		hero: { collectionSlug: string };
		featuredCollections: { collectionSlugs: readonly string[] };
	} = defaultStorefrontContent.surfaces.homepage,
): ProtectedReference[] {
	const references: ProtectedReference[] = [];
	if (homepage.hero.collectionSlug.trim() === slug)
		references.push({ kind: "homepage", label: "Bannière principale" });
	if (homepage.featuredCollections.collectionSlugs.some((entry) => entry.trim() === slug))
		references.push({ kind: "homepage", label: "Collections à la une" });
	return references;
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
	const [menus, models, pages] = await Promise.all([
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
	]);
	if (!menus.ok)
		return menus.error.kind === "forbidden" ? { status: "forbidden" } : unavailable(MESSAGES.saleor);
	// Any doubt is a refusal: an unreadable list never counts as "no reference".
	if (!models.ok || !pages.ok) return unavailable(MESSAGES.saleor);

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

	if (target.kind === "collection") references.push(...homepageCollectionReferences(target.slug));
	return { status: "ok", data: references };
}
