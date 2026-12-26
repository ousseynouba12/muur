import "server-only";

import {
	StudioVoucherOrdersDocument,
	StudioCategoryGuardDocument,
	StudioCataloguePromotionDocument,
	StudioCataloguePromotionsDocument,
	StudioPromotionTargetsDocument,
	StudioVoucherDocument,
	StudioVouchersDocument,
	type StudioCataloguePromotionFragment,
	type StudioVoucherFragment,
} from "@studio/gql/graphql";
import type { StaffSession } from "@studio/lib/auth/session";
import { readStoreChannel } from "@studio/lib/services/channel";
import { MESSAGES, unavailable, type ServiceResult } from "@studio/lib/services/result";
import {
	CHANNEL_KEY,
	DRAFT_KEY,
	KIND_KEY,
	OFFER_KEY,
	ENDED_KEY,
	TARGET_KEY,
	excludesGiftCards,
	overlapsWith,
	parseTarget,
	statusOf,
	uncoveredCategories,
	type CodeScope,
	type OverlapCandidate,
	type PromotionKind,
	type PromotionStatus,
	type Target,
	type ValueType,
} from "./rules";

export type PromotionView = {
	id: string;
	kind: PromotionKind;
	name: string;
	status: PromotionStatus;
	startDate: string | null;
	endDate: string | null;
	valueType: ValueType;
	value: number;
	/** Code promo: whole order / chosen articles / free delivery. */
	scope: CodeScope | null;
	target: Target | null;
	/** Codes (« Code promo » only; an automatic offer's code is never shown). */
	codes: { code: string; used: number }[];
	used: number | null;
	usageLimit: number | null;
	minSpent: number | null;
	minItems: number | null;
	oncePerCustomer: boolean;
	singleUse: boolean;
	/** Catalogue: the rule is not limited to categories without gift cards (never written by Studio). */
	giftCardRisk: boolean;
	/** Catalogue: categories without gift cards created after the rule was saved (not covered yet). */
	uncovered: string[];
	/** Saleor ids needed to act (rule of a catalogue promotion; offer key of an automatic offer). */
	ruleId: string | null;
	offerKey: string | null;
	createdAt: string | null;
};

const meta = (items: readonly { key: string; value: string }[] | null | undefined, key: string) =>
	items?.find((item) => item.key === key)?.value ?? null;

export type CategoryGuard = {
	giftCardCategoryIds: string[];
	safeCategoryIds: string[];
	names: Record<string, string>;
};

export function viewOfCatalogue(
	promotion: StudioCataloguePromotionFragment,
	channelId: string,
	now: Date,
	guard: CategoryGuard,
): PromotionView {
	const rule = promotion.rules?.[0] ?? null;
	const live = Boolean(rule?.channels?.some((channel) => channel.id === channelId));
	const predicate = rule?.cataloguePredicate ?? null;
	return {
		id: promotion.id,
		kind: "articles",
		name: promotion.name,
		status: statusOf(
			{
				live,
				startDate: promotion.startDate,
				endDate: promotion.endDate,
				ended: Boolean(meta(promotion.metadata, ENDED_KEY)),
			},
			now,
		),
		startDate: promotion.startDate ?? null,
		endDate: promotion.endDate ?? null,
		valueType: rule?.rewardValueType === "FIXED" ? "FIXED" : "PERCENTAGE",
		value: Number(rule?.rewardValue ?? 0),
		scope: null,
		target: parseTarget(meta(promotion.metadata, TARGET_KEY)),
		codes: [],
		used: null,
		usageLimit: null,
		minSpent: null,
		minItems: null,
		oncePerCustomer: false,
		singleUse: false,
		giftCardRisk: Boolean(rule) && !excludesGiftCards(predicate, guard.giftCardCategoryIds),
		uncovered: uncoveredCategories(
			predicate,
			parseTarget(meta(promotion.metadata, TARGET_KEY)),
			guard.safeCategoryIds,
		),
		ruleId: rule?.id ?? null,
		offerKey: null,
		createdAt: promotion.createdAt ?? null,
	};
}

