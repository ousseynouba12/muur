import { beforeEach, describe, expect, it, vi } from "vitest";
import { testEnv } from "@studio/test/fixtures";

vi.mock("server-only", () => ({}));
vi.mock("@studio/lib/env", () => ({ getStudioEnv: () => ({ ...testEnv, channel: "boutique" }) }));
vi.mock("react", async (original) => ({
	...(await original<typeof import("react")>()),
	cache: <T>(fn: T) => fn,
}));

const rules = await import("./rules");
const ops = await import("./operations");
const { stockAlerts } = await import("@studio/lib/metrics/stock");
const { readStockAlerts } = await import("@studio/lib/services/stock");
const { readInventory } = await import("@studio/lib/services/inventory");
const { initialStockTarget } = await import("@studio/lib/products/operations");

const W = { id: "V2FyZWhvdXNlOjE=", name: "Dakar" };
const W2 = { id: "V2FyZWhvdXNlOjI=", name: "Thiès" };
const OTHER = { id: "V2FyZWhvdXNlOjk=", name: "Autre canal" };
const variantId = (n: number) => btoa(`ProductVariant:${n}`);
const PRODUCT = btoa("Product:7");
const op = (n: number) => `op-${String(n).padStart(4, "0")}-aaaaaaaaaaaa`;

/* ============================================================== fake Saleor */

type Line = {
	id: string;
	warehouse: { id: string; name: string };
	quantity: number;
	quantityAllocated: number;
	quantityReserved: number;
};
type Variant = {
	id: string;
	name: string;
	sku: string;
	trackInventory: boolean;
	stocks: Line[];
	history: string | null;
	pending: string | null;
	size: string;
};

