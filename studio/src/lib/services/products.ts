import "server-only";

import { cache } from "react";
import {
	ProductCategoriesDocument,
	ProductCollectionsDocument,
	ProductDetailDocument,
	ProductsCountsDocument,
	ProductsListDocument,
	ProductTypesDocument,
	type AttributeInputTypeEnum,
	type StudioAttributeFragment,
	type StudioProductFragment,
	type StudioProductRowFragment,
} from "@studio/gql/graphql";
import type { StaffSession } from "@studio/lib/auth/session";
import { collectPages } from "@studio/lib/metrics/pagination";
import {
	DEFAULT_PRODUCT_PAGE_SIZE,
	productListFilter,
	productListVariables,
	type ProductListParams,
	type ProductView,
} from "@studio/lib/products/list-query";
import {
	priceRange,
	productIdFromNumber,
	productNumberFromId,
	productStock,
	listingPublished,
	publicationKey,
	richTextToText,
	variantStock,
	type OptionValue,
	type PublicationKey,
	type StockFigures,
} from "@studio/lib/products/rules";
import { figuresStatus, type StockStatus } from "@studio/lib/inventory/rules";
import {
	channelWarehouseSets,
	readStoreChannel,
	unsellableNotice,
	unsellableWarehouses,
	type StoreChannel,
	type UnsellableWarehouse,
} from "./channel";
import { withRecordedProductStock, withRecordedStock } from "./stock-lines";
import { MESSAGES, unavailable, type ServiceResult } from "./result";

/* ----------------------------------------------------------------------- list */

export type ProductRow = {
	id: string;
	number: number;
	name: string;
	thumbnail: { url: string; alt: string | null } | null;
	category: string | null;
	publication: PublicationKey;
	price: { min: number; max: number; currency: string } | null;
	stock: StockFigures & { outOfStock: boolean; untracked: number };
	variants: number;
	/** Listed in the Studio channel at all (products of other channels show « Hors boutique »). */
	inChannel: boolean;
};

/**
 * One product card for Studio's lists, with the store channel's rules (publication, price,
 * stock). Shared by Produits, a category's products and a collection's products.
 */
export function productRowFrom(node: StudioProductRowFragment, channel: StoreChannel): ProductRow | null {
	const number = productNumberFromId(node.id);
	if (number === null) return null;
	const warehouses = channelWarehouseSets(channel);
	const price = priceRange(node.variants, channel.slug);
	return {
		id: node.id,
		number,
		name: node.name,
		thumbnail: node.thumbnail ? { url: node.thumbnail.url, alt: node.thumbnail.alt ?? null } : null,
		category: node.category?.name ?? null,
		publication: publicationKey(node.channelListings, channel.slug, price !== null),
		price,
		stock: productStock(node.variants, warehouses.recorded, warehouses.sellable, warehouses.blocked),
		variants: node.variants?.length ?? 0,
		inChannel: (node.channelListings ?? []).some((listing) => listing.channel.slug === channel.slug),
	};
}

export type ProductsPage = {
	rows: ProductRow[];
	totalCount: number | null;
	pageInfo: {
		hasNextPage: boolean;
		hasPreviousPage: boolean;
		startCursor: string | null;
		endCursor: string | null;
	};
	currency: string;
	/** Shop-wide low-stock threshold (Catalogue → Stocks). */
	threshold: number;
	/** Channel warehouses no delivery or pickup reaches (their stock is not sellable). */
	unsellableWarehouses: UnsellableWarehouse[];
};

const denied = { status: "forbidden" as const };

function failure(kind: string) {
	return kind === "forbidden" ? denied : unavailable(MESSAGES.saleor);
}

async function catalogueChannel(session: StaffSession): Promise<ServiceResult<StoreChannel>> {
	if (!session.can("catalogue.manage").allowed) return denied;
	return readStoreChannel(session);
}

/* Delivery-blocked stock and « En rupture ». Saleor's OUT_OF_STOCK filter counts a product whose
 * units sit in a warehouse no delivery area or pickup reaches as out of stock. When the store has
 * such a warehouse, Studio reads every product of the channel (bounded, never truncated) and
 * applies its own rule (nothing physically left to sell), with offset cursors for the pages. */