export function viewOfVoucher(voucher: StudioVoucherFragment, channelId: string, now: Date): PromotionView {
	const listing = voucher.channelListings?.find((entry) => entry.channel.id === channelId) ?? null;
	const kind: PromotionKind = meta(voucher.metadata, KIND_KEY) === "panier" ? "panier" : "code";
	let draft: { value?: number; minSpent?: number | null } = {};
	try {
		draft = JSON.parse(meta(voucher.privateMetadata, DRAFT_KEY) ?? "{}") as typeof draft;
	} catch {
		draft = {};
	}
	const scope: CodeScope | null =
		kind === "code"
			? voucher.type === "SHIPPING"
				? "livraison"
				: voucher.type === "SPECIFIC_PRODUCT"
					? "articles"
					: "commande"
			: null;
	const edges = <T>(conn: { edges: { node: T }[] } | null | undefined) =>
		(conn?.edges ?? []).map((edge) => edge.node);
	const categories = edges(voucher.categories).map((node) => node.id);
	const collections = edges(voucher.collections).map((node) => node.id);
	const products = edges(voucher.products).map((node) => node.id);
	const target: Target | null =
		scope !== "articles"
			? null
			: categories.length
				? { kind: "categories", ids: categories }
				: collections.length
					? { kind: "collections", ids: collections }
					: { kind: "produits", ids: products };
	return {
		id: voucher.id,
		kind,
		name: voucher.name ?? "",
		status: statusOf({ live: Boolean(listing), startDate: voucher.startDate, endDate: voucher.endDate }, now),
		startDate: voucher.startDate ?? null,
		endDate: voucher.endDate ?? null,
		valueType: voucher.discountValueType === "FIXED" ? "FIXED" : "PERCENTAGE",
		value: listing?.discountValue ?? draft.value ?? 0,
		scope,
		target,
		codes:
			kind === "code"
				? edges(voucher.codes).map((node) => ({ code: node.code ?? "", used: node.used ?? 0 }))
				: [],
		used: voucher.used ?? 0,
		usageLimit: voucher.usageLimit ?? null,
		minSpent: listing?.minSpent?.amount ?? draft.minSpent ?? null,
		minItems: voucher.minCheckoutItemsQuantity ?? null,
		oncePerCustomer: voucher.applyOncePerCustomer,
		singleUse: voucher.singleUse,
		giftCardRisk: false,
		uncovered: [],
		ruleId: null,
		offerKey: meta(voucher.metadata, OFFER_KEY),
		createdAt: null,
	};
}

export type PromotionsData = {
	channelId: string;
	channelSlug: string;
	currency: string;
	items: PromotionView[];
	guard: CategoryGuard;
};

/** Categories holding a gift card, and every other category (the only ones a rule may cover). */
export async function readCategoryGuard(session: StaffSession): Promise<CategoryGuard | null> {
	const result = await session.saleor(StudioCategoryGuardDocument, {});
	if (!result.ok) return null;
	const giftCardCategoryIds = [
		...new Set(
			(result.data.giftCards?.edges ?? [])
				.map((edge) => edge.node.category?.id)
				.filter((id): id is string => Boolean(id)),
		),
	];
	const categories = (result.data.categories?.edges ?? []).map((edge) => edge.node);
	return {
		giftCardCategoryIds,
		safeCategoryIds: categories.map((c) => c.id).filter((id) => !giftCardCategoryIds.includes(id)),
		names: Object.fromEntries(categories.map((c) => [c.id, c.name])),
	};
}

