import "server-only";

import { after } from "next/server";
import {
	StatisticsOrdersDocument,
	StatisticsProductsDocument,
	type StatisticsOrdersQuery,
} from "@studio/gql/graphql";
import { audit } from "@studio/lib/audit";
import type { StaffSession } from "@studio/lib/auth/session";
import { getStudioEnv } from "@studio/lib/env";
import type { SaleorResult } from "@studio/lib/saleor/client";
import { readStoreChannel } from "@studio/lib/services/channel";
import { orderFacts } from "./facts";
import { normalizeOrder, type StatsOrder } from "./model";
import { resolvePeriod, type Period } from "./period";
import { bestSellersSection, overviewSection, type BestSellers, type Overview } from "./sections";

/**
 * « Statistiques » — bounded, throttled reads with a small result cache (Phase 9, simplified).
 *
 * - Nothing runs unless a statistics page is opened: no startup work, no daily job, no order store.
 * - One read per calculation: the channel's orders updated since the period start, 25 per page,
 *   a pause between pages so Saleor keeps serving the shop and the team first.
 * - One calculation at a time in the whole Studio process, and a 60-second cooldown between two
 *   calculations, whatever the channel, period, section or staff account. Nothing is queued: a
 *   request that cannot start gets the cached figures if there are any, otherwise a message.
 * - At most 2,000 orders per calculation: beyond, nothing is shown rather than partial figures.
 * - Results only (a few KB) are kept, 10 minutes, at most 40; a stale result is shown while it is
 *   recalculated in the background. Both sections come from the same calculation.
 * - Every request checks the kill switch, the staff member's permission and the store channel
 *   before any cached result is returned.
 */

export const PAGE_PAUSE_MS = 400;
export const MAX_ORDERS = 2_000;
export const RESULT_TTL_MS = 10 * 60_000;
const FAILURE_TTL_MS = 60_000;
const MAX_ENTRIES = 40;
/** Minimum pause between the end of one statistics calculation and the start of the next (process-wide). */
export const COOLDOWN_MS = 60_000;

export type BestSellerRow = BestSellers["top"][number] & { thumbnail: string | null };
export type Calculation = {
	at: number;
	overview: Overview;
	bestSellers: Omit<BestSellers, "top"> & { top: BestSellerRow[] };
	cost: { requests: number; orders: number; ms: number };
};
type Failure = { at: number; reason: "too_large" | "unavailable"; message: string };
type Entry = { result?: Calculation; failure?: Failure };

type Registry = {
	entries: Map<string, Entry>;
	/** The one calculation allowed at a time in the whole Studio process (any channel, period, account). */
	current: { key: string; task: Promise<Entry> } | null;
	/** When the last calculation ended (success or failure): the next one may start COOLDOWN_MS later. */
	lastEnded: number;
};
const registry: Registry = ((globalThis as { __murideenStatisticsV2?: Registry }).__murideenStatisticsV2 ??= {
	entries: new Map(),
	current: null,
	lastEnded: 0,
});

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

class TooLarge extends Error {}

async function readOrders(
	session: StaffSession,
	channelId: string,
	since: string,
): Promise<{ orders: StatsOrder[]; requests: number }> {
	const orders: StatsOrder[] = [];
	let after: string | null = null;
	let requests = 0;
	for (;;) {
		const result: SaleorResult<StatisticsOrdersQuery> = await session.saleor(StatisticsOrdersDocument, {
			variables: { channelId, since, after },
		});
		requests += 1;
		if (!result.ok) throw new Error("read failed");
		const page: StatisticsOrdersQuery["orders"] = result.data.orders;
		for (const edge of page?.edges ?? []) orders.push(normalizeOrder(edge.node));
		if (!page?.pageInfo.hasNextPage || !page.pageInfo.endCursor) return { orders, requests };
		if (orders.length >= MAX_ORDERS) throw new TooLarge();
		after = page.pageInfo.endCursor;
		await sleep(PAGE_PAUSE_MS);
	}
}

