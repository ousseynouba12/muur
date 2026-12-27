import "server-only";

import {
	StudioGiftCardDocument,
	StudioGiftCardsDocument,
	StudioOrderGiftCardsDocument,
	type StudioGiftCardDetailFragment,
	type StudioGiftCardRowFragment,
	type StudioGiftCardsQuery,
} from "@studio/gql/graphql";
import type { SaleorResult } from "@studio/lib/saleor/transport";
import type { StaffSession } from "@studio/lib/auth/session";
import { readStoreChannel } from "@studio/lib/services/channel";
import { MESSAGES, unavailable, type ServiceResult } from "@studio/lib/services/result";
import {
	codeSendState,
	giftCardOrigin,
	giftCardStatus,
	type CodeSendState,
	type GiftCardStatusKey,
} from "./rules";

/**
 * Read-only gift card services. Cards are not channel-scoped in Saleor: Studio lists the cards
 * of its store's currency. Full codes are never requested here.
 */

export type GiftCardRow = StudioGiftCardRowFragment & {
	status: GiftCardStatusKey;
	origin: "purchase" | "studio";
	/** Code e-mail: « Envoi non confirmé » when no successful send is recorded (see codeSendState). */
	codeSend: CodeSendState | null;
};

export type GiftCardListParams = {
	q?: string;
	statut?: GiftCardStatusKey;
	origine?: "purchase" | "studio";
	/** « Envois non confirmés »: cards whose code e-mail has no recorded successful send. */
	envoi?: "non-confirme";
	page?: number;
};

const STATUS_KEYS: readonly GiftCardStatusKey[] = ["active", "partielle", "epuisee", "desactivee"];

export function parseGiftCardListParams(
	raw: Record<string, string | string[] | undefined>,
): GiftCardListParams {
	const one = (key: string) => {
		const value = raw[key];
		return typeof value === "string" ? value : undefined;
	};
	const statut = one("statut");
	const origine = one("origine");
	const page = Number(one("page") ?? "1");
	return {
		q: one("q")?.trim().slice(0, 100) || undefined,
		statut: STATUS_KEYS.includes(statut as GiftCardStatusKey) ? (statut as GiftCardStatusKey) : undefined,
		origine: origine === "purchase" || origine === "studio" ? origine : undefined,
		envoi: one("envoi") === "non-confirme" ? "non-confirme" : undefined,
		page: Number.isInteger(page) && page > 0 && page < 1000 ? page : 1,
	};
}

/** Cards read for one list (Studio filters statuses Saleor cannot express, then paginates). */
const MAX_CARDS = 500;

export type GiftCardDirectory = {
	rows: GiftCardRow[];
	truncated: boolean;
	currency: string;
	summary: { active: number; outstanding: number; usedUp: number; deactivated: number };
};

export async function readGiftCards(
	session: StaffSession,
	params: GiftCardListParams,
): Promise<ServiceResult<GiftCardDirectory>> {
	if (!session.can("giftcards.view").allowed) return { status: "forbidden" };
	const channel = await readStoreChannel(session);
	if (channel.status !== "ok") return channel;
	const currency = channel.data.currency;
	const rows: GiftCardRow[] = [];
	let after: string | null = null;
	let truncated = false;
	for (;;) {
		const result: SaleorResult<StudioGiftCardsQuery> = await session.saleor(StudioGiftCardsDocument, {
			variables: { first: 100, after, filter: { currency }, search: params.q ?? null },
		});
		if (!result.ok)
			return result.error.kind === "forbidden" ? { status: "forbidden" } : unavailable(MESSAGES.saleor);
		const connection: StudioGiftCardsQuery["giftCards"] = result.data.giftCards;
		for (const edge of connection?.edges ?? []) {
			const card = edge.node;
			rows.push({
				...card,
				status: giftCardStatus(card),
				origin: card.product ? "purchase" : "studio",
				codeSend: codeSendState(card),
			});
		}
		if (!connection?.pageInfo.hasNextPage) break;
		if (rows.length >= MAX_CARDS) {
			truncated = true;
			break;
		}
		after = connection.pageInfo.endCursor ?? null;
	}
	const summary = {
		active: rows.filter((row) => row.isActive && row.currentBalance.amount > 0).length,
		outstanding: rows.filter((row) => row.isActive).reduce((sum, row) => sum + row.currentBalance.amount, 0),
		usedUp: rows.filter((row) => row.status === "epuisee").length,
		deactivated: rows.filter((row) => row.status === "desactivee").length,
	};
	return { status: "ok", data: { rows, truncated, currency, summary } };
}

export const filterGiftCards = (rows: readonly GiftCardRow[], params: GiftCardListParams) =>
	rows.filter(
		(row) =>
			(!params.statut || row.status === params.statut) &&
			(!params.origine || row.origin === params.origine) &&
			(!params.envoi || row.codeSend === params.envoi),
	);

/** « 22 » in the URL ↔ Saleor's id. */
export const giftCardIdFromParam = (raw: string): string | null =>
	/^\d{1,10}$/.test(raw) ? Buffer.from(`GiftCard:${raw}`).toString("base64") : null;
export const giftCardParam = (id: string): string => {
	const decoded = Buffer.from(id, "base64").toString("utf8");
	return decoded.startsWith("GiftCard:") ? decoded.slice("GiftCard:".length) : id;
};

export type GiftCardDetail = StudioGiftCardDetailFragment & {
	status: GiftCardStatusKey;
	origin: ReturnType<typeof giftCardOrigin>;
	codeSend: CodeSendState | null;
};

export async function readGiftCard(
	session: StaffSession,
	id: string,
): Promise<ServiceResult<GiftCardDetail | null>> {
	if (!session.can("giftcards.view").allowed) return { status: "forbidden" };
	const channel = await readStoreChannel(session);
	if (channel.status !== "ok") return channel;
	const result = await session.saleor(StudioGiftCardDocument, { variables: { id } });
	if (!result.ok)
		return result.error.kind === "forbidden" ? { status: "forbidden" } : unavailable(MESSAGES.saleor);
	const card = result.data.giftCard;
	// Cards of another currency belong to another shop: never shown here.
	if (!card || card.currentBalance.currency !== channel.data.currency) return { status: "ok", data: null };
	return {
		status: "ok",
		data: {
			...card,
			status: giftCardStatus(card),
			origin: giftCardOrigin(card.events),
			codeSend: codeSendState(card),
		},
	};
}

export type OrderGiftCards = {
	/** Cards used to pay this order. */
	used: StudioGiftCardDetailFragment[];
	/** Cards this order bought (Saleor's « bought » event on this order). */
	bought: StudioGiftCardDetailFragment[];
};

export async function readOrderGiftCards(
	session: StaffSession,
	order: { id: string; userEmail?: string | null },
): Promise<ServiceResult<OrderGiftCards>> {
	if (!session.can("giftcards.view").allowed) return { status: "forbidden" };
	const result = await session.saleor(StudioOrderGiftCardsDocument, {
		variables: { orderId: order.id, email: order.userEmail ?? "" },
	});
	if (!result.ok)
		return result.error.kind === "forbidden" ? { status: "forbidden" } : unavailable(MESSAGES.saleor);
	const bought = (order.userEmail ? (result.data.bought?.edges ?? []) : [])
		.map((edge) => edge.node)
		.filter((card) => card.events.some((event) => event.type === "BOUGHT" && event.orderId === order.id));
	return { status: "ok", data: { used: result.data.order?.giftCards ?? [], bought } };
}