const ALL_PRODUCTS_MAX_PAGES = 30;
const OFFSET_PREFIX = "studio-offset:";
const offsetCursor = (offset: number) => btoa(`${OFFSET_PREFIX}${offset}`);
function cursorOffset(cursor: string | null | undefined): number | null {
	if (!cursor) return null;
	try {
		const decoded = atob(cursor);
		if (!decoded.startsWith(OFFSET_PREFIX)) return null;
		const value = Number(decoded.slice(OFFSET_PREFIX.length));
		return Number.isInteger(value) && value >= 0 ? value : null;
	} catch {
		return null;
	}
}

async function readAllProductRows(
	session: StaffSession,
	channel: StoreChannel,
	filter: ReturnType<typeof productListFilter>,
): Promise<ServiceResult<ProductRow[]>> {
	let forbidden = false;
	const pages = await collectPages<StudioProductRowFragment>(async (after) => {
		const result = await session.saleor(ProductsListDocument, {
			variables: { channel: channel.slug, filter, first: 100, after },
		});
		if (!result.ok) {
			forbidden = result.error.kind === "forbidden";
			return { error: result.error };
		}
		const connection = result.data.products;
		return {
			items: connection?.edges.map(({ node }) => node) ?? [],
			hasNextPage: connection?.pageInfo.hasNextPage ?? false,
			endCursor: connection?.pageInfo.endCursor ?? null,
		};
	}, ALL_PRODUCTS_MAX_PAGES);
	if (forbidden) return denied;
	if (!pages.ok) return unavailable(pages.reason === "too_large" ? MESSAGES.tooLarge : MESSAGES.saleor);
	const nodes = await withRecordedProductStock(session, channel, pages.items);
	return {
		status: "ok",
		data: nodes.flatMap((node) => {
			const row = productRowFrom(node, channel);
			return row ? [row] : [];
		}),
	};
}

async function readOutOfStockPage(
	session: StaffSession,
	channel: StoreChannel,
	params: ProductListParams,
): Promise<ServiceResult<ProductsPage>> {
	const all = await readAllProductRows(session, channel, productListFilter({ ...params, vue: undefined }));
	if (all.status !== "ok") return all;
	const rows = all.data.filter((row) => row.stock.outOfStock);
	const size = params.par ?? DEFAULT_PRODUCT_PAGE_SIZE;
	const before = cursorOffset(params.avant);
	const start = before !== null ? Math.max(0, before - size) : (cursorOffset(params.apres) ?? 0);
	const end = Math.min(rows.length, start + size);
	return {
		status: "ok",
		data: {
			currency: channel.currency,
			threshold: channel.lowStockThreshold,
			unsellableWarehouses: unsellableNotice(channel),
			totalCount: rows.length,
			pageInfo: {
				hasNextPage: end < rows.length,
				hasPreviousPage: start > 0,
				startCursor: offsetCursor(start),
				endCursor: offsetCursor(end),
			},
			rows: rows.slice(start, end),
		},
	};
}

export async function readProductsList(
	session: StaffSession,
	params: ProductListParams,
): Promise<ServiceResult<ProductsPage>> {
	const channel = await catalogueChannel(session);
	if (channel.status !== "ok") return channel;
	if (params.vue === "rupture" && unsellableWarehouses(channel.data).length > 0)
		return readOutOfStockPage(session, channel.data, params);
	const result = await session.saleor(ProductsListDocument, {
		variables: productListVariables(params, channel.data.slug),
	});
	if (!result.ok) return failure(result.error.kind);
	const products = result.data.products;
	if (!products) return unavailable(MESSAGES.saleor);
	const nodes = await withRecordedProductStock(
		session,
		channel.data,
		products.edges.map(({ node }) => node),
	);
	return {
		status: "ok",
		data: {
			currency: channel.data.currency,
			threshold: channel.data.lowStockThreshold,
			unsellableWarehouses: unsellableNotice(channel.data),
			totalCount: products.totalCount ?? null,
			pageInfo: {
				hasNextPage: products.pageInfo.hasNextPage,
				hasPreviousPage: products.pageInfo.hasPreviousPage,
				startCursor: products.pageInfo.startCursor ?? null,
				endCursor: products.pageInfo.endCursor ?? null,
			},
			rows: nodes.flatMap((node) => {
				const row = productRowFrom(node, channel.data);
				return row ? [row] : [];
			}),
		},
	};
}

