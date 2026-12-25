/**
 * Orders list: URL search params → Saleor `orders` variables (pure). Everything stays in
 * the URL (shareable, back-button friendly); unknown values are ignored, never forwarded.
 */
import type { OrderWhereInput, OrdersListQueryVariables } from "@studio/gql/graphql";
import {
	BASIC_PAYMENT_KEYS,
	fulfilmentCondition,
	fulfilmentStatusKey,
	FULFILMENT_STATUSES,
	isRefundedInFull,
	owesRefund,
	paymentCondition,
	paymentStatusKey,
	PAYMENT_STATUSES,
	refundDueCondition,
	type FulfilmentStatusKey,
	type PaymentStatusKey,
	type StatusInput,
} from "./business-status";
import { startOfDayInZone } from "@studio/lib/metrics/time";

export const PAGE_SIZES = [20, 50, 100] as const;
export const DEFAULT_PAGE_SIZE = 20;
/** Kept for callers that need the default. */
export const PAGE_SIZE = DEFAULT_PAGE_SIZE;

/** Quick views: summary cards and chips. `label` on the card, `chip` on the chip row. */
export const QUICK_VIEWS = {
	attente: { label: "En attente de règlement", chip: "À régler", finance: true },
	// « Tarif sur devis »: requests whose delivery fee is not confirmed yet (unconfirmed orders
	// flagged by the storefront). The order page decides from Saleor's own fields.
	"a-chiffrer": { label: "Livraison à chiffrer", chip: "À chiffrer", finance: false },
	"a-preparer": { label: "À préparer", chip: "À préparer", finance: false },
	"pret-retrait": { label: "Prêtes au retrait", chip: "Prêtes au retrait", finance: false },
	expediees: { label: "Expédiées", chip: "Expédiées", finance: false },
	annulees: { label: "Annulées", chip: "Annulées", finance: false },
	"a-rembourser": { label: "À rembourser", chip: "À rembourser", finance: true },
	// Gift cards: purchases; unpaid orders holding a card balance; cancelled ones to restore.
	"cartes-cadeaux": { label: "Cartes cadeaux achetées", chip: "Cartes cadeaux", finance: false },
	"carte-retenue": { label: "Carte cadeau retenue", chip: "Carte retenue", finance: true },
	"a-recrediter": { label: "Carte cadeau à recréditer", chip: "À recréditer", finance: true },
	// Gift card value counted as paid that no card was debited for: preparation blocked.
	"ecart-carte": { label: "Écart carte cadeau à régulariser", chip: "Écart carte", finance: false },
} as const;
export type QuickView = keyof typeof QUICK_VIEWS;

/** Views shown to a staff member (money-related views need finance access). */
export const visibleViews = (withMoney: boolean): QuickView[] =>
	(Object.keys(QUICK_VIEWS) as QuickView[]).filter((view) => withMoney || !QUICK_VIEWS[view].finance);

type Plan = {
	where: OrderWhereInput[];
	keep?: (row: StatusInput) => boolean;
};

/** Saleor conditions of a quick view, plus Studio's rule when Saleor cannot express it. */
export function quickViewPlan(view: QuickView, withMoney: boolean): Plan {
	switch (view) {
		case "attente":
			return {
				where: [
					{
						status: {
							oneOf: ["UNCONFIRMED", "UNFULFILLED", "PARTIALLY_FULFILLED", "FULFILLED", "PARTIALLY_RETURNED"],
						},
					},
					{ chargeStatus: { oneOf: ["NONE", "PARTIAL"] } },
				],
				// A delivery request whose fee is not confirmed is not « awaiting payment » yet.
				keep: withMoney
					? (row) => !row.quotePending && ["attente", "partiel"].includes(paymentStatusKey(row) ?? "")
					: undefined,
			};
		case "a-chiffrer":
			return {
				where: [
					{ status: { eq: "UNCONFIRMED" } },
					{ metadata: { key: "murideen_delivery_quote", value: { eq: "1" } } },
				],
			};
		case "a-preparer":
			return {
				where: [
					{ chargeStatus: { oneOf: ["FULL", "OVERCHARGED"] } },
					{ status: { oneOf: ["UNCONFIRMED", "UNFULFILLED", "PARTIALLY_FULFILLED"] } },
				],
				// Saleor may read an order refunded in full as FULL: never « à préparer ». A pickup order
				// already marked « Prête au retrait » is prepared (its own view).
				keep: (row) =>
					!row.giftCard &&
					!row.giftCardGapBlocked &&
					!isRefundedInFull(row) &&
					!(row.pickup && row.pickupReady && row.status === "UNFULFILLED"),
			};
		case "pret-retrait":
			return {
				where: [
					{ status: { oneOf: ["UNFULFILLED", "PARTIALLY_FULFILLED"] } },
					{ isClickAndCollect: true },
					{ metadata: { key: "murideen_pickup_ready", value: { eq: "1" } } },
				],
			};
		case "expediees":
			return { where: [{ status: { eq: "FULFILLED" } }], keep: (row) => !row.giftCard };
		case "cartes-cadeaux":
			// Storefront flag (display only); the order page decides from the product types.
			return { where: [{ metadata: { key: "murideen_gift_card_order", value: { eq: "1" } } }] };
		case "carte-retenue":
			// Saleor deducts the card when the order is placed, paid or not.
			return {
				where: [
					{ status: { oneOf: ["UNCONFIRMED", "UNFULFILLED"] } },
					{ chargeStatus: { oneOf: ["NONE", "PARTIAL"] } },
					{ isGiftCardUsed: true },
				],
			};
		case "a-recrediter":
			return {
				where: [{ status: { oneOf: ["CANCELED", "EXPIRED"] } }, { isGiftCardUsed: true }],
				keep: (row) => !row.giftCardRestored,
			};
		case "ecart-carte":
			// Saleor narrows to open orders paid with a card; Studio compares counted and debited value.
			return {
				where: [
					{
						status: {
							oneOf: ["UNCONFIRMED", "UNFULFILLED", "PARTIALLY_FULFILLED", "FULFILLED", "PARTIALLY_RETURNED"],
						},
					},
					{ isGiftCardUsed: true },
				],
				keep: (row) => Boolean(row.giftCardGapBlocked),
			};
		case "annulees":
			return { where: [{ status: { eq: "CANCELED" } }] };
		case "a-rembourser":
			return { where: refundDueCondition.where, keep: (row) => owesRefund(paymentStatusKey(row)) };
	}
}

