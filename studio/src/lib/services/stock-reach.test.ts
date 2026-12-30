/**
 * Stock in a warehouse that no delivery zone or pickup reaches (Saleor shipping-zone stock
 * availability): channel-scoped reads return no stock line for it, the unscoped read returns the
 * recorded quantities. Every Studio surface must show the same figures — recorded units as
 * physical stock, none as available — and the same status: « Livraison à configurer » (no
 * delivery area at all) or « Stock non commercialisable » (areas exist, none serves the
 * warehouse), never « En rupture », which stays for products with nothing physically left.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { testEnv } from "@studio/test/fixtures";
import { blockCause, warehouseSellable } from "@studio/lib/inventory/reach";
import { figuresStatus, inventorySummary, stockStatus, type InventoryRow } from "@studio/lib/inventory/rules";
import { productStock, variantStock } from "@studio/lib/products/rules";

vi.mock("@studio/lib/env", () => ({ getStudioEnv: () => testEnv }));
vi.mock("react", async (original) => ({
	...(await original<typeof import("react")>()),
	cache: <T>(fn: T) => fn,
}));

const { readProduct, readProductsCounts, readProductsList } = await import("./products");
const { readInventory, readProductStock } = await import("./inventory");
const { readStockAlerts } = await import("./stock");

const CHANNEL_ID = "Q2hhbm5lbDox";
const ABAYA = btoa("Product:7");
const VOILE = btoa("Product:8");
const WH = { id: "w1", name: "MURIDEEN — Dakar" };
/** Recorded quantities: the abaya has 29 + 39 units, the voile none left. */
const RECORDED: Record<string, number> = { v1: 29, v2: 39, v3: 0 };
const recordedLine = (variantId: string) => ({
	id: `s-${variantId}`,
	warehouse: WH,
	quantity: RECORDED[variantId]!,
	quantityAllocated: 0,
	quantityReserved: 0,
});

type Reach = {
	zoneMode: boolean | undefined;
	zoneChannels: readonly string[];
	pickup: string;
	/** Delivery areas of the channel (StudioChannelDeliveryZones), or that query refused. */
	channelZones?: number | "forbidden";
};
const warehouseNode = (reach: Reach) => ({
	...WH,
	clickAndCollectOption: reach.pickup,
	shippingZones: { edges: reach.zoneChannels.map((id) => ({ node: { channels: [{ id }] } })) },
});

const variant = (productId: string, productName: string, id: string, name: string, stocks: unknown[]) => ({
	id,
	name,
	sku: `${productName.toUpperCase().replace(/ /g, "-")}-${name}`,
	trackInventory: true,
	preorder: null,
	created: "2026-12-30T10:00:00Z",
	attributes: [],
	channelListings: [
		{
			id: `l-${id}`,
			channel: { id: CHANNEL_ID, slug: "boutique" },
			price: { amount: 25000, currency: "XOF" },
		},
	],
	media: [],
	product: { id: productId, name: productName, thumbnail: null, category: null },
	stocks,
	history: null,
	pending: null,
});

/**
 * Saleor double: with `channel`, stock lines of an unreachable warehouse are left out (as Saleor
 * does in shipping-zone mode); without it, the recorded lines are returned.
 */