/** `incomplete`: products without any price in the store — in « Tous » only (see rules.ts). */
export type ProductCounts = Record<"all" | ProductView | "incomplete", number>;

export async function readProductsCounts(session: StaffSession): Promise<ServiceResult<ProductCounts>> {
	const channel = await catalogueChannel(session);
	if (channel.status !== "ok") return channel;
	const result = await session.saleor(ProductsCountsDocument, { variables: { channel: channel.data.slug } });
	if (!result.ok) return failure(result.error.kind);
	const { all, published, drafts, outOfStock } = result.data;
	const counts = [all, published, drafts, outOfStock].map((connection) => connection?.totalCount);
	if (counts.some((count) => typeof count !== "number")) return unavailable(MESSAGES.saleor);
	const [total, publies, brouillons, saleorRupture] = counts as number[];
	// See readOutOfStockPage: Saleor's count includes delivery-blocked products.
	let rupture = saleorRupture!;
	if (unsellableWarehouses(channel.data).length > 0) {
		const all = await readAllProductRows(session, channel.data, {});
		if (all.status !== "ok") return all;
		rupture = all.data.filter((row) => row.stock.outOfStock).length;
	}
	return {
		status: "ok",
		data: {
			all: total!,
			publies: publies!,
			brouillons: brouillons!,
			rupture,
			incomplete: Math.max(0, total! - publies! - brouillons!),
		},
	};
}

/* ------------------------------------------------------------ reference data */

export type CategoryOption = { id: string; name: string; label: string; depth: number };

/** Every category, parents before their children, labelled with its path. */
export const readCategories = cache(
	async (session: StaffSession): Promise<ServiceResult<CategoryOption[]>> => {
		if (!session.can("catalogue.manage").allowed) return denied;
		type Node = { id: string; name: string; level: number; parent?: { id: string } | null };
		const pages = await collectPages<Node>(async (after) => {
			const result = await session.saleor(ProductCategoriesDocument, { variables: { after } });
			if (!result.ok) return { error: result.error };
			const connection = result.data.categories;
			return {
				items: (connection?.edges ?? []).map(({ node }) => node),
				hasNextPage: connection?.pageInfo.hasNextPage ?? false,
				endCursor: connection?.pageInfo.endCursor ?? null,
			};
		}, 10);
		if (!pages.ok) return unavailable(pages.reason === "too_large" ? MESSAGES.tooLarge : MESSAGES.saleor);
		const children = new Map<string | null, Node[]>();
		for (const node of pages.items) {
			const parent = node.parent?.id ?? null;
			children.set(parent, [...(children.get(parent) ?? []), node]);
		}
		const options: CategoryOption[] = [];
		const walk = (parent: string | null, path: string[], depth: number) => {
			for (const node of (children.get(parent) ?? []).sort((a, b) => a.name.localeCompare(b.name, "fr"))) {
				const label = [...path, node.name].join(" › ");
				options.push({ id: node.id, name: node.name, label, depth });
				walk(node.id, [...path, node.name], depth + 1);
			}
		};
		walk(null, [], 0);
		return { status: "ok", data: options };
	},
);

export const readCollections = cache(
	async (session: StaffSession): Promise<ServiceResult<{ id: string; name: string }[]>> => {
		if (!session.can("catalogue.manage").allowed) return denied;
		const pages = await collectPages<{ id: string; name: string }>(async (after) => {
			const result = await session.saleor(ProductCollectionsDocument, { variables: { after } });
			if (!result.ok) return { error: result.error };
			const connection = result.data.collections;
			return {
				items: (connection?.edges ?? []).map(({ node }) => ({ id: node.id, name: node.name })),
				hasNextPage: connection?.pageInfo.hasNextPage ?? false,
				endCursor: connection?.pageInfo.endCursor ?? null,
			};
		}, 5);
		if (!pages.ok) return unavailable(pages.reason === "too_large" ? MESSAGES.tooLarge : MESSAGES.saleor);
		return { status: "ok", data: pages.items };
	},
);

/** How Studio offers an attribute's values. */
export type AttributeKind = "choice" | "multi" | "boolean" | "text" | "number";

export type AttributeDef = {
	id: string;
	name: string;
	slug: string;
	kind: AttributeKind;
	required: boolean;
	/** Swatch colours (hex) when the attribute is a colour swatch. */
	swatch: boolean;
	values: { id: string; name: string; slug: string; hex: string | null }[];
};