async function calculate(
	session: StaffSession,
	channel: { id: string; slug: string; currency: string },
	period: Period,
	timeZone: string,
): Promise<Calculation> {
	const started = Date.now();
	const heapBefore = process.memoryUsage().heapUsed;
	const { orders, requests } = await readOrders(session, channel.id, new Date(period.from).toISOString());
	const facts = orders.map((order) => orderFacts(order, channel.currency));
	const overview = overviewSection(facts, period, timeZone);
	const best = bestSellersSection(facts, period);
	let extra = 0;
	const ids = best.top.map((row) => row.productId).filter((id): id is string => Boolean(id));
	const thumbs = new Map<string, string | null>();
	if (ids.length) {
		const result = await session.saleor(StatisticsProductsDocument, {
			variables: { ids, channel: channel.slug },
		});
		extra += 1;
		if (result.ok)
			for (const edge of result.data.products?.edges ?? [])
				thumbs.set(edge.node.id, edge.node.thumbnail?.url ?? null);
	}
	const ms = Date.now() - started;
	console.info(
		JSON.stringify({
			at: new Date().toISOString(),
			scope: "studio.statistics",
			event: "calculated",
			channel: channel.slug,
			period: `${period.fromDate}..${period.toDate}`,
			orders: orders.length,
			requests: requests + extra,
			ms,
			heapDeltaMb: Math.round(((process.memoryUsage().heapUsed - heapBefore) / 1048576) * 10) / 10,
		}),
	);
	return {
		at: Date.now(),
		overview,
		bestSellers: {
			...best,
			top: best.top.map((row) => ({
				...row,
				thumbnail: row.productId ? (thumbs.get(row.productId) ?? null) : null,
			})),
		},
		cost: { requests: requests + extra, orders: orders.length, ms },
	};
}

function remember(key: string, entry: Entry) {
	registry.entries.delete(key);
	registry.entries.set(key, entry);
	while (registry.entries.size > MAX_ENTRIES) {
		const oldest = registry.entries.keys().next().value;
		if (oldest === undefined) break;
		registry.entries.delete(oldest);
	}
}

type Busy = { reason: "running" | "cooldown"; message: string };
type Slot = { task: Promise<Entry> } | { busy: Busy };

function busy(reason: Busy["reason"], waitMs = 0): Busy {
	const seconds = Math.max(1, Math.ceil(waitMs / 1000));
	return {
		reason,
		message:
			reason === "running"
				? "Un autre calcul de statistiques est en cours. Pour ne pas ralentir la boutique, un seul calcul est fait à la fois : réessayez dans une minute environ."
				: `Un calcul de statistiques vient de se terminer. Pour ne pas ralentir la boutique, le prochain calcul sera possible dans ${seconds} seconde${seconds > 1 ? "s" : ""}.`,
	};
}

/**
 * Starts the calculation for `key` if nothing else is running and the cooldown is over; joins it if
 * this very calculation is already running; otherwise refuses at once (nothing is queued, nothing is
 * started later on its own).
 */
function claim(
	key: string,
	session: StaffSession,
	channel: { id: string; slug: string; currency: string },
	period: Period,
	timeZone: string,
	now: number,
): Slot {
	const current = registry.current;
	if (current?.key === key) return { task: current.task };
	if (current) return deferred("running");
	const wait = registry.lastEnded + COOLDOWN_MS - now;
	if (wait > 0) return deferred("cooldown", wait);
	const task = (async (): Promise<Entry> => {
		try {
			const result = await calculate(session, channel, period, timeZone);
			const entry = { result };
			remember(key, entry);
			return entry;
		} catch (error) {
			const failure: Failure =
				error instanceof TooLarge
					? {
							at: Date.now(),
							reason: "too_large",
							message:
								"Trop de commandes sur cette période pour la calculer sans ralentir la boutique (plus de 2 000). Choisissez une période plus courte.",
						}
					: {
							at: Date.now(),
							reason: "unavailable",
							message:
								"Les statistiques ne peuvent pas être calculées pour le moment. Réessayez dans un instant.",
						};
			// Keep the last good result if there is one; remember the failure to avoid re-reading at once.
			const previous = registry.entries.get(key);
			const entry = { result: failure.reason === "too_large" ? undefined : previous?.result, failure };
			remember(key, entry);
			console.info(
				JSON.stringify({
					at: new Date().toISOString(),
					scope: "studio.statistics",
					event: "failed",
					reason: failure.reason,
				}),
			);
			return entry;
		} finally {
			registry.current = null;
			registry.lastEnded = Date.now();
		}
	})();
	registry.current = { key, task };
	return { task };

	function deferred(reason: Busy["reason"], waitMs = 0): Slot {
		console.info(
			JSON.stringify({ at: new Date().toISOString(), scope: "studio.statistics", event: "deferred", reason }),
		);
		return { busy: busy(reason, waitMs) };
	}
}