function fakeSession(reach: Reach) {
	const sellable = warehouseSellable(warehouseNode(reach), CHANNEL_ID, reach.zoneMode);
	const scoped = (id: string) => (sellable ? [recordedLine(id)] : []);
	const recorded = (id: string) => [recordedLine(id)];
	const variantsOf = (productId: string, lines: (id: string) => unknown[]) =>
		productId === ABAYA
			? [
					variant(ABAYA, "abaya bisap", "v1", "XL", lines("v1")),
					variant(ABAYA, "abaya bisap", "v2", "XXL", lines("v2")),
				]
			: [variant(VOILE, "voile", "v3", "M", lines("v3"))];
	const product = (productId: string, lines: (id: string) => unknown[]) => ({
		id: productId,
		name: productId === ABAYA ? "abaya bisap" : "voile",
		slug: productId === ABAYA ? "abaya-bisap" : "voile",
		description: null,
		created: "2026-12-30T10:00:00Z",
		updatedAt: "2026-12-30T10:00:00Z",
		productType: { id: "pt", name: "Abaya" },
		category: null,
		collections: [],
		attributes: [],
		thumbnail: null,
		channelListings: [
			{
				channel: { id: CHANNEL_ID, slug: "boutique" },
				isPublished: true,
				publishedAt: null,
				visibleInListings: true,
				isAvailableForPurchase: true,
			},
		],
		media: [],
		variants: variantsOf(productId, lines),
	});
	const saleor = vi.fn(
		async (document: { toString(): string }, options?: { variables?: Record<string, unknown> }) => {
			const query = document.toString();
			const vars = options?.variables ?? {};
			if (query.includes("query DashboardChannel"))
				return {
					ok: true,
					data: {
						shop:
							reach.zoneMode === undefined
								? null
								: { useLegacyShippingZoneStockAvailability: reach.zoneMode },
						channel: {
							id: CHANNEL_ID,
							slug: "boutique",
							currencyCode: "XOF",
							warehouses: [warehouseNode(reach)],
							settlement: {},
							lowStock: "5",
						},
					},
				};
			if (query.includes("query StudioChannelDeliveryZones"))
				return reach.channelZones === "forbidden"
					? { ok: false, error: { kind: "forbidden", message: "MANAGE_SHIPPING" } }
					: { ok: true, data: { shippingZones: { totalCount: reach.channelZones ?? 0 } } };
			if (query.includes("query StudioWarehouseStockLines"))
				return {
					ok: true,
					data: {
						productVariants: {
							edges: (vars.ids as string[]).map((id) => ({ node: { id, stocks: recorded(id) } })),
						},
					},
				};
			if (query.includes("query ProductDetail"))
				return { ok: true, data: { product: product(vars.id as string, scoped) } };
			if (query.includes("query ProductsList")) {
				// Saleor's OUT_OF_STOCK filter: nothing available in the channel (zone-aware).
				const all = [product(ABAYA, scoped), product(VOILE, scoped)];
				const outOfStock =
					(vars.filter as { stockAvailability?: string })?.stockAvailability === "OUT_OF_STOCK";
				const nodes = outOfStock
					? all.filter((p) =>
							p.variants.every((v) => (v.stocks as { quantity: number }[]).every((s) => s.quantity <= 0)),
						)
					: all;
				return {
					ok: true,
					data: {
						products: {
							totalCount: nodes.length,
							pageInfo: { hasNextPage: false, hasPreviousPage: false, startCursor: null, endCursor: null },
							edges: nodes.map((node) => ({ node })),
						},
					},
				};
			}
			if (query.includes("query ProductsCounts")) {
				const outOfStock = sellable ? 1 : 2; // Saleor counts the blocked abaya as out of stock
				return {
					ok: true,
					data: {
						all: { totalCount: 2 },
						published: { totalCount: 2 },
						drafts: { totalCount: 0 },
						outOfStock: { totalCount: outOfStock },
					},
				};
			}
			if (query.includes("query InventoryVariants"))
				return {
					ok: true,
					data: {
						productVariants: {
							pageInfo: { hasNextPage: false, endCursor: null },
							edges: [...variantsOf(ABAYA, scoped), ...variantsOf(VOILE, scoped)].map((node) => ({ node })),
						},
					},
				};
			// No channel argument: Saleor returns the recorded lines.
			if (query.includes("query InventoryProductVariants"))
				return { ok: true, data: { product: product(vars.id as string, recorded) } };
			throw new Error(`unexpected query: ${query.slice(0, 80)}`);
		},
	);
	const session = {
		identity: { id: "VXNlcjox" },
		can: () => ({ allowed: true }),
		saleor,
	} as never as Parameters<typeof readProduct>[0];
	return { session, saleor };
}

/** The data of a successful service result, read as the shape the assertion needs. */
const ok = <T>(result: { status: string }): T => {
	expect(result.status).toBe("ok");
	return (result as unknown as { data: T }).data;
};
/** Nothing configured yet: no delivery area in the channel, pickup off (production today). */
const NOTHING_CONFIGURED: Reach = { zoneMode: true, zoneChannels: [], pickup: "DISABLED", channelZones: 0 };
/** Delivery areas exist in the channel, but none includes this warehouse; pickup off. */
const NOT_SERVED: Reach = { zoneMode: true, zoneChannels: [], pickup: "DISABLED", channelZones: 2 };
const BLOCKED = (cause: "livraison" | "non-commercialisable", units: number) => ({
	physical: units,
	allocated: 0,
	reserved: 0,
	available: 0,
	blocked: units,
	blockedCause: cause,
});

