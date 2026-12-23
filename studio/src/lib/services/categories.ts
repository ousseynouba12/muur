import "server-only";

import { cache } from "react";
import {
	CategoriesTreeDocument,
	CategoryDetailDocument,
	CategoryProductsDocument,
	type StudioProductRowFragment,
} from "@studio/gql/graphql";
import type { StaffSession } from "@studio/lib/auth/session";
import { idFromNumber, numberFromId } from "@studio/lib/catalogue/ids";
import {
	buildCategoryTree,
	findInTree,
	type CategoryImage,
	type CategoryInputNode,
	type CategoryTreeNode,
} from "@studio/lib/categories/rules";
import { collectPages } from "@studio/lib/metrics/pagination";
import { richTextToText } from "@studio/lib/products/rules";
import { readStoreChannel } from "./channel";
import { productRowFrom, type ProductRow } from "./products";
import { MESSAGES, unavailable, type ServiceResult } from "./result";

const denied = { status: "forbidden" as const };
const failure = (kind: string) => (kind === "forbidden" ? denied : unavailable(MESSAGES.saleor));

/** The whole category tree (global: every channel), with direct and total product counts. */
export const readCategoryTree = cache(
	async (session: StaffSession): Promise<ServiceResult<CategoryTreeNode[]>> => {
		if (!session.can("catalogue.manage").allowed) return denied;
		let forbidden = false;
		const pages = await collectPages<CategoryInputNode>(async (after) => {
			const result = await session.saleor(CategoriesTreeDocument, { variables: { after } });
			if (!result.ok) {
				forbidden = result.error.kind === "forbidden";
				return { error: result.error };
			}
			const connection = result.data.categories;
			return {
				items: (connection?.edges ?? []).map(({ node }) => ({
					id: node.id,
					name: node.name,
					slug: node.slug,
					parentId: node.parent?.id ?? null,
					image: node.backgroundImage
						? { url: node.backgroundImage.url, alt: node.backgroundImage.alt ?? null }
						: null,
					total: node.products?.totalCount ?? 0,
				})),
				hasNextPage: connection?.pageInfo.hasNextPage ?? false,
				endCursor: connection?.pageInfo.endCursor ?? null,
			};
		}, 20);
		if (forbidden) return denied;
		if (!pages.ok) return unavailable(pages.reason === "too_large" ? MESSAGES.tooLarge : MESSAGES.saleor);
		return { status: "ok", data: buildCategoryTree(pages.items) };
	},
);

export type CategoryDetail = {
	id: string;
	number: number;
	name: string;
	slug: string;
	description: string;
	/** Saleor's description had formatting Studio shows as plain text. */
	descriptionSimplified: boolean;
	image: CategoryImage | null;
	/** Names of the ancestors, top-level first (empty for a top-level category). */
	parentPath: string[];
	parentId: string | null;
	total: number;
	direct: number;
	children: { id: string; number: number; name: string; total: number }[];
	/** Products filed directly in this category (every channel). */
	products: ProductRow[];
	updatedAt: string;
};

/** One category with its direct products. `null`: no such category. */
export async function readCategoryDetail(
	session: StaffSession,
	number: number,
): Promise<ServiceResult<CategoryDetail | null>> {
	if (!session.can("catalogue.manage").allowed) return denied;
	const id = idFromNumber("Category", number);
	const [detail, tree, channel] = await Promise.all([
		session.saleor(CategoryDetailDocument, { variables: { id } }),
		readCategoryTree(session),
		readStoreChannel(session),
	]);
	if (!detail.ok) return failure(detail.error.kind);
	if (tree.status !== "ok") return tree;
	if (channel.status !== "ok") return channel;
	const category = detail.data.category;
	if (!category) return { status: "ok", data: null };

	const products = await collectPages<StudioProductRowFragment>(async (after) => {
		const result = await session.saleor(CategoryProductsDocument, { variables: { id, after } });
		const connection = result.ok ? result.data.category?.products : null;
		if (!connection) return { error: "products" };
		return {
			items: connection.edges.map(({ node }) => node),
			hasNextPage: connection.pageInfo.hasNextPage,
			endCursor: connection.pageInfo.endCursor ?? null,
		};
	}, 10);
	if (!products.ok) return unavailable(products.reason === "too_large" ? MESSAGES.tooLarge : MESSAGES.saleor);

	const node = findInTree(tree.data, category.id);
	const description = richTextToText(category.description);
	const children = category.children?.edges.map(({ node: child }) => child) ?? [];
	const total = category.products?.totalCount ?? 0;
	return {
		status: "ok",
		data: {
			id: category.id,
			number,
			name: category.name,
			slug: category.slug,
			description: description.text,
			descriptionSimplified: description.simplified,
			image: category.backgroundImage
				? { url: category.backgroundImage.url, alt: category.backgroundImage.alt ?? null }
				: null,
			parentPath: node ? node.path.slice(0, -1) : [],
			parentId: category.parent?.id ?? null,
			total,
			direct: Math.max(
				0,
				total - children.reduce((sum, child) => sum + (child.products?.totalCount ?? 0), 0),
			),
			children: children.flatMap((child) => {
				const childNumber = numberFromId("Category", child.id);
				return childNumber === null
					? []
					: [{ id: child.id, number: childNumber, name: child.name, total: child.products?.totalCount ?? 0 }];
			}),
			products: products.items
				.filter((product) => product.category?.id === category.id)
				.flatMap((product) => {
					const row = productRowFrom(product, channel.data);
					return row ? [row] : [];
				}),
			updatedAt: category.updatedAt,
		},
	};
}
