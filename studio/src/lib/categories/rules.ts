/**
 * Category rules (pure): the tree, product counts, search, paths, the deletion rule and the
 * checks applied to everything the browser sends.
 *
 * Saleor facts this relies on:
 * - `category.products.totalCount` counts the category's products AND its subcategories'
 *   (every channel, drafts included); a product belongs to exactly one category, so the
 *   direct count is the total minus the children's totals.
 * - A category's parent is fixed at creation: Saleor has no operation to move a category.
 * - Deleting a category deletes its whole subtree and unpublishes its products everywhere.
 */
import { searchable, SALEOR_ID } from "@studio/lib/catalogue/ids";

export const CATEGORY_LIMITS = {
	name: 250,
	description: 5000,
	/** Products moved in one confirmation (the server moves them one by one). */
	move: 200,
} as const;

export type CategoryImage = { url: string; alt: string | null };

export type CategoryInputNode = {
	id: string;
	name: string;
	slug: string;
	parentId: string | null;
	image: CategoryImage | null;
	/** Saleor's count: this category and every subcategory. */
	total: number;
};

export type CategoryTreeNode = {
	id: string;
	name: string;
	slug: string;
	depth: number;
	image: CategoryImage | null;
	/** Products filed directly in this category. */
	direct: number;
	/** Products of this category and all its subcategories. */
	total: number;
	/** Names from the top-level category down to this one. */
	path: string[];
	children: CategoryTreeNode[];
};

const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, "fr");

/**
 * Parents before children, siblings by name. A node whose parent is missing from the list
 * (should not happen with a complete read) is shown at the top level rather than dropped.
 */
export function buildCategoryTree(nodes: readonly CategoryInputNode[]): CategoryTreeNode[] {
	const ids = new Set(nodes.map((node) => node.id));
	const childrenOf = new Map<string | null, CategoryInputNode[]>();
	for (const node of nodes) {
		const parent = node.parentId && ids.has(node.parentId) ? node.parentId : null;
		childrenOf.set(parent, [...(childrenOf.get(parent) ?? []), node]);
	}
	const build = (parent: string | null, depth: number, path: string[], seen: Set<string>) =>
		[...(childrenOf.get(parent) ?? [])].sort(byName).flatMap((node): CategoryTreeNode[] => {
			if (seen.has(node.id)) return []; // defensive: a cycle in the data never loops
			const nextSeen = new Set(seen).add(node.id);
			const ownPath = [...path, node.name];
			const children = build(node.id, depth + 1, ownPath, nextSeen);
			const childTotal = children.reduce((sum, child) => sum + child.total, 0);
			return [
				{
					id: node.id,
					name: node.name,
					slug: node.slug,
					depth,
					image: node.image,
					total: node.total,
					direct: Math.max(0, node.total - childTotal),
					path: ownPath,
					children,
				},
			];
		});
	return build(null, 0, [], new Set());
}

export function* walkTree(nodes: readonly CategoryTreeNode[]): Generator<CategoryTreeNode> {
	for (const node of nodes) {
		yield node;
		yield* walkTree(node.children);
	}
}

/** The three summary cards. */
export function treeSummary(tree: readonly CategoryTreeNode[]) {
	let all = 0;
	for (const _node of walkTree(tree)) all++;
	return { main: tree.length, sub: all - tree.length, total: all };
}

/**
 * Search by name (accents and case ignored). Matching categories are kept with their
 * ancestors (so they stay in context) and their whole subtree; ancestors are expanded.
 */
export function filterTree(
	tree: readonly CategoryTreeNode[],
	query: string,
): { nodes: CategoryTreeNode[]; matches: Set<string>; expanded: Set<string> } {
	const needle = searchable(query);
	const matches = new Set<string>();
	const expanded = new Set<string>();
	if (!needle) return { nodes: [...tree], matches, expanded };
	const keep = (node: CategoryTreeNode): CategoryTreeNode | null => {
		if (searchable(node.name).includes(needle)) {
			matches.add(node.id);
			return node;
		}
		const children = node.children.map(keep).filter((child): child is CategoryTreeNode => child !== null);
		if (children.length === 0) return null;
		expanded.add(node.id);
		return { ...node, children };
	};
	const nodes = tree.map(keep).filter((node): node is CategoryTreeNode => node !== null);
	return { nodes, matches, expanded };
}

export type CategoryPathOption = { id: string; label: string; depth: number };

/** Every category with its full path ("Robes › Abayas"), in tree order. */
export function categoryPaths(tree: readonly CategoryTreeNode[]): CategoryPathOption[] {
	return [...walkTree(tree)].map((node) => ({
		id: node.id,
		label: node.path.join(" › "),
		depth: node.depth,
	}));
}

export function findInTree(tree: readonly CategoryTreeNode[], id: string): CategoryTreeNode | null {
	for (const node of walkTree(tree)) if (node.id === id) return node;
	return null;
}

/* ------------------------------------------------------------------ deletion */

export type ProtectedReference = {
	/**
	 * menu: a storefront menu link · page: a content page (homepage merchandising) ·
	 * homepage: the storefront's homepage settings (main banner, featured collections) ·
	 * unverified: a content-page model can reference it but unpublished pages cannot be read
	 * with this account, so a reference could be hidden.
	 */
	kind: "menu" | "page" | "homepage" | "unverified";
	label: string;
	/** Where to change it (« Ma vitrine » editor), when Studio has one. */
	href?: string;
};