describe("warehouseSellable and blockCause", () => {
	const wh = (zones: string[], pickup = "DISABLED") => ({
		id: "w",
		clickAndCollectOption: pickup,
		shippingZones: { edges: zones.map((id) => ({ node: { channels: [{ id }] } })) },
	});
	it("in shipping-zone mode, sells only from a warehouse reached by a zone of this channel or by pickup", () => {
		expect(warehouseSellable(wh([]), "c1", true)).toBe(false);
		expect(warehouseSellable(wh(["other"]), "c1", true)).toBe(false);
		expect(warehouseSellable(wh(["c1"]), "c1", true)).toBe(true);
		expect(warehouseSellable(wh([], "LOCAL"), "c1", true)).toBe(true);
		expect(warehouseSellable(wh([], "ALL"), "c1", true)).toBe(true);
	});
	it("with the mode off (or unknown), every channel warehouse sells", () => {
		expect(warehouseSellable(wh([]), "c1", false)).toBe(true);
		expect(warehouseSellable(wh([]), "c1", undefined)).toBe(true);
	});
	it("names the cause: nothing configured, not served, or generic when unknown", () => {
		expect(blockCause(false)).toBe("livraison");
		expect(blockCause(true)).toBe("non-commercialisable");
		expect(blockCause(null)).toBe("non-commercialisable");
	});
});

describe("stock figures and status", () => {
	const lines = [
		{ warehouse: { id: "a" }, quantity: 29, quantityAllocated: 2, quantityReserved: 1 },
		{ warehouse: { id: "b" }, quantity: 10, quantityAllocated: 0, quantityReserved: 0 },
	];
	it("counts units of an unsellable warehouse as physical and blocked, never as available", () => {
		expect(variantStock(lines, new Set(["a", "b"]), new Set(["b"]), new Map([["a", "livraison"]]))).toEqual({
			physical: 39,
			allocated: 2,
			reserved: 1,
			available: 10,
			blocked: 26,
			blockedCause: "livraison",
		});
		expect(variantStock(lines, new Set(["a", "b"]))).toMatchObject({
			available: 36,
			blocked: 0,
			blockedCause: null,
		});
	});

	it("distinguishes the three states", () => {
		// Nothing physically left: En rupture.
		expect(stockStatus(0, 5, true)).toBe("rupture");
		expect(stockStatus(0, 5, true, { units: 0, cause: "livraison" })).toBe("rupture");
		// Units there, none sellable: the cause.
		expect(stockStatus(0, 5, true, { units: 29, cause: "livraison" })).toBe("livraison");
		expect(stockStatus(0, 5, true, { units: 29, cause: "non-commercialisable" })).toBe(
			"non-commercialisable",
		);
		expect(stockStatus(0, 5, true, { units: 29, cause: null })).toBe("non-commercialisable");
		// Sellable units: the existing indicators, whatever is blocked elsewhere.
		expect(stockStatus(3, 5, true, { units: 29, cause: "livraison" })).toBe("faible");
		expect(stockStatus(30, 5, true, { units: 29, cause: "livraison" })).toBe("en-stock");
		expect(stockStatus(0, 5, false, { units: 29, cause: "livraison" })).toBe("non-suivi");
	});

	it("a product blocked by delivery is not out of stock; an empty one is", () => {
		const scope = [new Set(["a"]), new Set<string>(), new Map([["a", "livraison" as const]])] as const;
		const blocked = productStock([{ trackInventory: true, stocks: [lines[0]!] }], ...scope);
		expect(blocked).toMatchObject({ physical: 29, available: 0, blocked: 26, outOfStock: false });
		const empty = productStock(
			[{ trackInventory: true, stocks: [{ warehouse: { id: "a" }, quantity: 0, quantityAllocated: 0 }] }],
			...scope,
		);
		expect(empty).toMatchObject({ physical: 0, blocked: 0, outOfStock: true });
		// Every unit held by orders: nothing free, so nothing is blocked either: En rupture.
		const held = variantStock(
			[{ warehouse: { id: "a" }, quantity: 4, quantityAllocated: 4 }],
			new Set(["a"]),
			new Set(),
			new Map([["a", "livraison"]]),
		);
		expect(figuresStatus(held, 5)).toBe("rupture");
	});

	it("the Stocks summary counts blocked variants apart from out-of-stock ones", () => {
		const row = (status: InventoryRow["status"], blocked: number) =>
			({
				tracked: true,
				status,
				figures: { physical: blocked, allocated: 0, reserved: 0, available: 0, blocked },
			}) as never;
		expect(inventorySummary([row("livraison", 29), row("livraison", 39), row("rupture", 0)])).toMatchObject({
			out: 1,
			blocked: 2,
			blockedUnits: 68,
			alerts: 1,
		});
	});
});

