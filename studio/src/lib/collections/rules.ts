/**
 * Collection rules (pure): one publication rule for badges, counters and quick views; list
 * parameters; product selection; reordering checks.
 *
 * A collection is global in Saleor; its publication is per channel. Studio reads and writes
 * only the Studio channel's listing.
 */
import { searchable, SALEOR_ID } from "@studio/lib/catalogue/ids";
import type { StatusTone } from "@studio/ui/status-badge";

export const COLLECTION_LIMITS = {
	name: 250,
	description: 5000,
	/** Products added in one operation. */
	add: 50,
	/** Products shown and managed on a collection page. */
	products: 500,
} as const;

/* ---------------------------------------------------------------- publication */

export type CollectionPublication = "publiee" | "brouillon";

export const COLLECTION_STATUSES: Record<CollectionPublication, { label: string; tone: StatusTone }> = {
	publiee: { label: "Publiée", tone: "success" },
	brouillon: { label: "Brouillon", tone: "neutral" },
};

type Listing = { channel: { slug: string }; isPublished: boolean; publishedAt?: string | null };

/**
 * « Publiée » when the Studio channel's listing is published and its publication date (if
 * any) has passed — what the storefront shows. Anything else, including no listing in the
 * channel, is « Brouillon ».
 */
export function collectionPublication(
	listings: readonly Listing[] | null | undefined,
	channel: string,
	now: number = Date.now(),
): CollectionPublication {
	const listing = (listings ?? []).find((entry) => entry.channel.slug === channel);
	if (!listing?.isPublished) return "brouillon";
	if (listing.publishedAt && Date.parse(listing.publishedAt) > now) return "brouillon";
	return "publiee";
}

/* ------------------------------------------------------------------ the list */

export const COLLECTION_VIEWS = {
	publiees: { label: "Publiées", status: "publiee" },
	brouillons: { label: "Brouillons", status: "brouillon" },
} as const satisfies Record<string, { label: string; status: CollectionPublication }>;
export type CollectionView = keyof typeof COLLECTION_VIEWS;

export const COLLECTION_PAGE_SIZES = [20, 50, 100] as const;
export const DEFAULT_COLLECTION_PAGE_SIZE = 20;

export type CollectionListParams = {
	q?: string;
	vue?: CollectionView;
	page?: number;
	par?: (typeof COLLECTION_PAGE_SIZES)[number];
};

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

export function parseCollectionListParams(
	raw: Record<string, string | string[] | undefined>,
): CollectionListParams {
	const q = first(raw.q)?.trim().slice(0, 100) || undefined;
	const vue = first(raw.vue);
	const page = Number(first(raw.page));
	const par = Number(first(raw.par));
	return {
		q,
		vue: vue && vue in COLLECTION_VIEWS ? (vue as CollectionView) : undefined,
		page: Number.isInteger(page) && page > 1 && page < 10_000 ? page : undefined,
		par: (COLLECTION_PAGE_SIZES as readonly number[]).includes(par)
			? (par as CollectionListParams["par"])
			: undefined,
	};
}

export function collectionListHref(
	params: CollectionListParams,
	changes: Partial<Record<keyof CollectionListParams, string | number | undefined>> = {},
): string {
	const merged: Record<string, string | number | undefined> = { ...params, ...changes };
	// Changing the view, search or page size starts again on page 1.
	if ("vue" in changes || "q" in changes || "par" in changes) merged.page = changes.page;
	const query = new URLSearchParams();
	for (const key of ["q", "vue", "par", "page"] as const) {
		const value = merged[key];
		if (value !== undefined && value !== "") query.set(key, String(value));
	}
	const search = query.toString();
	return search ? `/catalogue/collections?${search}` : "/catalogue/collections";
}

export type CollectionRowInput = { name: string; status: CollectionPublication };

/** Counters and quick views come from the same rows and the same rule. */
export function collectionCounts(rows: readonly CollectionRowInput[]) {
	return {
		all: rows.length,
		publiees: rows.filter((row) => row.status === "publiee").length,
		brouillons: rows.filter((row) => row.status === "brouillon").length,
	};
}

export function filterCollections<T extends CollectionRowInput>(
	rows: readonly T[],
	params: CollectionListParams,
): T[] {
	const needle = params.q ? searchable(params.q) : "";
	return rows.filter(
		(row) =>
			(!params.vue || row.status === COLLECTION_VIEWS[params.vue].status) &&
			(!needle || searchable(row.name).includes(needle)),
	);
}

export function paginate<T>(rows: readonly T[], page: number, size: number) {
	const pages = Math.max(1, Math.ceil(rows.length / size));
	const current = Math.min(Math.max(1, page), pages);
	return { rows: rows.slice((current - 1) * size, current * size), page: current, pages };
}

/* ------------------------------------------------------------ products inside */