/** Kept for the counters (same conditions as the views). */
export const quickViewWhere = (view: QuickView): OrderWhereInput[] => quickViewPlan(view, true).where;

/** Payment filters offered to a staff member. */
export const paymentFilters = (withMoney: boolean) =>
	(withMoney ? (Object.keys(PAYMENT_STATUSES) as PaymentStatusKey[]) : BASIC_PAYMENT_KEYS).map((key) => ({
		value: key,
		label: PAYMENT_STATUSES[key].label,
	}));
export const FULFILMENT_FILTER_KEYS: FulfilmentStatusKey[] = [
	"non-preparee",
	"a-confirmer",
	"a-preparer",
	"partielle",
	"expediee",
	"annulee",
	"expiree",
	"retournee",
];
export const fulfilmentFilters = () =>
	FULFILMENT_FILTER_KEYS.map((key) => ({ value: key, label: FULFILMENT_STATUSES[key].label }));

/** Without amounts, the basic payment statuses map exactly onto Saleor's fields. */
function basicPaymentWhere(key: PaymentStatusKey): OrderWhereInput[] {
	const open: OrderWhereInput = {
		status: {
			oneOf: ["UNCONFIRMED", "UNFULFILLED", "PARTIALLY_FULFILLED", "FULFILLED", "PARTIALLY_RETURNED"],
		},
	};
	if (key === "attente") return [open, { chargeStatus: { eq: "NONE" } }];
	if (key === "partiel") return [open, { chargeStatus: { eq: "PARTIAL" } }];
	return [open, { chargeStatus: { oneOf: ["FULL", "OVERCHARGED"] } }];
}

export const METHOD_FILTERS = {
	wave: { label: "Wave" },
	"orange-money": { label: "Orange Money" },
} as const;
const METHOD_VALUES: Record<keyof typeof METHOD_FILTERS, string> = {
	wave: "wave",
	"orange-money": "orange_money",
};

export type ListParams = {
	q?: string;
	vue?: QuickView;
	reglement?: PaymentStatusKey;
	preparation?: FulfilmentStatusKey;
	methode?: keyof typeof METHOD_FILTERS;
	du?: string;
	au?: string;
	apres?: string;
	avant?: string;
	/** Page number shown to the merchant (cursor pagination: only ±1 moves). */
	page?: number;
	par?: (typeof PAGE_SIZES)[number];
	/** A date that could not be read (shown as a field error, never sent to Saleor). */
	dateError?: "du" | "au";
};

const pick = <T extends string>(value: unknown, allowed: Record<T, unknown>): T | undefined =>
	typeof value === "string" && Object.hasOwn(allowed, value) ? (value as T) : undefined;
/** "JJ/MM/AAAA" (what the merchant types) or "AAAA-MM-JJ" → ISO date, or null. */
export function parseDateInput(raw: string | undefined): string | null | undefined {
	const value = raw?.trim();
	if (!value) return undefined;
	const fr = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(value);
	const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
	const [year, month, day] = fr ? [fr[3], fr[2], fr[1]] : iso ? [iso[1], iso[2], iso[3]] : [];
	if (!year || !month || !day) return null;
	const date = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
	if (
		date.getUTCFullYear() !== Number(year) ||
		date.getUTCMonth() !== Number(month) - 1 ||
		date.getUTCDate() !== Number(day)
	) {
		return null;
	}
	return date.toISOString().slice(0, 10);
}

/** ISO date → "JJ/MM/AAAA" for the input field. */
export function formatDateInput(iso: string | undefined): string {
	if (!iso) return "";
	const [year, month, day] = iso.split("-");
	return `${day}/${month}/${year}`;
}
const CURSOR = /^[A-Za-z0-9+/=_-]{1,200}$/;

