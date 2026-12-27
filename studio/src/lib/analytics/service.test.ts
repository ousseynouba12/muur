import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const env = { statisticsEnabled: true, timeZone: "Africa/Dakar" };
vi.mock("@studio/lib/env", () => ({ getStudioEnv: () => env }));
vi.mock("@studio/lib/audit", () => ({ audit: vi.fn() }));
const background: Promise<unknown>[] = [];
vi.mock("next/server", () => ({ after: (task: () => Promise<unknown>) => background.push(task()) }));
let channel = { id: "CH1", slug: "studio-test", currency: "XOF" };
vi.mock("@studio/lib/services/channel", () => ({
	readStoreChannel: async () => ({ status: "ok", data: channel }),
}));

import { StatisticsOrdersDocument, StatisticsProductsDocument } from "@studio/gql/graphql";
import {
	COOLDOWN_MS,
	MAX_ORDERS,
	readStatistics,
	refreshStatistics,
	resetStatistics,
	RESULT_TTL_MS,
} from "./service";

function order(i: number) {
	return {
		id: `O${i}`,
		created: new Date(Date.now() - 3_600_000).toISOString(),
		status: "UNFULFILLED",
		chargeStatus: "FULL",
		total: { gross: { amount: 11500, currency: "XOF" } },
		subtotal: { gross: { amount: 10000 } },
		shippingPrice: { gross: { amount: 1500 } },
		lines: [
			{
				id: `L${i}`,
				quantity: 1,
				productName: "Robe",
				isShippingRequired: true,
				unitPrice: { gross: { amount: 10000 } },
				totalPrice: { gross: { amount: 10000 } },
				variant: { product: { id: "P1", productType: { kind: "NORMAL" } } },
			},
		],
		fulfillments: [],
		giftCards: [],
		transactions: [],
		payments: [],
		records: {},
		wording: {},
	};
}

/** A staff session whose Saleor client serves `total` orders in pages of 50. */
function session(total: number, opts: { allowed?: boolean; fail?: boolean; delay?: number } = {}) {
	const log = { pages: 0, products: 0, active: 0, maxActive: 0 };
	const s = {
		identity: { id: "U" },
		can: (capability: string) => ({ allowed: capability === "stats.view" ? (opts.allowed ?? true) : true }),
		saleor: vi.fn(async (document: unknown, options: { variables: { after?: string | null } }) => {
			log.active += 1;
			log.maxActive = Math.max(log.maxActive, log.active);
			await new Promise((r) => setTimeout(r, opts.delay ?? 2));
			log.active -= 1;
			if (document === StatisticsProductsDocument) {
				log.products += 1;
				return {
					ok: true,
					data: {
						products: {
							edges: [{ node: { id: "P1", name: "Robe", thumbnail: { url: "https://x/t.jpg" } } }],
						},
					},
				};
			}
			if (document !== StatisticsOrdersDocument) throw new Error("unexpected");
			log.pages += 1;
			if (opts.fail) return { ok: false, error: { kind: "network" } };
			const from = options.variables.after ? Number(options.variables.after) : 0;
			const nodes = Array.from({ length: Math.max(0, Math.min(50, total - from)) }, (_, k) =>
				order(from + k),
			);
			const next = from + 50 < total;
			return {
				ok: true,
				data: {
					orders: {
						pageInfo: { hasNextPage: next, endCursor: next ? String(from + 50) : null },
						edges: nodes.map((node) => ({ node })),
					},
				},
			};
		}),
	};
	return { s: s as never, log };
}

beforeEach(() => {
	resetStatistics();
	env.statisticsEnabled = true;
	channel = { id: "CH1", slug: "studio-test", currency: "XOF" };
	background.length = 0;
});