/** Products to add: unique, well-formed, not already in the collection (no duplicates). */
export function planAdd(
	requested: unknown,
	currentIds: readonly string[],
): { ok: true; toAdd: string[]; already: number } | { ok: false; message: string } {
	if (!Array.isArray(requested) || requested.length === 0)
		return { ok: false, message: "Sélectionnez au moins un produit." };
	if (requested.length > COLLECTION_LIMITS.add)
		return { ok: false, message: `${COLLECTION_LIMITS.add} produits au maximum par ajout.` };
	if (requested.some((id) => typeof id !== "string" || !SALEOR_ID.test(id)))
		return { ok: false, message: "Sélection de produits invalide." };
	const unique = [...new Set(requested as string[])];
	const current = new Set(currentIds);
	const toAdd = unique.filter((id) => !current.has(id));
	if (currentIds.length + toAdd.length > COLLECTION_LIMITS.products)
		return {
			ok: false,
			message: `Une collection gérée dans le Studio compte ${COLLECTION_LIMITS.products} produits au maximum.`,
		};
	return { ok: true, toAdd, already: unique.length - toAdd.length };
}

/** Products to remove: only ones actually in the collection. */
export function planRemove(
	requested: unknown,
	currentIds: readonly string[],
): { ok: true; toRemove: string[] } | { ok: false; message: string } {
	if (!Array.isArray(requested) || requested.length === 0 || requested.length > COLLECTION_LIMITS.products)
		return { ok: false, message: "Sélectionnez au moins un produit." };
	if (requested.some((id) => typeof id !== "string" || !SALEOR_ID.test(id)))
		return { ok: false, message: "Sélection de produits invalide." };
	const current = new Set(currentIds);
	const toRemove = [...new Set(requested as string[])].filter((id) => current.has(id));
	if (toRemove.length === 0)
		return { ok: false, message: "Ces produits ne sont déjà plus dans la collection." };
	return { ok: true, toRemove };
}

/**
 * One step up or down, from the order the merchant saw. Refused when Saleor's order is no
 * longer that one (someone else reordered, or products were added without a position), so
 * a move never lands somewhere unexpected.
 */
export function planMove(input: {
	currentIds: readonly string[];
	expectedIds: unknown;
	productId: unknown;
	direction: unknown;
}): { ok: true; productId: string; delta: -1 | 1 } | { ok: false; message: string; stale?: boolean } {
	const { currentIds } = input;
	if (typeof input.productId !== "string" || !currentIds.includes(input.productId))
		return {
			ok: false,
			message: "Ce produit n'est plus dans la collection. Rechargez la page.",
			stale: true,
		};
	if (input.direction !== "up" && input.direction !== "down")
		return { ok: false, message: "Déplacement invalide." };
	const expected = Array.isArray(input.expectedIds) ? input.expectedIds : null;
	if (
		!expected ||
		expected.length !== currentIds.length ||
		expected.some((id, index) => id !== currentIds[index])
	)
		return {
			ok: false,
			message: "L'ordre de la collection a changé entre-temps. La page affiche maintenant l'ordre actuel.",
			stale: true,
		};
	const index = currentIds.indexOf(input.productId);
	const delta = input.direction === "up" ? -1 : 1;
	if (index + delta < 0 || index + delta >= currentIds.length)
		return { ok: false, message: "Ce produit est déjà à cette extrémité de la collection." };
	return { ok: true, productId: input.productId, delta };
}

/** The order expected after a move (what Saleor must return). */
export function movedOrder(ids: readonly string[], productId: string, delta: -1 | 1): string[] {
	const next = [...ids];
	const index = next.indexOf(productId);
	const target = index + delta;
	[next[index], next[target]] = [next[target]!, next[index]!];
	return next;
}

/* ------------------------------------------------------------- browser input */

export type CleanCollectionForm = {
	name: string;
	description: string;
	descriptionChanged: boolean;
	requestId: string | null;
};

const text = (value: unknown) => (typeof value === "string" ? value : "");

export function checkCollectionForm(
	raw: unknown,
	mode: "create" | "update",
): { ok: true; value: CleanCollectionForm } | { ok: false; fieldErrors: Record<string, string> } {
	const input = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
	const name = text(input.name).replace(/\s+/g, " ").trim();
	const description = text(input.description).replace(/\r\n?/g, "\n").trim();
	const fieldErrors: Record<string, string> = {};
	if (!name) fieldErrors.name = "Donnez un nom à la collection.";
	else if (name.length > COLLECTION_LIMITS.name)
		fieldErrors.name = `${COLLECTION_LIMITS.name} caractères au maximum.`;
	if (description.length > COLLECTION_LIMITS.description)
		fieldErrors.description = `${COLLECTION_LIMITS.description} caractères au maximum.`;
	if (Object.keys(fieldErrors).length > 0) return { ok: false, fieldErrors };
	const requestId = text(input.requestId);
	return {
		ok: true,
		value: {
			name,
			description,
			descriptionChanged: mode === "create" || input.descriptionChanged === true,
			requestId: /^[A-Za-z0-9-]{16,64}$/.test(requestId) ? requestId : null,
		},
	};
}
