/**
 * Hierarchical Saleor categories for navigation.
 *
 * Saleor categories form a tree (`parent` / `children`, `level` 0 = root). Collections
 * are a separate, editorial concept and never appear here. Saleor has no native
 * merchant-defined category order — siblings keep the query order (name A→Z). A custom
 * order would live in category metadata (see docs/murideen/README.md).
 */

export type FlatCategory = {
	id: string;
	parentId: string | null;
	name: string;
	/** Canonical Saleor slug. */
	slug: string;
	/** Locale-aware slug used in URLs. */
	urlSlug: string;
	/** Channel-visible products, descendants included. */
	productCount: number;
};

export type CategoryNode = {
	id: string;
	name: string;
	slug: string;
	urlSlug: string;
	/** Path below `/{locale}/{channel}`. */
	href: string;
	children: CategoryNode[];
};

/** Navigation never goes deeper than this, whatever the data says. */
export const CATEGORY_TREE_MAX_DEPTH = 4;

/**
 * Build the visible tree: categories with no channel-visible products are dropped (their
 * whole branch is empty, since counts include descendants). Defensive against bad data —
 * cycles, self-parents, duplicate ids and orphans (parent missing from the list) are
 * never rendered, and depth is capped.
 */
export function buildCategoryTree(
	flat: readonly FlatCategory[],
	maxDepth: number = CATEGORY_TREE_MAX_DEPTH,
): CategoryNode[] {
	const byId = new Map<string, FlatCategory>();
	for (const category of flat) {
		if (!byId.has(category.id)) byId.set(category.id, category);
	}

	const childrenOf = new Map<string, FlatCategory[]>();
	const roots: FlatCategory[] = [];
	for (const category of byId.values()) {
		if (category.productCount <= 0) continue;
		if (!category.parentId) {
			roots.push(category);
			continue;
		}
		if (category.parentId === category.id || !byId.has(category.parentId)) continue; // self-loop / orphan
		const siblings = childrenOf.get(category.parentId) ?? [];
		siblings.push(category);
		childrenOf.set(category.parentId, siblings);
	}

	const visited = new Set<string>();
	const toNode = (category: FlatCategory, depth: number): CategoryNode | null => {
		if (visited.has(category.id)) return null; // cycle guard
		visited.add(category.id);
		const children =
			depth + 1 < maxDepth
				? (childrenOf.get(category.id) ?? [])
						.map((child) => toNode(child, depth + 1))
						.filter((node): node is CategoryNode => node !== null)
				: [];
		return {
			id: category.id,
			name: category.name,
			slug: category.slug,
			urlSlug: category.urlSlug,
			href: `/categories/${category.urlSlug}`,
			children,
		};
	};

	return roots.map((root) => toNode(root, 0)).filter((node): node is CategoryNode => node !== null);
}

function matches(node: CategoryNode, slug: string): boolean {
	return node.slug === slug || node.urlSlug === slug;
}

/** Root → … → target, or `[]` when the slug is not in the visible tree. */
export function findCategoryPath(tree: readonly CategoryNode[], slug: string): CategoryNode[] {
	for (const node of tree) {
		if (matches(node, slug)) return [node];
		const below = findCategoryPath(node.children, slug);
		if (below.length > 0) return [node, ...below];
	}
	return [];
}

/**
 * Pill row for a category page.
 * - Has children → "Toutes" = this category (descendants included) + its children.
 * - Leaf with a parent → "Toutes" = the parent + the siblings (current one active).
 * - Root without children → `null` (row hidden).
 */
export function getCategoryPillNav(
	tree: readonly CategoryNode[],
	slug: string,
): { all: CategoryNode; items: CategoryNode[]; activeId: string } | null {
	const path = findCategoryPath(tree, slug);
	const current = path.at(-1);
	if (!current) return null;
	if (current.children.length > 0) {
		return { all: current, items: current.children, activeId: current.id };
	}
	const parent = path.at(-2);
	if (!parent) return null;
	return { all: parent, items: parent.children, activeId: current.id };
}