function fakeSaleor(
	options: { warehouses?: { id: string; name: string }[]; threshold?: string | null } = {},
) {
	const state = {
		warehouses: options.warehouses ?? [W],
		threshold: options.threshold ?? null,
		variants: new Map<string, Variant>(),
		writes: [] as Record<string, unknown>[],
		/** Variant ids Saleor rejects (row error). */
		reject: new Set<string>(),
		/** Commit the write, then lose the answer (timeout after commit). */
		loseAnswerAfterCommit: false,
		/** Lose the answer without committing. */
		loseAnswerBeforeCommit: false,
		/** Lose the answer of the stock write without committing it (it may commit later). */
		holdWrite: null as null | Record<string, unknown>,
		/** The marker write fails (Saleor unavailable). */
		failMarker: false,
		/** Simulate a concurrent order between the dialog and the write. */
		beforeRead: null as null | (() => void),
		thresholdWrites: [] as string[],
		next: 1,
	};
	const add = (n: number, size: string, quantity: number, allocated = 0, extra: Partial<Variant> = {}) => {
		state.variants.set(variantId(n), {
			id: variantId(n),
			name: size,
			sku: `ABY-${size}`,
			trackInventory: true,
			size,
			history: null,
			pending: null,
			stocks: [
				{ id: `stock-${n}`, warehouse: W, quantity, quantityAllocated: allocated, quantityReserved: 0 },
				// A warehouse of another channel: never counted, never written.
				{ id: `stock-${n}-x`, warehouse: OTHER, quantity: 99, quantityAllocated: 0, quantityReserved: 0 },
			],
			...extra,
		});
	};
	const node = (v: Variant) => ({
		id: v.id,
		name: v.name,
		sku: v.sku,
		trackInventory: v.trackInventory,
		preorder: null,
		attributes: [{ attribute: { name: "Taille" }, values: [{ name: v.size }] }],
		product: { id: PRODUCT, name: "Abaya test", thumbnail: null, category: { id: "Q2F0ZWdvcnk6MQ==" } },
		stocks: v.stocks.map((line) => ({ ...line })),
		history: v.history,
		pending: v.pending,
	});
	const handlers: Record<string, (vars: Record<string, unknown>) => unknown> = {
		DashboardChannel: () => ({
			channel: {
				id: "Q2hhbm5lbDox",
				slug: "boutique",
				currencyCode: "XOF",
				warehouses: state.warehouses,
				settlement: [],
				lowStock: state.threshold,
			},
		}),
		InventoryVariants: () => ({
			productVariants: {
				pageInfo: { hasNextPage: false, endCursor: null },
				edges: [...state.variants.values()].map((v) => ({ node: node(v) })),
			},
		}),
		InventoryVariant: (vars) => {
			state.beforeRead?.();
			const v = state.variants.get(vars.id as string);
			return { productVariant: v ? node(v) : null };
		},
		InventoryProductVariants: () => ({
			product: {
				id: PRODUCT,
				name: "Abaya test",
				channelListings: [{ channel: { slug: "boutique" } }],
				variants: [...state.variants.values()].map(node),
			},
		}),
		StudioStockWrite: (vars) => {
			state.writes.push(vars);
			const rows = vars.variants as {
				id: string;
				stocks?: {
					update?: { stock: string; quantity: number }[];
					create?: { warehouse: string; quantity: number }[];
				};
				privateMetadata?: { key: string; value: string }[];
			}[];
			const policy = vars.errorPolicy as string;
			const stockWrite = rows.some((row) => row.stocks);
			const results = rows.map((row) =>
				stockWrite && state.reject.has(row.id)
					? { productVariant: null, errors: [{ code: "INVALID", field: "stocks", message: "x", path: null }] }
					: { productVariant: { id: row.id }, errors: [] },
			);
			const anyError = results.some((result) => result.errors.length > 0);
			if (!(policy === "REJECT_EVERYTHING" && anyError))
				rows.forEach((row, index) => {
					if (results[index]!.errors.length) return;
					const v = state.variants.get(row.id)!;
					for (const update of row.stocks?.update ?? [])
						v.stocks.find((line) => line.id === update.stock)!.quantity = update.quantity;
					for (const create of row.stocks?.create ?? [])
						v.stocks.push({
							id: `stock-new-${state.next++}`,
							warehouse: state.warehouses.find((w) => w.id === create.warehouse)!,
							quantity: create.quantity,
							quantityAllocated: 0,
							quantityReserved: 0,
						});
					for (const meta of row.privateMetadata ?? []) {
						if (meta.key === rules.STOCK_HISTORY_KEY) v.history = meta.value;
						if (meta.key === rules.STOCK_PENDING_KEY) v.pending = meta.value;
					}
				});
			return {
				productVariantBulkUpdate: {
					count: results.filter((result) => result.productVariant).length,
					results:
						policy === "REJECT_EVERYTHING" && anyError
							? results.map((result) => ({ ...result, productVariant: null }))
							: results,
					errors:
						anyError && policy === "REJECT_EVERYTHING"
							? [{ code: "INVALID", field: null, message: "x", path: null }]
							: [],
				},
			};
		},
		StudioLowStockThresholdUpdate: (vars) => {
			state.thresholdWrites.push(vars.value as string);
			state.threshold = vars.value as string;
			return { updateMetadata: { errors: [] } };
		},
	};
	const saleor = vi.fn(
		async (document: { toString(): string }, options?: { variables?: Record<string, unknown> }) => {
			const name = /(?:query|mutation) (\w+)/.exec(document.toString())?.[1] ?? "?";
			const variables = options?.variables ?? {};
			const isStockWrite =
				name === "StudioStockWrite" &&
				(variables.variants as { stocks?: unknown }[]).some((row) => row.stocks);
			if (name === "StudioStockWrite" && !isStockWrite && state.failMarker) {
				state.failMarker = false;
				return { ok: false, error: { kind: "network", message: "down" } };
			}
			if (isStockWrite && state.loseAnswerBeforeCommit) {
				// Still running inside Saleor: kept aside, may be committed later by the test.
				state.loseAnswerBeforeCommit = false;
				state.holdWrite = variables;
				return { ok: false, error: { kind: "network", message: "timeout" } };
			}
			const handler = handlers[name];
			if (!handler) throw new Error(`unexpected ${name}`);
			const data = handler(options?.variables ?? {});
			if (isStockWrite && state.loseAnswerAfterCommit) {
				state.loseAnswerAfterCommit = false;
				return { ok: false, error: { kind: "network", message: "timeout" } };
			}
			return { ok: true, data };
		},
	);
	/** Commits the write Saleor was still processing (late commit). */
	const commitHeld = () => {
		if (state.holdWrite) handlers.StudioStockWrite!(state.holdWrite);
		state.holdWrite = null;
	};
	return { state, saleor, add, commitHeld };
}

