/**
 * In-memory Saleor catalogue for tests (categories, collections, menus, content pages).
 * Mirrors the Saleor behaviours Studio relies on, including the dangerous ones:
 * categoryDelete removes the whole subtree; products added to a collection have no position
 * (shown first by the COLLECTION sort, counted last by collectionReorderProducts).
 */
import { vi } from "vitest";

export const CHANNEL = { id: "Q2hhbm5lbDox", slug: "boutique" };
const id = (kind: string, n: number) => btoa(`${kind}:${n}`);
export const cat = (n: number) => id("Category", n);
export const col = (n: number) => id("Collection", n);
export const prod = (n: number) => id("Product", n);

type Category = {
	id: string;
	name: string;
	slug: string;
	parentId: string | null;
	description: string | null;
	image: boolean;
};
type Product = { id: string; name: string; categoryId: string; listed: boolean };
type Collection = {
	id: string;
	name: string;
	slug: string;
	description: string | null;
	image: boolean;
	listings: { channel: { id: string; slug: string }; isPublished: boolean; publishedAt: string | null }[];
	members: { productId: string; sortOrder: number | null }[];
};
type MenuItem = {
	name: string;
	category: { id: string } | null;
	collection: { id: string } | null;
	children?: MenuItem[];
};

export function fakeCatalogue() {
	const state = {
		categories: new Map<string, Category>(),
		products: new Map<string, Product>(),
		collections: new Map<string, Collection>(),
		menus: [] as { name: string; items: MenuItem[] }[],
		pages: [] as { title: string; isPublished: boolean; references: { entity: string; id: string }[] }[],
		/** Content-page REFERENCE attributes (page-type models) and what they may point to. */
		models: [] as { name: string; entityType: string }[],
		/** The account can read unpublished pages (MANAGE_PAGES). */
		readsDrafts: false,
		/** Studio channel public metadata (« Ma vitrine » settings). */
		channelMetadata: {} as Record<string, string>,
		calls: [] as { name: string; variables: Record<string, unknown> }[],
		/** Operation name (or `StudioProductSetCategory:<productId>`) that fails once. */
		failOnce: new Set<string>(),
		next: 100,
	};

	const addCategory = (n: number, name: string, parent: number | null = null) =>
		state.categories.set(cat(n), {
			id: cat(n),
			name,
			slug: name.toLowerCase().replace(/\W+/g, "-"),
			parentId: parent === null ? null : cat(parent),
			description: null,
			image: false,
		});
	const addProduct = (n: number, name: string, category: number, listed = true) =>
		state.products.set(prod(n), { id: prod(n), name, categoryId: cat(category), listed });
	const addCollection = (n: number, name: string, products: number[] = [], published = false) =>
		state.collections.set(col(n), {
			id: col(n),
			name,
			slug: name.toLowerCase().replace(/\W+/g, "-"),
			description: null,
			image: false,
			listings: published ? [{ channel: CHANNEL, isPublished: true, publishedAt: null }] : [],
			members: products.map((p, index) => ({ productId: prod(p), sortOrder: index + 1 })),
		});

	const descendants = (categoryId: string): string[] => {
		const children = [...state.categories.values()].filter((c) => c.parentId === categoryId);
		return children.flatMap((child) => [child.id, ...descendants(child.id)]);
	};
	const subtreeProducts = (categoryId: string) => {
		const ids = new Set([categoryId, ...descendants(categoryId)]);
		return [...state.products.values()].filter((p) => ids.has(p.categoryId));
	};
	const row = (p: Product) => ({
		id: p.id,
		name: p.name,
		created: "2026-12-01T10:00:00Z",
		thumbnail: null,
		category: { id: p.categoryId, name: state.categories.get(p.categoryId)?.name ?? "?" },
		channelListings: p.listed ? [{ channel: { slug: CHANNEL.slug }, isPublished: true }] : [],
		variants: [
			{
				id: `${p.id}-v`,
				trackInventory: true,
				channelListings: p.listed
					? [{ channel: { slug: CHANNEL.slug }, price: { amount: 10_000, currency: "XOF" } }]
					: [],
				stocks: [{ warehouse: { id: "w1" }, quantity: 5, quantityAllocated: 0, quantityReserved: 0 }],
			},
		],
	});
	/** Saleor's COLLECTION sort: products without a position first (by id), then by position. */
	const displayOrder = (collection: Collection) =>
		[...collection.members].sort((a, b) => {
			const ka = a.sortOrder ?? -Infinity;
			const kb = b.sortOrder ?? -Infinity;
			return ka === kb ? a.productId.localeCompare(b.productId) : ka - kb;
		});
	const connection = <T>(items: T[]) => ({
		totalCount: items.length,
		pageInfo: { hasNextPage: false, endCursor: null, hasPreviousPage: false, startCursor: null },
		edges: items.map((node) => ({ node })),
	});
	const ok = (key: string, payload: Record<string, unknown> = {}) => ({ [key]: { errors: [], ...payload } });
	const err = (key: string, code = "INVALID") => ({
		[key]: { errors: [{ code, field: null, message: "x" }] },
	});

	const handlers: Record<string, (v: Record<string, unknown>) => unknown> = {
		VitrineSettings: (v) => ({
			channel: {
				...CHANNEL,
				currencyCode: "XOF",
				metafields: Object.fromEntries(
					((v.keys as string[]) ?? []).flatMap((key) =>
						state.channelMetadata[key] !== undefined ? [[key, state.channelMetadata[key]]] : [],
					),
				),
			},
		}),
		DashboardChannel: () => ({
			channel: { ...CHANNEL, currencyCode: "XOF", warehouses: [{ id: "w1", name: "Dakar" }], settlement: [] },
		}),
		CategoriesTree: () => ({
			categories: connection(
				[...state.categories.values()].map((c) => ({
					id: c.id,
					name: c.name,
					slug: c.slug,
					level: 0,
					parent: c.parentId ? { id: c.parentId } : null,
					backgroundImage: c.image ? { url: "https://img/c.webp", alt: c.name } : null,
					products: { totalCount: subtreeProducts(c.id).length },
				})),
			),
		}),
		CategoryDetail: (v) => {
			const c = state.categories.get(v.id as string);
			if (!c) return { category: null };
			const children = [...state.categories.values()].filter((child) => child.parentId === c.id);
			return {
				category: {
					id: c.id,
					name: c.name,
					slug: c.slug,
					level: 0,
					description: c.description,
					updatedAt: "2026-12-01T10:00:00Z",
					parent: c.parentId ? { id: c.parentId } : null,
					backgroundImage: c.image ? { url: "https://img/c.webp", alt: c.name } : null,
					products: { totalCount: subtreeProducts(c.id).length },
					children: connection(
						children.map((child) => ({
							id: child.id,
							name: child.name,
							products: { totalCount: subtreeProducts(child.id).length },
						})),
					),
				},
			};
		},
		CategoryProducts: (v) => ({
			category: { products: connection(subtreeProducts(v.id as string).map(row)) },
		}),
		CatalogueMenuReferences: () => ({ menus: connection(state.menus) }),
		CatalogueReferenceModels: () => ({
			attributes: connection(
				state.models.map((model) => ({
					name: model.name,
					inputType: "REFERENCE",
					entityType: model.entityType,
				})),
			),
		}),
		// Saleor hides unpublished pages from accounts without MANAGE_PAGES.
		CataloguePageReferences: () => ({
			pages: connection(
				state.pages
					.filter((page) => page.isPublished || state.readsDrafts)
					.map((page) => ({
						title: page.title,
						isPublished: page.isPublished,
						attributes: page.references.map((reference) => ({
							attribute: { name: "Featured", inputType: "REFERENCE", entityType: reference.entity },
							values: [{ reference: reference.id }],
						})),
					})),
			),
		}),
		StudioCategoryCreate: (v) => {
			if (v.parent && !state.categories.has(v.parent as string)) return err("categoryCreate", "NOT_FOUND");
			const n = state.next++;
			addCategory(n, v.name as string, v.parent ? Number(atob(v.parent as string).split(":")[1]) : null);
			return ok("categoryCreate", { category: { id: cat(n), slug: `slug-${n}` } });
		},
		StudioCategoryUpdate: (v) => {
			const c = state.categories.get(v.id as string)!;
			const input = v.input as { name?: string; description?: string };
			if (input.name) c.name = input.name;
			if ("description" in input) c.description = input.description ?? null;
			return ok("categoryUpdate", { category: { id: c.id } });
		},
		StudioCategoryImageSet: (v) => {
			state.categories.get(v.id as string)!.image = true;
			return ok("categoryUpdate", { category: { id: v.id } });
		},
		StudioCategoryImageRemove: (v) => {
			state.categories.get(v.id as string)!.image = false;
			return ok("categoryUpdate", { category: { id: v.id } });
		},
		// Saleor's real behaviour: the subtree goes, products lose their category.
		StudioCategoryDelete: (v) => {
			for (const doomed of [v.id as string, ...descendants(v.id as string)]) state.categories.delete(doomed);
			return ok("categoryDelete", { category: { id: v.id } });
		},
		StudioProductSetCategory: (v) => {
			const p = state.products.get(v.id as string);
			if (!p) return err("productUpdate", "NOT_FOUND");
			p.categoryId = v.category as string;
			return ok("productUpdate", { product: { id: p.id, category: { id: p.categoryId } } });
		},
		CollectionsList: () => ({
			collections: connection(
				[...state.collections.values()].map((c) => ({
					id: c.id,
					name: c.name,
					slug: c.slug,
					backgroundImage: c.image ? { url: "https://img/k.webp", alt: c.name } : null,
					channelListings: c.listings,
					products: { totalCount: c.members.length },
				})),
			),
		}),
		CollectionDetail: (v) => {
			const c = state.collections.get(v.id as string);
			return {
				collection: c
					? {
							id: c.id,
							name: c.name,
							slug: c.slug,
							description: c.description,
							backgroundImage: c.image ? { url: "https://img/k.webp", alt: c.name } : null,
							channelListings: c.listings,
						}
					: null,
			};
		},
		CollectionProducts: (v) => {
			const c = state.collections.get(v.id as string);
			return {
				collection: c
					? { products: connection(displayOrder(c).map((m) => row(state.products.get(m.productId)!))) }
					: null,
			};
		},
		CollectionProductSearch: () => ({ products: connection([...state.products.values()].map(row)) }),
		StudioCollectionCreate: (v) => {
			const n = state.next++;
			addCollection(n, v.name as string);
			return ok("collectionCreate", { collection: { id: col(n), slug: `slug-${n}` } });
		},
		StudioCollectionUpdate: (v) => {
			const c = state.collections.get(v.id as string)!;
			const input = v.input as { name?: string; description?: string };
			if (input.name) c.name = input.name;
			if ("description" in input) c.description = input.description ?? null;
			return ok("collectionUpdate", { collection: { id: c.id } });
		},
		StudioCollectionNotify: (v) => ok("collectionUpdate", { collection: { id: v.id } }),
		StudioCollectionImageSet: (v) => {
			state.collections.get(v.id as string)!.image = true;
			return ok("collectionUpdate", { collection: { id: v.id } });
		},
		StudioCollectionImageRemove: (v) => {
			state.collections.get(v.id as string)!.image = false;
			return ok("collectionUpdate", { collection: { id: v.id } });
		},
		StudioCollectionPublication: (v) => {
			const c = state.collections.get(v.id as string)!;
			const channel = v.channel === CHANNEL.id ? CHANNEL : { id: v.channel as string, slug: "autre" };
			const listing = c.listings.find((entry) => entry.channel.id === channel.id);
			if (listing) listing.isPublished = v.published as boolean;
			else c.listings.push({ channel, isPublished: v.published as boolean, publishedAt: null });
			return ok("collectionChannelListingUpdate", { collection: { id: c.id } });
		},
		StudioCollectionDelete: (v) => {
			state.collections.delete(v.id as string);
			return ok("collectionDelete", { collection: { id: v.id } });
		},
		StudioCollectionAddProducts: (v) => {
			const c = state.collections.get(v.collection as string)!;
			for (const p of v.products as string[])
				if (!c.members.some((m) => m.productId === p)) c.members.push({ productId: p, sortOrder: null });
			return ok("collectionAddProducts", { collection: { id: c.id } });
		},
		StudioCollectionRemoveProducts: (v) => {
			const c = state.collections.get(v.collection as string)!;
			c.members = c.members.filter((m) => !(v.products as string[]).includes(m.productId));
			return ok("collectionRemoveProducts", { collection: { id: c.id } });
		},
		// Saleor's Reordering: positions computed with unpositioned products LAST.
		StudioCollectionReorder: (v) => {
			const c = state.collections.get(v.id as string)!;
			const internal = [...c.members].sort((a, b) => {
				const ka = a.sortOrder ?? Infinity;
				const kb = b.sortOrder ?? Infinity;
				return ka === kb ? a.productId.localeCompare(b.productId) : ka - kb;
			});
			const ids = internal.map((m) => m.productId);
			for (const move of v.moves as { productId: string; sortOrder: number }[]) {
				const from = ids.indexOf(move.productId);
				if (from < 0) return err("collectionReorderProducts", "NOT_FOUND");
				const to = Math.min(ids.length - 1, Math.max(0, from + move.sortOrder));
				ids.splice(to, 0, ids.splice(from, 1)[0]!);
			}
			c.members = ids.map((productId, index) => ({ productId, sortOrder: index + 1 }));
			return ok("collectionReorderProducts", { collection: { id: c.id } });
		},
	};

	const saleor = vi.fn(
		async (document: { toString(): string }, options?: { variables?: Record<string, unknown> }) => {
			const name = /(?:query|mutation) (\w+)/.exec(document.toString())?.[1] ?? "?";
			const variables = options?.variables ?? {};
			state.calls.push({ name, variables });
			const key = name === "StudioProductSetCategory" ? `${name}:${String(variables.id)}` : name;
			if (state.failOnce.delete(key) || state.failOnce.delete(name))
				return { ok: false, error: { kind: "network", message: "down" } };
			const handler = handlers[name];
			if (!handler) throw new Error(`unexpected ${name}`);
			return { ok: true, data: handler(variables) };
		},
	);
	const mutations = () =>
		state.calls.filter((call) => call.name.startsWith("Studio")).map((call) => call.name);
	const order = (n: number) => displayOrder(state.collections.get(col(n))!).map((m) => m.productId);
	return { state, saleor, addCategory, addProduct, addCollection, mutations, order };
}

export function sessionWith(
	capabilities: string[],
	saleor: ReturnType<typeof fakeCatalogue>["saleor"],
	permissions: string[] = ["MANAGE_PRODUCTS"],
) {
	return {
		identity: { id: "VXNlcjox", permissions: new Set(permissions) },
		can: (capability: string) =>
			capabilities.includes(capability)
				? { allowed: true }
				: { allowed: false, reason: "missing_permission" },
		saleor,
	} as never;
}