export function parseListParams(raw: Record<string, string | string[] | undefined>): ListParams {
	const one = (key: string): string | undefined => {
		const value = raw[key];
		return Array.isArray(value) ? value[0] : value;
	};
	const q = one("q")?.trim().slice(0, 100);
	const du = parseDateInput(one("du"));
	const au = parseDateInput(one("au"));
	const page = Number(one("page"));
	const par = Number(one("par"));
	const apres = one("apres");
	const avant = one("avant");
	return {
		q: q || undefined,
		vue: pick(one("vue"), QUICK_VIEWS),
		reglement: pick(one("reglement"), PAYMENT_STATUSES),
		preparation: pick(one("preparation"), FULFILMENT_STATUSES),
		methode: pick(one("methode"), METHOD_FILTERS),
		du: du ?? undefined,
		au: au ?? undefined,
		dateError: du === null ? "du" : au === null ? "au" : undefined,
		page: Number.isInteger(page) && page > 1 && page < 100_000 ? page : undefined,
		par: PAGE_SIZES.find((size) => size === par && size !== DEFAULT_PAGE_SIZE),
		apres: apres && CURSOR.test(apres) ? apres : undefined,
		avant: !apres && avant && CURSOR.test(avant) ? avant : undefined,
	};
}

/** Saleor variables; `methodFilter` only when the staff member may see payment details. */
export type OrdersQueryPlan = {
	variables: OrdersListQueryVariables & { where: { AND: OrderWhereInput[] } };
	/**
	 * Present when Saleor's filters can only give a superset: Studio fetches every candidate
	 * (bounded), keeps the matching ones, then paginates — so counts and pages are exact.
	 */
	keep?: (row: StatusInput) => boolean;
};

export function planOrdersQuery(
	params: ListParams,
	options: { channelId: string; timeZone: string; withMoney: boolean },
): OrdersQueryPlan {
	const and: OrderWhereInput[] = [{ channelId: { eq: options.channelId } }];
	const keeps: NonNullable<Plan["keep"]>[] = [];
	if (params.vue && (options.withMoney || !QUICK_VIEWS[params.vue].finance)) {
		const plan = quickViewPlan(params.vue, options.withMoney);
		and.push(...plan.where);
		if (plan.keep) keeps.push(plan.keep);
	}
	if (params.reglement) {
		const key = params.reglement;
		if (!options.withMoney) {
			if (BASIC_PAYMENT_KEYS.includes(key)) {
				and.push(...basicPaymentWhere(key));
				// « Réglée » excludes orders refunded in full (amount-free signal).
				if (key === "reglee") keeps.push((row) => paymentStatusKey(row) === key);
			}
		} else {
			const condition = paymentCondition(key);
			and.push(...condition.where);
			if (!condition.exact) keeps.push((row) => paymentStatusKey(row) === key);
		}
	}
	if (params.preparation) {
		const key = params.preparation;
		const condition = fulfilmentCondition(key);
		and.push(...condition.where);
		if (!condition.exact) keeps.push((row) => fulfilmentStatusKey(row) === key);
	}
	if (params.methode && options.withMoney) {
		and.push({
			transactions: [
				{ metadata: { key: "murideen.settlement.method", value: { eq: METHOD_VALUES[params.methode] } } },
			],
		});
	}
	if (params.du || params.au) {
		const range: { gte?: string; lt?: string } = {};
		if (params.du) range.gte = startOfDayInZone(params.du, options.timeZone).toISOString();
		if (params.au) {
			const next = new Date(`${params.au}T12:00:00Z`);
			next.setUTCDate(next.getUTCDate() + 1);
			range.lt = startOfDayInZone(next.toISOString().slice(0, 10), options.timeZone).toISOString();
		}
		and.push({ createdAt: range });
	}
	const size = params.par ?? DEFAULT_PAGE_SIZE;
	const keep = keeps.length
		? (row: Parameters<NonNullable<Plan["keep"]>>[0]) => keeps.every((k) => k(row))
		: undefined;
	return {
		variables: {
			where: { AND: and },
			search: params.q,
			withMoney: options.withMoney,
			...(keep
				? { first: 100 }
				: params.avant
					? { last: size, before: params.avant }
					: { first: size, after: params.apres }),
		},
		keep,
	};
}

/** Back-compatible: the Saleor variables only. */
export const buildOrdersVariables = (
	params: ListParams,
	options: { channelId: string; timeZone: string; withMoney: boolean },
) => planOrdersQuery(params, options).variables;

/** Query string for a link that keeps the current filters (pagination reset unless given). */
export function listHref(params: ListParams, change: Partial<ListParams> = {}): string {
	const next: ListParams = {
		...params,
		apres: undefined,
		avant: undefined,
		page: undefined,
		dateError: undefined,
		...change,
	};
	const search = new URLSearchParams();
	for (const [key, value] of Object.entries(next)) {
		if (key === "dateError" || value === undefined || value === "") continue;
		search.set(key, String(value));
	}
	const query = search.toString();
	return query ? `/commandes?${query}` : "/commandes";
}