const session = (saleor: unknown, capabilities = ["inventory.manage"]) =>
	({
		identity: {
			id: "VXNlcjox",
			firstName: "Awa",
			lastName: "Diop",
			email: "awa@example.com",
			permissions: new Set(["MANAGE_PRODUCTS"]),
		},
		can: (capability: string) =>
			capabilities.includes(capability)
				? { allowed: true }
				: { allowed: false, reason: "missing_permission" },
		saleor,
	}) as never;

const expected = (quantity: number, allocated = 0) => ({ quantity, allocated, reserved: 0 });

/* ===================================================================== rules */

describe("status rules (one threshold everywhere)", () => {
	it("En stock above the threshold, Stock faible from 1 to it, En rupture at 0, untracked apart", () => {
		expect(rules.stockStatus(6, 5)).toBe("en-stock");
		expect(rules.stockStatus(5, 5)).toBe("faible");
		expect(rules.stockStatus(1, 5)).toBe("faible");
		expect(rules.stockStatus(0, 5)).toBe("rupture");
		expect(rules.stockStatus(0, 5, false)).toBe("non-suivi");
		expect(rules.stockStatus(1, 0)).toBe("en-stock"); // threshold 0: only ruptures alert
	});

	it("reads the stored threshold, falling back to 5 when absent or invalid", () => {
		expect(rules.parseThreshold(null)).toBe(5);
		expect(rules.parseThreshold("8")).toBe(8);
		expect(rules.parseThreshold("-1")).toBe(5);
		expect(rules.parseThreshold("2.5")).toBe(5);
		expect(rules.parseThreshold("5000")).toBe(5);
		expect(rules.checkThreshold("abc")).toMatchObject({ ok: false });
		expect(rules.checkThreshold(" 0 ")).toEqual({ ok: true, value: 0 });
	});

	it("never counts another channel's warehouse nor an untracked variant as out of stock", () => {
		const row = rules.inventoryRow(
			{
				id: "v",
				name: "M",
				trackInventory: false,
				product: { id: "p", name: "P" },
				stocks: [{ warehouse: OTHER, quantity: 50, quantityAllocated: 0 }],
			},
			new Set([W.id]),
			5,
		);
		expect(row).toMatchObject({ status: "non-suivi", figures: { physical: 0, available: 0 } });
		const summary = rules.inventorySummary([row]);
		expect(summary).toMatchObject({ untracked: 1, out: 0, alerts: 0, tracked: 0 });
	});

	it("allocations and checkout reservations reduce what is available, per stock line", () => {
		const row = rules.inventoryRow(
			{
				id: "v",
				name: "M",
				trackInventory: true,
				product: { id: "p", name: "P" },
				stocks: [{ warehouse: W, quantity: 10, quantityAllocated: 6, quantityReserved: 2 }],
			},
			new Set([W.id]),
			5,
		);
		expect(row.figures).toEqual({
			physical: 10,
			allocated: 6,
			reserved: 2,
			available: 2,
			blocked: 0,
			blockedCause: null,
		});
		expect(row.status).toBe("faible");
	});
});

