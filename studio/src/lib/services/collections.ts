import "server-only";

import {
	CollectionDetailDocument,
	CollectionProductSearchDocument,
	CollectionProductsDocument,
	CollectionsListDocument,
	type StudioProductRowFragment,
} from "@studio/gql/graphql";
import type { StaffSession } from "@studio/lib/auth/session";
import { idFromNumber, numberFromId } from "@studio/lib/catalogue/ids";
import {
	collectionPublication,
	COLLECTION_LIMITS,
	type CollectionPublication,
} from "@studio/lib/collections/rules";
import { collectPages } from "@studio/lib/metrics/pagination";
import { richTextToText } from "@studio/lib/products/rules";
import { readStoreChannel, type StoreChannel } from "./channel";
import { productRowFrom, type ProductRow } from "./products";
import { MESSAGES, unavailable, type ServiceResult } from "./result";

const denied = { status: "forbidden" as const };
const failure = (kind: string) => (kind === "forbidden" ? denied : unavailable(MESSAGES.saleor));

async function catalogueChannel(session: StaffSession): Promise<ServiceResult<StoreChannel>> {
	if (!session.can("catalogue.manage").allowed) return denied;
	return readStoreChannel(session);
}

export type CollectionRow = {
	id: string;
	number: number;
	name: string;
	slug: string;
	image: { url: string; alt: string | null } | null;
	/** Products in the collection (every channel; Saleor's count). */
	products: number;
	status: CollectionPublication;
};

/**
 * Every collection with its status in the Studio channel. Read in full (collections are few)
 * so the counters, quick views and search all apply one rule to the same rows.
 */
export async function readCollectionsList(session: StaffSession): Promise<ServiceResult<CollectionRow[]>> {
	const channel = await catalogueChannel(session);
	if (channel.status !== "ok") return channel;
	let forbidden = false;
	const pages = await collectPages(async (after) => {
		const result = await session.saleor(CollectionsListDocument, { variables: { after } });
		if (!result.ok) {
			forbidden = result.error.kind === "forbidden";
			return { error: result.error };
		}
		const connection = result.data.collections;
		return {
			items: connection?.edges.map(({ node }) => node) ?? [],
			hasNextPage: connection?.pageInfo.hasNextPage ?? false,
			endCursor: connection?.pageInfo.endCursor ?? null,
		};
	}, 10);
	if (forbidden) return denied;
	if (!pages.ok) return unavailable(pages.reason === "too_large" ? MESSAGES.tooLarge : MESSAGES.saleor);
	const now = Date.now();
	return {
		status: "ok",
		data: pages.items.flatMap((node) => {
			const number = numberFromId("Collection", node.id);
			if (number === null) return [];
			return [
				{
					id: node.id,
					number,
					name: node.name,
					slug: node.slug,
					image: node.backgroundImage
						? { url: node.backgroundImage.url, alt: node.backgroundImage.alt ?? null }
						: null,
					products: node.products?.totalCount ?? 0,
					status: collectionPublication(node.channelListings, channel.data.slug, now),
				},
			];
		}),
	};
}

export type CollectionDetail = {
	id: string;
	number: number;
	name: string;
	slug: string;
	description: string;
	descriptionSimplified: boolean;
	image: { url: string; alt: string | null } | null;
	status: CollectionPublication;
	publishedAt: string | null;
	/** Other channels where the collection is listed (Studio never changes them). */
	otherChannels: number;
	/** Saleor's collection order. */
	products: ProductRow[];
};

async function readOrderedProducts(
	session: StaffSession,
	id: string,
): Promise<{ ok: true; nodes: StudioProductRowFragment[] } | { ok: false; tooLarge: boolean }> {
	const pages = await collectPages<StudioProductRowFragment>(async (after) => {
		const result = await session.saleor(CollectionProductsDocument, { variables: { id, after } });
		const connection = result.ok ? result.data.collection?.products : null;
		if (!connection) return { error: "products" };
		return {
			items: connection.edges.map(({ node }) => node),
			hasNextPage: connection.pageInfo.hasNextPage,
			endCursor: connection.pageInfo.endCursor ?? null,
		};
	}, COLLECTION_LIMITS.products / 100);
	return pages.ok ? { ok: true, nodes: pages.items } : { ok: false, tooLarge: pages.reason === "too_large" };
}

/** Product ids in Saleor's collection order, read fresh (operations check against it). */
export async function readCollectionOrder(session: StaffSession, id: string): Promise<string[] | null> {
	const result = await readOrderedProducts(session, id);
	return result.ok ? result.nodes.map((node) => node.id) : null;
}

export async function readCollectionDetail(
	session: StaffSession,
	number: number,
): Promise<ServiceResult<CollectionDetail | null>> {
	const channel = await catalogueChannel(session);
	if (channel.status !== "ok") return channel;
	const id = idFromNumber("Collection", number);
	const detail = await session.saleor(CollectionDetailDocument, { variables: { id } });
	if (!detail.ok) return failure(detail.error.kind);
	const collection = detail.data.collection;
	if (!collection) return { status: "ok", data: null };
	const products = await readOrderedProducts(session, id);
	if (!products.ok) return unavailable(products.tooLarge ? MESSAGES.tooLarge : MESSAGES.saleor);
	const listing = collection.channelListings?.find((entry) => entry.channel.slug === channel.data.slug);
	const description = richTextToText(collection.description);
	return {
		status: "ok",
		data: {
			id: collection.id,
			number,
			name: collection.name,
			slug: collection.slug,
			description: description.text,
			descriptionSimplified: description.simplified,
			image: collection.backgroundImage
				? { url: collection.backgroundImage.url, alt: collection.backgroundImage.alt ?? null }
				: null,
			status: collectionPublication(collection.channelListings, channel.data.slug),
			publishedAt: listing?.isPublished ? (listing.publishedAt ?? null) : null,
			otherChannels: (collection.channelListings ?? []).filter(
				(entry) => entry.channel.slug !== channel.data.slug,
			).length,
			products: products.nodes.flatMap((node) => {
				const row = productRowFrom(node, channel.data);
				return row ? [row] : [];
			}),
		},
	};
}

/** Products the merchant may add (search by name or reference; every channel). */
export async function searchProductsToAdd(
	session: StaffSession,
	query: string,
): Promise<ServiceResult<ProductRow[]>> {
	const channel = await catalogueChannel(session);
	if (channel.status !== "ok") return channel;
	const search = query.trim().slice(0, 100);
	const result = await session.saleor(CollectionProductSearchDocument, {
		variables: { search: search || null, first: 30 },
	});
	if (!result.ok) return failure(result.error.kind);
	return {
		status: "ok",
		data: (result.data.products?.edges ?? []).flatMap(({ node }) => {
			const row = productRowFrom(node, channel.data);
			return row ? [row] : [];
		}),
	};
}