export type ProductTypeDef = {
	id: string;
	name: string;
	/** Options a variant is chosen by (sizes, colours…), in Saleor's order. */
	options: AttributeDef[];
	/** Product-level characteristics Studio can edit (material, care…). */
	characteristics: AttributeDef[];
	/** The colour-like option photos can be linked to, if any. */
	colourOptionId: string | null;
	/** Required information Studio cannot enter yet: creation is refused with these names. */
	unsupported: string[];
};

const KINDS: Partial<Record<AttributeInputTypeEnum, AttributeKind>> = {
	DROPDOWN: "choice",
	SWATCH: "choice",
	MULTISELECT: "multi",
	BOOLEAN: "boolean",
	PLAIN_TEXT: "text",
	NUMERIC: "number",
};

function attributeDef(attribute: StudioAttributeFragment, kind: AttributeKind): AttributeDef {
	return {
		id: attribute.id,
		name: attribute.name ?? attribute.slug ?? "",
		slug: attribute.slug ?? "",
		kind,
		required: attribute.valueRequired,
		swatch: attribute.inputType === "SWATCH",
		values: (attribute.choices?.edges ?? []).map(({ node }) => ({
			id: node.id,
			name: node.name ?? node.slug ?? "",
			slug: node.slug ?? "",
			hex:
				attribute.inputType === "SWATCH" && node.value && /^#[0-9a-f]{3,8}$/i.test(node.value)
					? node.value
					: null,
		})),
	};
}

const COLOUR = /colou?r|couleur/i;

export const readProductTypes = cache(
	async (session: StaffSession): Promise<ServiceResult<ProductTypeDef[]>> => {
		if (!session.can("catalogue.manage").allowed) return denied;
		const result = await session.saleor(ProductTypesDocument);
		if (!result.ok) return failure(result.error.kind);
		const types = (result.data.productTypes?.edges ?? []).map(({ node }) => {
			const unsupported: string[] = [];
			const options: AttributeDef[] = [];
			for (const assigned of node.assignedVariantAttributes ?? []) {
				const { attribute } = assigned;
				const choice = attribute.inputType === "DROPDOWN" || attribute.inputType === "SWATCH";
				if (assigned.variantSelection && choice) options.push(attributeDef(attribute, "choice"));
				else if (attribute.valueRequired) unsupported.push(attribute.name ?? attribute.slug ?? "");
			}
			const characteristics: AttributeDef[] = [];
			for (const attribute of node.productAttributes ?? []) {
				const kind = attribute.inputType ? KINDS[attribute.inputType] : undefined;
				if (kind) characteristics.push(attributeDef(attribute, kind));
				else if (attribute.valueRequired) unsupported.push(attribute.name ?? attribute.slug ?? "");
			}
			const colour =
				options.find((option) => option.swatch) ??
				options.find((option) => COLOUR.test(option.slug) || COLOUR.test(option.name));
			return {
				id: node.id,
				name: node.name,
				options,
				characteristics,
				colourOptionId: colour?.id ?? null,
				unsupported,
			};
		});
		return { status: "ok", data: types };
	},
);

/* --------------------------------------------------------------------- detail */

export type VariantDetail = {
	id: string;
	name: string;
	sku: string | null;
	values: (OptionValue & { name: string })[];
	price: number | null;
	listingId: string | null;
	stock: StockFigures;
	/** Saleor limits sales to the stock (false: untracked, no limit). */
	tracked: boolean;
	/** Inventory status with the shop-wide threshold (same rule as Catalogue → Stocks). */
	stockStatus: StockStatus;
	mediaIds: string[];
};

export type CharacteristicValue = { valueIds: string[]; text: string; bool: boolean | null };