describe("statistics service", () => {
	it("one bounded read for both sections; thumbnails in one query; cached afterwards", async () => {
		const { s, log } = session(120);
		const first = await readStatistics(s, { periode: "30j" });
		expect(first.status).toBe("ok");
		if (first.status !== "ok") return;
		expect(first.data.calculation.cost).toMatchObject({ orders: 120, requests: 4 });
		expect(first.data.calculation.overview.commandes).toBe(120);
		expect(first.data.calculation.bestSellers.top[0]).toMatchObject({
			quantity: 120,
			thumbnail: "https://x/t.jpg",
		});
		await readStatistics(s, { periode: "30j" });
		expect([log.pages, log.products]).toEqual([3, 1]);
	});

	it("the kill switch reads nothing", async () => {
		env.statisticsEnabled = false;
		const { s, log } = session(10);
		expect((await readStatistics(s, {})).status).toBe("disabled");
		expect(log.pages).toBe(0);
	});

	it("permission is checked before any cached result", async () => {
		const { s } = session(10);
		await readStatistics(s, {});
		const denied = session(10, { allowed: false });
		expect((await readStatistics(denied.s, {})).status).toBe("forbidden");
		expect(denied.log.pages).toBe(0);
	});

	it("channels never share results", async () => {
		const { s, log } = session(10);
		const first = await readStatistics(s, {});
		channel = { id: "CH2", slug: "autre", currency: "XOF" };
		const later = Date.now() + COOLDOWN_MS + 1_000;
		const second = await readStatistics(s, {}, later);
		expect(log.pages).toBe(2);
		expect(first.status === "ok" && second.status === "ok").toBe(true);
	});

	it("one calculation at a time: identical requests share it, others are refused at once (nothing queued)", async () => {
		const { s, log } = session(120, { delay: 5 });
		const other = session(120, { delay: 5 });
		const results = await Promise.all([
			readStatistics(s, { periode: "30j" }),
			readStatistics(s, { periode: "30j" }),
			readStatistics(s, { periode: "30j" }),
			readStatistics(s, { periode: "7j" }),
			readStatistics(other.s, { periode: "aujourdhui" }),
		]);
		expect(results.map((r) => r.status)).toEqual(["ok", "ok", "ok", "busy", "busy"]);
		expect(log.pages + other.log.pages).toBe(3); // one calculation of 3 pages
		expect(log.maxActive).toBe(1);
		const busy = results[3];
		expect(busy.status === "busy" && busy.message).toMatch(/un seul calcul est fait à la fois/);
	});

	it("60-second cooldown between calculations, whatever the period, section, channel or account", async () => {
		const owner = session(10);
		const payments = session(10);
		const now = Date.now();
		await readStatistics(owner.s, { periode: "30j" }, now);
		// Same period from either section or account: the cached result, no calculation.
		expect((await readStatistics(payments.s, { periode: "30j" }, now + 1_000)).status).toBe("ok");
		// Another period, another account, a custom range: refused during the cooldown.
		for (const input of [
			{ periode: "7j" },
			{ periode: "hier" },
			{ periode: "perso", du: "2026-12-01", au: "2026-12-10" },
		]) {
			const r = await readStatistics(payments.s, input, now + 30_000);
			expect(r.status).toBe("busy");
			expect(r.status === "busy" && r.message).toMatch(/prochain calcul sera possible dans \d+ secondes?/);
		}
		channel = { id: "CH2", slug: "autre", currency: "XOF" };
		expect((await readStatistics(owner.s, { periode: "7j" }, now + 30_000)).status).toBe("busy");
		channel = { id: "CH1", slug: "studio-test", currency: "XOF" };
		expect(owner.log.pages + payments.log.pages).toBe(1);
		// Nothing starts on its own when the cooldown ends.
		expect(background).toHaveLength(0);
		// After it, the next request may calculate.
		expect((await readStatistics(payments.s, { periode: "7j" }, now + COOLDOWN_MS + 5_000)).status).toBe(
			"ok",
		);
		expect(payments.log.pages).toBe(1);
	});

	it("beyond 2,000 orders: nothing shown, and the refusal is remembered (no re-read)", async () => {
		const { s, log } = session(MAX_ORDERS + 1);
		const result = await readStatistics(s, {});
		expect(result.status).toBe("unavailable");
		expect(log.pages).toBe(MAX_ORDERS / 50);
		await readStatistics(s, {}, Date.now() + COOLDOWN_MS + 1_000);
		expect(log.pages).toBe(MAX_ORDERS / 50);
	}, 30_000);

	it("a stale result is served while recalculating; a failed recalculation keeps the last complete result", async () => {
		vi.useFakeTimers({ toFake: ["Date"] });
		try {
			const start = Date.parse("2026-12-26T12:00:00Z");
			vi.setSystemTime(start);
			const ok = session(10);
			await readStatistics(ok.s, {});
			vi.setSystemTime(start + RESULT_TTL_MS + 5_000);
			const failing = session(10, { fail: true });
			const stale = await readStatistics(failing.s, {});
			expect(stale.status === "ok" && stale.data.refreshing).toBe(true);
			await Promise.all(background);
			const after = await readStatistics(failing.s, {});
			expect(after.status).toBe("ok");
			if (after.status === "ok") {
				expect(after.data.calculation.overview.commandes).toBe(10);
				expect(after.data.lastFailure).not.toBeNull();
			}
			expect(failing.log.pages).toBe(1); // the failure is remembered: no immediate re-read
		} finally {
			vi.useRealTimers();
		}
	});

	it("a stale result that cannot be recalculated now is still served, marked, with nothing queued", async () => {
		vi.useFakeTimers({ toFake: ["Date"] });
		try {
			const start = Date.parse("2026-12-26T12:00:00Z");
			vi.setSystemTime(start);
			const { s, log } = session(10);
			await readStatistics(s, { periode: "30j" });
			vi.setSystemTime(start + RESULT_TTL_MS - 10_000);
			await readStatistics(s, { periode: "7j" }); // ends at ~TTL − 10 s: cooldown until ~TTL + 50 s
			vi.setSystemTime(start + RESULT_TTL_MS + 5_000);
			const r = await readStatistics(s, { periode: "30j" });
			expect(r.status).toBe("ok");
			if (r.status === "ok") {
				expect(r.data.refreshing).toBe(false);
				expect(r.data.deferred).toMatch(/prochain calcul/);
			}
			expect(log.pages).toBe(2);
			expect(background).toHaveLength(0);
		} finally {
			vi.useRealTimers();
		}
	});

	it("« Actualiser » is refused during the cooldown, for any period or account", async () => {
		const { s, log } = session(10);
		const other = session(10);
		const now = Date.now();
		await readStatistics(s, {}, now);
		const refused = await refreshStatistics(s, {}, now + 1_000);
		expect(refused.ok).toBe(false);
		expect(refused.message).toMatch(/prochain calcul sera possible/);
		expect((await refreshStatistics(other.s, { periode: "7j" }, now + 2_000)).ok).toBe(false);
		expect(log.pages + other.log.pages).toBe(1);
		expect((await refreshStatistics(other.s, {}, now + COOLDOWN_MS + 5_000)).ok).toBe(true);
		expect(other.log.pages).toBe(1);
	});
});