describe("adjustment rules", () => {
	const current = { quantity: 10, allocated: 3, reserved: 0 };
	const plan = (type: string, quantity: unknown, reason = "livraison", note = "") =>
		rules.planAdjustment({ type, quantity, reason, note }, current);

	it("adds, removes or sets the counted quantity", () => {
		expect(plan("reappro", "5")).toMatchObject({
			ok: true,
			plan: { before: 10, after: 15, difference: 5, availableAfter: 12 },
		});
		expect(plan("sortie", 2, "endommage")).toMatchObject({ ok: true, plan: { after: 8, difference: -2 } });
		expect(plan("correction", "7", "inventaire")).toMatchObject({
			ok: true,
			plan: { after: 7, difference: -3 },
		});
	});

	it("rejects negative, decimal, excessive, empty-reason, unexplained « Autre » and no-op adjustments", () => {
		expect(plan("reappro", "-2")).toMatchObject({ ok: false, field: "quantity" });
		expect(plan("reappro", "1.5")).toMatchObject({ ok: false, field: "quantity" });
		expect(plan("reappro", "1e3")).toMatchObject({ ok: false, field: "quantity" });
		expect(plan("reappro", "100001")).toMatchObject({ ok: false, field: "quantity" });
		expect(plan("reappro", "0")).toMatchObject({ ok: false, field: "quantity" });
		expect(plan("reappro", "3", "")).toMatchObject({ ok: false, field: "reason" });
		expect(plan("reappro", "3", "endommage")).toMatchObject({ ok: false, field: "reason" }); // not a restock reason
		expect(plan("sortie", "3", "autre", "  ")).toMatchObject({ ok: false, field: "note" });
		expect(plan("correction", "10", "inventaire")).toMatchObject({
			ok: false,
			message: expect.stringMatching(/rien à ajuster/),
		});
	});

	it("never lets physical stock go below what orders hold, and explains it", () => {
		const below = plan("correction", "2", "inventaire");
		expect(below).toMatchObject({ ok: false, conflict: true });
		expect(below.ok ? "" : below.message).toMatch(/3 unités sont réservées.*commandes/);
		expect(plan("sortie", "8", "perdu")).toMatchObject({ ok: false, conflict: true });
		expect(plan("sortie", "7", "perdu")).toMatchObject({ ok: true, plan: { after: 3, availableAfter: 0 } });
	});

	it("keeps a bounded history and ignores corrupted metadata", () => {
		let raw: string | null = "not json";
		expect(rules.parseHistory(raw)).toEqual([]);
		for (let i = 0; i < rules.HISTORY_PER_VARIANT + 5; i++)
			raw = rules.appendHistory(raw, {
				v: 1,
				id: op(i),
				at: `2026-12-2${i % 10}T10:00:00Z`,
				type: "reappro",
				reason: "livraison",
				warehouse: W,
				product: "P",
				variant: "M",
				before: i,
				after: i + 1,
				staff: { id: "u", name: "Awa" },
			});
		const entries = rules.parseHistory(raw);
		expect(entries).toHaveLength(rules.HISTORY_PER_VARIANT);
		expect(entries[0]!.id).toBe(op(rules.HISTORY_PER_VARIANT + 4)); // newest first, oldest dropped
	});

	it("filters history by type and dates (JJ/MM/AAAA accepted)", () => {
		const entry = (id: string, at: string, type: "reappro" | "sortie") => ({
			v: 1 as const,
			id,
			at,
			type,
			reason: "x",
			warehouse: W,
			product: "Abaya",
			variant: "M",
			before: 1,
			after: 2,
			staff: { id: "u", name: "Awa" },
		});
		const list = [
			entry("a", "2026-12-01T10:00:00Z", "reappro"),
			entry("b", "2026-12-20T10:00:00Z", "sortie"),
		];
		const params = rules.parseHistoryParams({ du: "10/12/2026", type: "sortie" });
		expect(params).toMatchObject({ du: "2026-12-10", type: "sortie" });
		expect(rules.filterHistory(list, params).map((e) => e.id)).toEqual(["b"]);
		expect(rules.parseHistoryParams({ du: "31/02/2026x" }).du).toBeUndefined();
	});
});

/* ================================================================ operations */