describe("stock in a warehouse no delivery or pickup reaches", () => {
	beforeEach(() => vi.clearAllMocks());

	it.each([
		["nothing configured", NOTHING_CONFIGURED, "livraison"],
		["delivery areas that do not serve the warehouse", NOT_SERVED, "non-commercialisable"],
		[
			"delivery areas unreadable",
			{ ...NOTHING_CONFIGURED, channelZones: "forbidden" as const },
			"non-commercialisable",
		],
	] as const)(
		"product editor, %s: recorded units, none available, status « %s »",
		async (_label, reach, cause) => {
			const { session } = fakeSession(reach);
			const product = ok<{
				variants: { sku: string; stock: unknown; stockStatus: string }[];
				unsellableWarehouses: unknown[];
			}>(await readProduct(session, 7));
			expect(product.variants.map((v) => [v.sku, v.stock, v.stockStatus])).toEqual([
				["ABAYA-BISAP-XL", BLOCKED(cause, 29), cause],
				["ABAYA-BISAP-XXL", BLOCKED(cause, 39), cause],
			]);
			expect(product.unsellableWarehouses).toEqual([{ name: "MURIDEEN — Dakar", cause }]);
		},
	);

	it("every surface agrees: editor, product list, Catalogue → Stocks, replenishment, dashboard", async () => {
		const { session } = fakeSession(NOTHING_CONFIGURED);
		const editor = ok<{ variants: { stock: { physical: number; available: number } }[] }>(
			await readProduct(session, 7),
		);
		const list = ok<{
			rows: { name: string; stock: { physical: number; available: number; outOfStock: boolean } }[];
		}>(await readProductsList(session, {}));
		const inventory = ok<{
			rows: { sku: string | null; status: string; figures: { physical: number; available: number } }[];
		}>(await readInventory(session));
		const restock = ok<{
			variants: { row: { status: string; figures: { physical: number; available: number } } }[];
		}>(await readProductStock(session, ABAYA));
		const alerts = ok<{
			out: number;
			blocked: number;
			alerts: { sku: string | null }[];
			unsellableWarehouses: unknown[];
		}>(await readStockAlerts(session));
		const sum = (values: { physical: number; available: number }[]) =>
			values.reduce((t, v) => ({ physical: t.physical + v.physical, available: t.available + v.available }), {
				physical: 0,
				available: 0,
			});
		const abaya = { physical: 68, available: 0 };
		expect(sum(editor.variants.map((v) => v.stock))).toEqual(abaya);
		expect(sum(list.rows.filter((r) => r.name === "abaya bisap").map((r) => r.stock))).toEqual(abaya);
		expect(list.rows.map((r) => [r.name, r.stock.outOfStock])).toEqual([
			["abaya bisap", false],
			["voile", true],
		]);
		expect(inventory.rows.map((r) => [r.sku, r.status])).toEqual([
			["ABAYA-BISAP-XL", "livraison"],
			["ABAYA-BISAP-XXL", "livraison"],
			["VOILE-M", "rupture"],
		]);
		expect(sum(inventory.rows.filter((r) => r.sku?.startsWith("ABAYA")).map((r) => r.figures))).toEqual(
			abaya,
		);
		expect(sum(restock.variants.map((v) => v.row.figures))).toEqual(abaya);
		expect(restock.variants.map((v) => v.row.status)).toEqual(["livraison", "livraison"]);
		// Dashboard: the voile is the only out-of-stock alert; the abaya variants are counted apart.
		expect(alerts.out).toBe(1);
		expect(alerts.blocked).toBe(2);
		expect(alerts.alerts.map((a) => a.sku)).toEqual(["VOILE-M"]);
		expect(alerts.unsellableWarehouses).toEqual([{ name: "MURIDEEN — Dakar", cause: "livraison" }]);
	});

	it("« En rupture » list and counter leave out delivery-blocked products (not Saleor's filter)", async () => {
		const { session } = fakeSession(NOTHING_CONFIGURED);
		const counts = ok<{ rupture: number; all: number }>(await readProductsCounts(session));
		expect(counts).toMatchObject({ all: 2, rupture: 1 });
		const page = ok<{ rows: { name: string }[]; totalCount: number; pageInfo: { hasNextPage: boolean } }>(
			await readProductsList(session, { vue: "rupture" }),
		);
		expect(page.rows.map((r) => r.name)).toEqual(["voile"]);
		expect(page.totalCount).toBe(1);
		expect(page.pageInfo.hasNextPage).toBe(false);
	});

	it("« En rupture » pages through Studio's own list with offset cursors", async () => {
		const { session } = fakeSession(NOTHING_CONFIGURED);
		RECORDED.v1 = 0;
		RECORDED.v2 = 0; // both products empty now: two out-of-stock products, one per page
		try {
			type Page = {
				rows: { name: string }[];
				pageInfo: { hasNextPage: boolean; hasPreviousPage: boolean; startCursor: string; endCursor: string };
			};
			const first = ok<Page>(await readProductsList(session, { vue: "rupture", par: 1 }));
			expect(first.rows.map((r) => r.name)).toEqual(["abaya bisap"]);
			expect(first.pageInfo).toMatchObject({ hasNextPage: true, hasPreviousPage: false });
			const second = ok<Page>(
				await readProductsList(session, { vue: "rupture", par: 1, apres: first.pageInfo.endCursor, page: 2 }),
			);
			expect(second.rows.map((r) => r.name)).toEqual(["voile"]);
			expect(second.pageInfo).toMatchObject({ hasNextPage: false, hasPreviousPage: true });
			const back = ok<Page>(
				await readProductsList(session, { vue: "rupture", par: 1, avant: second.pageInfo.startCursor }),
			);
			expect(back.rows.map((r) => r.name)).toEqual(["abaya bisap"]);
		} finally {
			RECORDED.v1 = 29;
			RECORDED.v2 = 39;
		}
	});

	it.each([
		["a delivery zone of this channel", { zoneMode: true, zoneChannels: [CHANNEL_ID], pickup: "DISABLED" }],
		["pickup at the warehouse", { zoneMode: true, zoneChannels: [], pickup: "LOCAL" }],
		["the shipping-zone mode off", { zoneMode: false, zoneChannels: [], pickup: "DISABLED" }],
	] as const)(
		"with %s: sellable everywhere, Saleor's filters, and no extra Saleor read",
		async (_label, reach) => {
			const { session, saleor } = fakeSession(reach);
			const editor = ok<{
				variants: { stock: { available: number; blocked: number }; stockStatus: string }[];
				unsellableWarehouses: unknown[];
			}>(await readProduct(session, 7));
			const inventory = ok<{ rows: { status: string; figures: { available: number } }[] }>(
				await readInventory(session),
			);
			expect(editor.variants.map((v) => [v.stock.available, v.stock.blocked, v.stockStatus])).toEqual([
				[29, 0, "en-stock"],
				[39, 0, "en-stock"],
			]);
			expect(editor.unsellableWarehouses).toEqual([]);
			expect(inventory.rows.map((r) => r.status)).toEqual(["en-stock", "en-stock", "rupture"]);
			expect(ok<{ rupture: number }>(await readProductsCounts(session)).rupture).toBe(1);
			const queries = saleor.mock.calls.map(([document]) => String(document));
			expect(queries.some((q) => q.includes("query StudioWarehouseStockLines"))).toBe(false);
			expect(queries.some((q) => q.includes("query StudioChannelDeliveryZones"))).toBe(false);
		},
	);

	it("keeps Saleor's channel lines when the recorded lines cannot be read (never invents stock)", async () => {
		const { session, saleor } = fakeSession(NOTHING_CONFIGURED);
		const original = saleor.getMockImplementation()!;
		saleor.mockImplementation(async (document, options) =>
			String(document).includes("query StudioWarehouseStockLines")
				? ({ ok: false, error: { kind: "network", message: "down" } } as never)
				: original(document, options),
		);
		const editor = ok<{
			variants: { stock: { physical: number; available: number }; stockStatus: string }[];
		}>(await readProduct(session, 7));
		expect(editor.variants.map((v) => [v.stock.physical, v.stock.available, v.stockStatus])).toEqual([
			[0, 0, "rupture"],
			[0, 0, "rupture"],
		]);
	});
});