export type StatisticsView = {
	period: Period;
	currency: string;
	calculation: Calculation;
	/** Older than 10 minutes: being recalculated in the background. */
	refreshing: boolean;
	/** Older than 10 minutes and cannot be recalculated now (another calculation, or the cooldown). */
	deferred: string | null;
	/** The last attempt failed; the figures shown are the last complete ones. */
	lastFailure: { at: number } | null;
};
export type StatisticsResult =
	| { status: "ok"; data: StatisticsView }
	| { status: "forbidden" }
	| { status: "disabled" }
	/** No result for this period yet, and a calculation cannot start now: nothing is queued. */
	| { status: "busy"; message: string; period: Period }
	| { status: "unavailable"; message: string; period: Period | null };

type PeriodInput = { periode?: string | null; du?: string | null; au?: string | null };
const keyOf = (channelId: string, period: Period) =>
	`${channelId}|${period.preset}|${period.fromDate}|${period.toDate}`;

/** The period a page shows (resolved without reading Saleor; for the frame while figures load). */
export function statisticsPeriod(input: PeriodInput, now = Date.now()): Period {
	return resolvePeriod(input, now, getStudioEnv().timeZone);
}

/** Both sections for the staff member asking, now. Checks run before any cached result. */
export async function readStatistics(
	session: StaffSession,
	input: PeriodInput,
	now = Date.now(),
): Promise<StatisticsResult> {
	const env = getStudioEnv();
	if (!env.statisticsEnabled) return { status: "disabled" };
	if (!session.can("stats.view").allowed) return { status: "forbidden" };
	const channel = await readStoreChannel(session);
	if (channel.status === "forbidden") return { status: "forbidden" };
	if (channel.status !== "ok") return { status: "unavailable", message: channel.message, period: null };
	const period = resolvePeriod(input, now, env.timeZone);
	const key = keyOf(channel.data.id, period);
	const view = (
		entry: Entry & { result: Calculation },
		extra: Partial<StatisticsView> = {},
	): StatisticsResult => ({
		status: "ok",
		data: {
			period,
			currency: channel.data.currency,
			calculation: entry.result,
			refreshing: false,
			deferred: null,
			lastFailure: entry.failure ? { at: entry.failure.at } : null,
			...extra,
		},
	});
	let entry = registry.entries.get(key);
	const age = (at: number) => now - at;
	const failureFresh = Boolean(
		entry?.failure &&
		age(entry.failure.at) < (entry.failure.reason === "too_large" ? RESULT_TTL_MS : FAILURE_TTL_MS),
	);
	const usable = entry?.result ? (entry as Entry & { result: Calculation }) : null;
	const needsCalculation = usable ? age(usable.result.at) > RESULT_TTL_MS && !failureFresh : !failureFresh;
	if (needsCalculation) {
		const slot = claim(key, session, channel.data, period, env.timeZone, now);
		if ("busy" in slot) {
			if (usable) return view(usable, { deferred: slot.busy.message });
			return { status: "busy", message: slot.busy.message, period };
		}
		if (usable) {
			// Show the last complete figures at once; the new ones replace them when calculated.
			after(() => slot.task.then(() => undefined));
			return view(usable, { refreshing: true, lastFailure: null });
		}
		entry = await slot.task;
	}
	if (!entry?.result)
		return {
			status: "unavailable",
			message: entry?.failure?.message ?? "Statistiques indisponibles.",
			period,
		};
	return view(entry as Entry & { result: Calculation });
}

/** « Actualiser »: recalculates the period now if no calculation is running and the cooldown is over (audited). */
export async function refreshStatistics(
	session: StaffSession,
	input: PeriodInput,
	now = Date.now(),
): Promise<{ ok: boolean; message: string }> {
	const env = getStudioEnv();
	if (!env.statisticsEnabled) return { ok: false, message: "Les statistiques sont désactivées." };
	if (!session.can("stats.view").allowed) {
		audit("stats.rejected", { userId: session.identity.id, action: "refresh" });
		return { ok: false, message: "Votre compte n'a pas accès aux statistiques." };
	}
	const channel = await readStoreChannel(session);
	if (channel.status !== "ok")
		return { ok: false, message: "Les statistiques ne peuvent pas être actualisées pour le moment." };
	const period = resolvePeriod(input, now, env.timeZone);
	const slot = claim(keyOf(channel.data.id, period), session, channel.data, period, env.timeZone, now);
	if ("busy" in slot) return { ok: false, message: slot.busy.message };
	const entry = await slot.task;
	if (entry.failure && (!entry.result || entry.failure.at >= now))
		return { ok: false, message: entry.failure.message };
	audit("stats.refreshed", { userId: session.identity.id });
	return { ok: true, message: "Statistiques actualisées." };
}

/** Test helper. */
export function resetStatistics(): void {
	registry.entries.clear();
	registry.current = null;
	registry.lastEnded = 0;
}