export type ProductDetail = {
	id: string;
	number: number;
	name: string;
	slug: string;
	description: string;
	/** Saved formatting that the plain-text editor would simplify. */
	descriptionSimplified: boolean;
	/** Saleor's rich-text JSON, as stored (copied as is by « Dupliquer »). */
	descriptionRaw: string | null;
	productType: { id: string; name: string };
	category: { id: string; name: string } | null;
	collectionIds: string[];
	characteristics: Record<string, CharacteristicValue>;
	publication: PublicationKey;
	/** The store listing is flagged published (even without a price yet). */
	listingPublished: boolean;
	publishedAt: string | null;
	listed: boolean;
	media: { id: string; url: string; alt: string; type: string }[];
	variants: VariantDetail[];
	currency: string;
	warehouse: { id: string; name: string } | null;
	/** Shop-wide low-stock threshold (Catalogue → Stocks). */
	lowStockThreshold: number;
	/** Channel warehouses no delivery or pickup reaches (their stock is not sellable). */
	unsellableWarehouses: UnsellableWarehouse[];
};

export function toProductDetail(product: StudioProductFragment, channel: StoreChannel): ProductDetail | null {
	const number = productNumberFromId(product.id);
	if (number === null) return null;
	const warehouses = channelWarehouseSets(channel);
	const listing = product.channelListings?.find((entry) => entry.channel.slug === channel.slug);
	const description = richTextToText(product.description);
	const characteristics: Record<string, CharacteristicValue> = {};
	for (const assigned of product.attributes) {
		characteristics[assigned.attribute.id] = {
			valueIds: assigned.values.map((value) => value.id),
			text:
				assigned.attribute.inputType === "PLAIN_TEXT"
					? (assigned.values[0]?.plainText ?? "")
					: assigned.attribute.inputType === "NUMERIC"
						? (assigned.values[0]?.name ?? "")
						: "",
			bool: assigned.attribute.inputType === "BOOLEAN" ? (assigned.values[0]?.boolean ?? null) : null,
		};
	}
	return {
		id: product.id,
		number,
		name: product.name,
		slug: product.slug,
		description: description.text,
		descriptionSimplified: description.simplified,
		descriptionRaw: typeof product.description === "string" ? product.description : null,
		productType: product.productType,
		category: product.category ?? null,
		collectionIds: (product.collections ?? []).map((collection) => collection.id),
		characteristics,
		publication: publicationKey(
			product.channelListings,
			channel.slug,
			priceRange(product.variants, channel.slug) !== null,
		),
		listingPublished: listingPublished(product.channelListings, channel.slug),
		publishedAt: listing?.publishedAt ?? null,
		listed: Boolean(listing),
		media: [...(product.media ?? [])]
			.sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0))
			.map((media) => ({ id: media.id, url: media.url, alt: media.alt, type: media.type })),
		variants: (product.variants ?? []).map((variant) => {
			const listingEntry = variant.channelListings?.find((entry) => entry.channel.slug === channel.slug);
			return {
				id: variant.id,
				name: variant.name,
				sku: variant.sku ?? null,
				values: variant.attributes.flatMap((assigned) =>
					assigned.values.slice(0, 1).map((value) => ({
						attributeId: assigned.attribute.id,
						valueId: value.id,
						name: value.name ?? "",
					})),
				),
				price: listingEntry?.price?.amount ?? null,
				listingId: listingEntry?.id ?? null,
				stock: variantStock(variant.stocks, warehouses.recorded, warehouses.sellable, warehouses.blocked),
				tracked: variant.trackInventory,
				stockStatus: figuresStatus(
					variantStock(variant.stocks, warehouses.recorded, warehouses.sellable, warehouses.blocked),
					channel.lowStockThreshold,
					variant.trackInventory,
				),
				mediaIds: (variant.media ?? []).map((media) => media.id),
			};
		}),
		currency: channel.currency,
		warehouse: channel.warehouses[0] ?? null,
		lowStockThreshold: channel.lowStockThreshold,
		unsellableWarehouses: unsellableNotice(channel),
	};
}

/** A product of the store channel by its number; `data: null` when it does not exist there. */
export async function readProduct(
	session: StaffSession,
	number: number,
): Promise<ServiceResult<ProductDetail | null>> {
	const channel = await catalogueChannel(session);
	if (channel.status !== "ok") return channel;
	const result = await session.saleor(ProductDetailDocument, {
		variables: { id: productIdFromNumber(number), channel: channel.data.slug },
	});
	if (!result.ok) return failure(result.error.kind);
	const product = result.data.product;
	if (!product) return { status: "ok", data: null };
	const variants = await withRecordedStock(session, channel.data, product.variants ?? []);
	return { status: "ok", data: toProductDetail({ ...product, variants }, channel.data) };
}