/** Every promotion Studio created on its channel (Saleor's demo promotions elsewhere are not listed). */
export async function readPromotions(session: StaffSession): Promise<ServiceResult<PromotionsData>> {
	if (!session.can("promotions.manage").allowed) return { status: "forbidden" };
	const channel = await readStoreChannel(session);
	if (channel.status !== "ok") return channel;
	const slug = channel.data.slug;
	const [catalogue, vouchers, guard] = await Promise.all([
		session.saleor(StudioCataloguePromotionsDocument, { variables: { channel: slug } }),
		session.saleor(StudioVouchersDocument, { variables: { channel: slug } }),
		readCategoryGuard(session),
	]);
	if (!guard) return unavailable(MESSAGES.saleor);
	if (!catalogue.ok || !vouchers.ok) {
		const forbidden = [catalogue, vouchers].some((r) => !r.ok && r.error.kind === "forbidden");
		return forbidden ? { status: "forbidden" } : unavailable(MESSAGES.saleor);
	}
	const now = new Date();
	// « Utilisations »: orders placed with each code or offer (any status), counted by Saleor.
	const ownVouchers = (vouchers.data.vouchers?.edges ?? [])
		.map(({ node }) => node)
		.filter((node) => meta(node.metadata, CHANNEL_KEY) === slug);
	const counts = new Map<string, number>();
	await Promise.all(
		ownVouchers.map(async (node) => {
			const codes = (node.codes?.edges ?? [])
				.map((edge) => edge.node.code)
				.filter((code): code is string => Boolean(code));
			if (codes.length === 0) return;
			const result = await session.saleor(StudioVoucherOrdersDocument, {
				variables: { channelId: channel.data.id, codes },
			});
			if (result.ok) counts.set(node.id, result.data.orders?.totalCount ?? 0);
		}),
	);
	const items = [
		...(catalogue.data.promotions?.edges ?? []).map(({ node }) =>
			viewOfCatalogue(node, channel.data.id, now, guard),
		),
		...(vouchers.data.vouchers?.edges ?? [])
			.map(({ node }) => node)
			.filter((node) => meta(node.metadata, CHANNEL_KEY) === slug)
			.map((node) => {
				const view = viewOfVoucher(node, channel.data.id, now);
				return counts.has(node.id) ? { ...view, used: counts.get(node.id)! } : view;
			}),
	];
	return {
		status: "ok",
		data: { channelId: channel.data.id, channelSlug: slug, currency: channel.data.currency, items, guard },
	};
}

export async function readPromotion(
	session: StaffSession,
	kind: PromotionKind,
	id: string,
): Promise<ServiceResult<{ item: PromotionView; data: PromotionsData } | null>> {
	const all = await readPromotions(session);
	if (all.status !== "ok") return all;
	const item = all.data.items.find((entry) => entry.id === id && entry.kind === kind) ?? null;
	if (!item) return { status: "ok", data: null };
	// Fresh single read (the list may have been served a moment ago).
	const now = new Date();
	const fresh =
		kind === "articles"
			? await session.saleor(StudioCataloguePromotionDocument, { variables: { id } })
			: await session.saleor(StudioVoucherDocument, { variables: { id, channel: all.data.channelSlug } });
	if (!fresh.ok) return unavailable(MESSAGES.saleor);
	const view =
		"promotion" in fresh.data && fresh.data.promotion
			? viewOfCatalogue(fresh.data.promotion, all.data.channelId, now, all.data.guard)
			: "voucher" in fresh.data && fresh.data.voucher
				? viewOfVoucher(fresh.data.voucher, all.data.channelId, now)
				: null;
	// The order count comes from the list read (one Saleor count per code set).
	const counted = view && view.kind !== "articles" ? { ...view, used: item.used } : view;
	return { status: "ok", data: counted ? { item: counted, data: all.data } : null };
}

export type PromotionTargets = {
	categories: { id: string; name: string }[];
	collections: { id: string; name: string }[];
	products: { id: string; name: string }[];
};

/** Targets offered in the forms: never gift cards, nor the « Cartes cadeaux » category. */
export async function readPromotionTargets(session: StaffSession): Promise<ServiceResult<PromotionTargets>> {
	if (!session.can("promotions.manage").allowed) return { status: "forbidden" };
	const result = await session.saleor(StudioPromotionTargetsDocument, {});
	if (!result.ok) return unavailable(MESSAGES.saleor);
	const nodes = <T>(conn: { edges: { node: T }[] } | null | undefined) =>
		(conn?.edges ?? []).map((edge) => edge.node);
	return {
		status: "ok",
		data: {
			categories: nodes(result.data.categories)
				.filter((node) => node.slug !== "cartes-cadeaux")
				.map(({ id, name }) => ({ id, name })),
			collections: nodes(result.data.collections).map(({ id, name }) => ({ id, name })),
			products: nodes(result.data.products).map(({ id, name }) => ({ id, name })),
		},
	};
}

export const asCandidate = (item: PromotionView): OverlapCandidate => ({
	id: item.id,
	kind: item.kind,
	name: item.name,
	status: item.status,
	startDate: item.startDate,
	endDate: item.endDate,
	target: item.target,
});

export const overlapsOf = (item: PromotionView, all: readonly PromotionView[]) =>
	overlapsWith(asCandidate(item), all.map(asCandidate));