describe("adjustStock", () => {
	let fake: ReturnType<typeof fakeSaleor>;
	beforeEach(() => {
		fake = fakeSaleor();
		fake.add(1, "M", 10, 3);
	});
	const adjust = (input: Record<string, unknown>, s = session(fake.saleor)) =>
		ops.adjustStock(s, {
			variantId: variantId(1),
			type: "reappro",
			quantity: "5",
			reason: "livraison",
			note: "",
			expected: expected(10, 3),
			operationId: op(1),
			...input,
		});

	it("writes the absolute quantity and its history entry in ONE Saleor call, in the channel warehouse only", async () => {
		const result = await adjust({});
		expect(result).toMatchObject({ ok: true, current: { quantity: 15, allocated: 3 } });
		// 1 marker write, then 1 write carrying stock + history + marker removal.
		expect(fake.state.writes).toHaveLength(2);
		const row = (
			fake.state.writes[1]!.variants as {
				stocks: unknown;
				privateMetadata: { key: string; value: string }[];
			}[]
		)[0]!;
		expect(row.stocks).toEqual({ update: [{ stock: "stock-1", quantity: 15 }] });
		expect(row.privateMetadata.find((m) => m.key === rules.STOCK_PENDING_KEY)?.value).toBe("");
		expect(fake.state.variants.get(variantId(1))!.pending).toBe("");
		const history = rules.parseHistory(row.privateMetadata[0]!.value);
		expect(history[0]).toMatchObject({
			id: op(1),
			type: "reappro",
			reason: "livraison",
			before: 10,
			after: 15,
			warehouse: W,
			staff: { name: "Awa Diop" },
		});
		expect(fake.state.variants.get(variantId(1))!.stocks[1]!.quantity).toBe(99); // other channel untouched
	});

	it("regression: a stock changed since the dialog opened is never overwritten — new values to confirm", async () => {
		fake.state.beforeRead = () => (fake.state.variants.get(variantId(1))!.stocks[0]!.quantityAllocated = 4); // a new order
		const result = await adjust({});
		expect(result).toMatchObject({ ok: false, stale: true, current: { quantity: 10, allocated: 4 } });
		expect(fake.state.writes).toHaveLength(0);
	});

	it("refuses to go below allocated stock and writes nothing", async () => {
		const result = await adjust({ type: "correction", quantity: "1", reason: "inventaire" });
		expect(result).toMatchObject({ ok: false, conflict: true });
		expect(fake.state.writes).toHaveLength(0);
	});

	it("a duplicate submission (same operation) is applied once", async () => {
		const [a, b] = await Promise.all([adjust({}), adjust({})]);
		expect(fake.state.writes).toHaveLength(2); // one marker + one stock write
		expect([a, b].filter((result) => result.ok && !("replayed" in result && result.replayed))).toHaveLength(
			1,
		);
		expect(fake.state.variants.get(variantId(1))!.stocks[0]!.quantity).toBe(15);
	});

	it("regression: a lost answer after Saleor committed is recognised by its operation id — never re-applied", async () => {
		fake.state.loseAnswerAfterCommit = true;
		const first = await adjust({});
		expect(first).toMatchObject({ ok: true, current: { quantity: 15 } });
		// The merchant retries anyway: still one change.
		const retry = await adjust({ expected: expected(15, 3) });
		expect(retry).toMatchObject({ ok: true, replayed: true });
		expect(fake.state.writes).toHaveLength(2);
		expect(fake.state.variants.get(variantId(1))!.stocks[0]!.quantity).toBe(15);
	});

	it("regression: an uncertain outcome blocks the variant — no automatic or manual re-send until checked", async () => {
		fake.state.loseAnswerBeforeCommit = true;
		const first = await adjust({});
		expect(first).toMatchObject({
			ok: false,
			uncertain: true,
			reconcile: { pending: { id: op(1), before: 10, after: 15 } },
		});
		expect(fake.state.variants.get(variantId(1))!.stocks[0]!.quantity).toBe(10);
		// Same operation, a new operation, or another Studio process: all blocked by the marker.
		expect(await adjust({})).toMatchObject({ ok: false, reconcile: expect.any(Object) });
		expect(await adjust({ operationId: op(2) })).toMatchObject({ ok: false, reconcile: expect.any(Object) });
		const writes = fake.state.writes.length;
		// The check cannot be confirmed while Saleor may still be processing.
		const early = await ops.acknowledgePending(session(fake.saleor), {
			variantId: variantId(1),
			pendingId: op(1),
		});
		expect(early).toMatchObject({ ok: false, message: expect.stringMatching(/attendez encore/) });
		vi.setSystemTime(Date.now() + rules.VERIFY_AFTER_MS + 1000);
		try {
			const confirmed = await ops.acknowledgePending(session(fake.saleor), {
				variantId: variantId(1),
				pendingId: op(1),
			});
			expect(confirmed).toMatchObject({
				ok: true,
				message: expect.stringMatching(/n'a pas été appliqué.*10/),
				current: { quantity: 10 },
			});
		} finally {
			vi.useRealTimers();
		}
		expect(fake.state.writes.length).toBe(writes + 1); // only the marker removal: no stock write
		// Then a new adjustment (new operation) is applied once.
		expect(await adjust({ operationId: op(3) })).toMatchObject({ ok: true, current: { quantity: 15 } });
	});

	it("a late commit is recognised at check time (applied, not re-applied)", async () => {
		fake.state.loseAnswerBeforeCommit = true;
		expect(await adjust({})).toMatchObject({ ok: false, uncertain: true });
		fake.commitHeld(); // Saleor finishes the lost request later
		const confirmed = await ops.acknowledgePending(session(fake.saleor), {
			variantId: variantId(1),
			pendingId: op(1),
		});
		expect(confirmed).toMatchObject({
			ok: true,
			message: expect.stringMatching(/avait bien été enregistré/),
			current: { quantity: 15 },
		});
		expect(fake.state.variants.get(variantId(1))!.stocks[0]!.quantity).toBe(15);
	});

	it("a marker that cannot be written means no stock write at all", async () => {
		fake.state.failMarker = true;
		expect(await adjust({})).toMatchObject({ ok: false });
		expect(
			fake.state.writes.filter((w) => (w.variants as { stocks?: unknown }[]).some((r) => r.stocks)),
		).toHaveLength(0);
		expect(fake.state.variants.get(variantId(1))!.stocks[0]!.quantity).toBe(10);
	});

	it("a write Saleor refuses clears its marker (nothing was applied)", async () => {
		fake.state.reject.add(variantId(1));
		expect(await adjust({})).toMatchObject({ ok: false });
		expect(fake.state.variants.get(variantId(1))!.pending).toBe("");
		expect(fake.state.variants.get(variantId(1))!.stocks[0]!.quantity).toBe(10);
	});

	it("asks for the warehouse when the shop has several, and never writes to another channel's", async () => {
		fake = fakeSaleor({ warehouses: [W, W2] });
		fake.add(1, "M", 10, 3);
		expect(await adjust({})).toMatchObject({ ok: false, field: "warehouse" });
		expect(await adjust({ warehouseId: OTHER.id })).toMatchObject({ ok: false, field: "warehouse" });
		const created = await adjust({ warehouseId: W2.id, expected: expected(0), quantity: "4" });
		expect(created).toMatchObject({ ok: true, current: { warehouseId: W2.id, quantity: 4 } });
		expect((fake.state.writes[1]!.variants as { stocks: unknown }[])[0]!.stocks).toEqual({
			create: [{ warehouse: W2.id, quantity: 4 }],
		});
	});

	it("refuses forged and unauthorized requests before reading or writing", async () => {
		expect(await adjust({}, session(fake.saleor, []))).toMatchObject({ ok: false });
		expect(await adjust({ variantId: "<script>" })).toMatchObject({ ok: false });
		expect(await adjust({ operationId: "short" })).toMatchObject({ ok: false });
		expect(await adjust({ quantity: "5.5" })).toMatchObject({ ok: false });
		expect(fake.state.writes).toHaveLength(0);
	});
});

describe("bulkRestock", () => {
	let fake: ReturnType<typeof fakeSaleor>;
	beforeEach(() => {
		fake = fakeSaleor();
		fake.add(1, "S", 0);
		fake.add(2, "M", 4, 1);
		fake.add(3, "L", 9);
	});
	const restock = (rows: { variantId: string; quantity: number }[], extra: Record<string, unknown> = {}) =>
		ops.bulkRestock(session(fake.saleor), {
			productId: PRODUCT,
			reason: "livraison",
			operationId: op(7),
			rows,
			...extra,
		});

	it("adds received quantities (zeros left alone) in one bulk write", async () => {
		const result = await restock([
			{ variantId: variantId(1), quantity: 6 },
			{ variantId: variantId(2), quantity: 2 },
			{ variantId: variantId(3), quantity: 0 },
		]);
		expect(result).toMatchObject({
			ok: true,
			message: expect.stringMatching(/\+8 unités sur 2 déclinaisons/),
		});
		expect(fake.state.writes).toHaveLength(2); // markers, then the stock rows
		expect(fake.state.writes[1]!.errorPolicy).toBe("REJECT_FAILED_ROWS");
		expect([1, 2, 3].map((n) => fake.state.variants.get(variantId(n))!.stocks[0]!.quantity)).toEqual([
			6, 6, 9,
		]);
	});

	it("regression: a partial failure names each variant, and the retry sends only the failed one — never twice", async () => {
		fake.state.reject.add(variantId(2));
		const rows = [
			{ variantId: variantId(1), quantity: 6 },
			{ variantId: variantId(2), quantity: 2 },
		];
		const partial = await restock(rows);
		expect(partial).toMatchObject({ ok: false, message: expect.stringMatching(/partiel/) });
		expect(partial.lines).toEqual([
			expect.objectContaining({ variantId: variantId(1), status: "ok", after: 6 }),
			expect.objectContaining({ variantId: variantId(2), status: "echec" }),
		]);
		expect(fake.state.variants.get(variantId(2))!.pending).toBe(""); // refused row: marker cleared
		fake.state.reject.clear();
		// Even if the merchant resends both rows, variant 1 is skipped (already applied).
		const retry = await restock(rows);
		expect(retry.ok).toBe(true);
		expect(retry.lines).toEqual([
			expect.objectContaining({ variantId: variantId(1), status: "deja" }),
			expect.objectContaining({ variantId: variantId(2), status: "ok", after: 6 }),
		]);
		expect([1, 2].map((n) => fake.state.variants.get(variantId(n))!.stocks[0]!.quantity)).toEqual([6, 6]);
	});

	it("variants with an unknown outcome are skipped as « à vérifier », never re-sent", async () => {
		fake.state.loseAnswerBeforeCommit = true;
		const first = await restock([
			{ variantId: variantId(1), quantity: 3 },
			{ variantId: variantId(3), quantity: 1 },
		]);
		expect(first).toMatchObject({ ok: false, uncertain: true });
		expect(first.lines).toEqual([
			expect.objectContaining({ variantId: variantId(1), status: "a-verifier" }),
			expect.objectContaining({ variantId: variantId(3), status: "a-verifier" }),
		]);
		const again = await restock([{ variantId: variantId(1), quantity: 3 }], { operationId: op(8) });
		expect(again.lines).toEqual([expect.objectContaining({ status: "a-verifier" })]);
		expect(fake.state.variants.get(variantId(1))!.stocks[0]!.quantity).toBe(0);
	});

	it("a lost answer is classified per variant by operation id", async () => {
		fake.state.loseAnswerAfterCommit = true;
		const result = await restock([{ variantId: variantId(1), quantity: 3 }]);
		expect(result).toMatchObject({ ok: true, lines: [expect.objectContaining({ status: "ok", after: 3 })] });
		const again = await restock([{ variantId: variantId(1), quantity: 3 }]);
		expect(again.lines).toEqual([expect.objectContaining({ status: "deja" })]);
		expect(fake.state.variants.get(variantId(1))!.stocks[0]!.quantity).toBe(3);
	});

	it("rejects invalid input before any read", async () => {
		expect(await restock([])).toMatchObject({ ok: false });
		expect(await restock([{ variantId: variantId(1), quantity: 0 }])).toMatchObject({ ok: false });
		expect(await restock([{ variantId: variantId(1), quantity: -1 }])).toMatchObject({ ok: false });
		expect(await restock([{ variantId: variantId(1), quantity: 1.5 }])).toMatchObject({ ok: false });
		expect(
			await restock([
				{ variantId: variantId(1), quantity: 1 },
				{ variantId: variantId(1), quantity: 1 },
			]),
		).toMatchObject({ ok: false });
		expect(await restock([{ variantId: variantId(1), quantity: 1 }], { reason: "endommage" })).toMatchObject({
			ok: false,
			field: "reason",
		});
		expect(
			await restock([{ variantId: variantId(1), quantity: 1 }], { reason: "autre", note: "" }),
		).toMatchObject({ ok: false, field: "note" });
		expect(fake.state.writes).toHaveLength(0);
	});
});

describe("threshold and consistency", () => {
	it("needs MANAGE_CHANNELS (inventory.settings) and a whole number, and skips no-op writes", async () => {
		const fake = fakeSaleor();
		expect(await ops.setLowStockThreshold(session(fake.saleor), "3")).toMatchObject({ ok: false });
		const owner = session(fake.saleor, ["inventory.manage", "inventory.settings"]);
		expect(await ops.setLowStockThreshold(owner, "2.5")).toMatchObject({ ok: false });
		expect(await ops.setLowStockThreshold(owner, "5")).toMatchObject({
			ok: true,
			message: expect.stringMatching(/déjà/),
		});
		expect(await ops.setLowStockThreshold(owner, "3")).toMatchObject({ ok: true });
		expect(fake.state.thresholdWrites).toEqual(["3"]);
	});

	it("the dashboard alerts and the Stocks page agree (same rows, same threshold)", async () => {
		const fake = fakeSaleor({ threshold: "3" });
		fake.add(1, "S", 0);
		fake.add(2, "M", 5, 2); // 3 available → faible with threshold 3
		fake.add(3, "L", 9);
		fake.add(4, "XL", 0, 0, { trackInventory: false });
		const s = session(fake.saleor);
		const inventory = await readInventory(s);
		const alerts = await readStockAlerts(s);
		if (inventory.status !== "ok" || alerts.status !== "ok") throw new Error("read failed");
		const summary = rules.inventorySummary(inventory.data.rows);
		expect(summary).toMatchObject({
			out: 1,
			low: 1,
			alerts: 2,
			untracked: 1,
			physical: 14,
			held: 2,
			available: 12,
		});
		expect(alerts.data).toMatchObject({ out: summary.out, low: summary.low, threshold: 3 });
	});

	it("alerts are not capped by Saleor's per-checkout limit (computed from stock lines)", () => {
		const result = stockAlerts(
			[
				{
					id: "v",
					name: "M",
					trackInventory: true,
					product: { id: "p", name: "P" },
					stocks: [{ warehouse: W, quantity: 120, quantityAllocated: 0, quantityReserved: 0 }],
				},
			],
			{ threshold: 5, channelWarehouseIds: new Set([W.id]) },
		);
		expect(result).toMatchObject({ out: 0, low: 0, tracked: 1 });
	});
});

describe("product editor initial stock", () => {
	const context = (warehouses: { id: string; name: string }[]) =>
		({ channel: { warehouses }, type: {} }) as never;
	const s = { identity: { id: "u", firstName: "Awa", lastName: "Diop", email: "a@b.c" } } as never;
	const rows = (stock: number) => [{ key: "k", values: [], price: 1000, stock, sku: null }];

	it("uses the only warehouse, asks when there are several, never picks one arbitrarily", () => {
		expect(initialStockTarget(s, context([W]), undefined, rows(3), "Abaya")).toMatchObject({ warehouse: W });
		expect(initialStockTarget(s, context([W, W2]), undefined, rows(3), "Abaya")).toMatchObject({
			ok: false,
			fieldErrors: { warehouse: expect.any(String) },
		});
		expect(initialStockTarget(s, context([W, W2]), W2.id, rows(3), "Abaya")).toMatchObject({ warehouse: W2 });
		expect(initialStockTarget(s, context([W, W2]), OTHER.id, rows(3), "Abaya")).toMatchObject({ ok: false });
		expect(initialStockTarget(s, context([W, W2]), undefined, rows(0), "Abaya")).toMatchObject({
			warehouse: null,
		});
	});
});