/**
 * Why a category cannot be deleted (empty list: it can). Saleor would otherwise delete the
 * subcategories, unpublish their products everywhere and drop the menu links.
 */
export function categoryDeletionBlockers(input: {
	totalProducts: number;
	subcategories: number;
	references: readonly ProtectedReference[];
}): string[] {
	const reasons: string[] = [];
	if (input.subcategories > 0)
		reasons.push(
			input.subcategories === 1
				? "Elle contient une sous-catégorie : déplacez ses produits puis supprimez-la d'abord."
				: `Elle contient ${input.subcategories} sous-catégories : déplacez leurs produits puis supprimez-les d'abord.`,
		);
	if (input.totalProducts > 0)
		reasons.push(
			input.totalProducts === 1
				? "Un produit y est encore rangé (brouillons et autres canaux compris) : déplacez-le vers une autre catégorie."
				: `${input.totalProducts} produits y sont encore rangés (brouillons et autres canaux compris) : déplacez-les vers une autre catégorie.`,
		);
	for (const reference of input.references) reasons.push(referenceReason(reference));
	return reasons;
}

function referenceReason(reference: ProtectedReference): string {
	switch (reference.kind) {
		case "menu":
			return `Elle figure dans le menu « ${reference.label} » de la boutique : retirez-la du menu d'abord.`;
		case "page":
			return `Elle est utilisée par la page de contenu « ${reference.label} » : changez ce réglage d'abord.`;
		case "homepage":
			return `Elle est choisie pour la page d'accueil (« ${reference.label} ») : changez ce réglage d'abord dans Ma vitrine.`;
		case "unverified":
			return `Des pages de contenu peuvent y faire référence (« ${reference.label} ») et les pages non publiées ne sont lisibles qu'avec la permission Saleor « Pages », que ce compte n'a pas. Par sécurité, la suppression est réservée à un compte qui l'a.`;
	}
}

/* ------------------------------------------------------------- browser input */

type Problems = Record<string, string>;
export type CleanCategoryForm = {
	name: string;
	description: string;
	/** Only a changed description is written (Saleor's rich text is kept otherwise). */
	descriptionChanged: boolean;
	/** Creation only. */
	parentId: string | null;
	requestId: string | null;
};

const text = (value: unknown) => (typeof value === "string" ? value : "");

export function checkCategoryForm(
	raw: unknown,
	mode: "create" | "update",
): { ok: true; value: CleanCategoryForm } | { ok: false; fieldErrors: Problems } {
	const input = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
	const name = text(input.name).replace(/\s+/g, " ").trim();
	const description = text(input.description).replace(/\r\n?/g, "\n").trim();
	const parentRaw = text(input.parentId).trim();
	const fieldErrors: Problems = {};
	if (!name) fieldErrors.name = "Donnez un nom à la catégorie.";
	else if (name.length > CATEGORY_LIMITS.name)
		fieldErrors.name = `${CATEGORY_LIMITS.name} caractères au maximum.`;
	if (description.length > CATEGORY_LIMITS.description)
		fieldErrors.description = `${CATEGORY_LIMITS.description} caractères au maximum.`;
	if (mode === "create" && parentRaw && !SALEOR_ID.test(parentRaw))
		fieldErrors.parentId = "Catégorie parente introuvable.";
	if (Object.keys(fieldErrors).length > 0) return { ok: false, fieldErrors };
	const requestId = text(input.requestId);
	return {
		ok: true,
		value: {
			name,
			description,
			descriptionChanged: mode === "create" || input.descriptionChanged === true,
			parentId: mode === "create" && parentRaw ? parentRaw : null,
			requestId: /^[A-Za-z0-9-]{16,64}$/.test(requestId) ? requestId : null,
		},
	};
}

/**
 * Products to move from a category to another, re-checked against what Saleor has now.
 * Products no longer directly in the source (moved meanwhile, or by a retry) are reported,
 * never moved blindly.
 */
export function planProductMove(input: {
	sourceId: string;
	destinationId: unknown;
	requested: unknown;
	directProductIds: readonly string[];
	existingCategoryIds: ReadonlySet<string>;
}): { ok: true; destinationId: string; toMove: string[]; gone: number } | { ok: false; message: string } {
	const destination = typeof input.destinationId === "string" ? input.destinationId : "";
	if (!SALEOR_ID.test(destination) || !input.existingCategoryIds.has(destination))
		return { ok: false, message: "Choisissez la catégorie de destination." };
	if (destination === input.sourceId)
		return { ok: false, message: "Choisissez une autre catégorie que celle-ci." };
	if (!Array.isArray(input.requested) || input.requested.length === 0)
		return { ok: false, message: "Sélectionnez au moins un produit." };
	if (input.requested.length > CATEGORY_LIMITS.move)
		return { ok: false, message: `${CATEGORY_LIMITS.move} produits au maximum par déplacement.` };
	const requested = [...new Set(input.requested.filter((id): id is string => typeof id === "string"))];
	if (requested.length !== input.requested.length || requested.some((id) => !SALEOR_ID.test(id)))
		return { ok: false, message: "Sélection de produits invalide." };
	const direct = new Set(input.directProductIds);
	const toMove = requested.filter((id) => direct.has(id));
	return { ok: true, destinationId: destination, toMove, gone: requested.length - toMove.length };
}
