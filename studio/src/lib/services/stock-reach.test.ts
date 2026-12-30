/**
 * Stock in a warehouse that no delivery zone or pickup reaches (Saleor shipping-zone stock
 * availability): channel-scoped reads return no stock line for it, the unscoped read returns the
 * recorded quantities. Every Studio surface must show the same figures: recorded units as
 * physical stock, none as available, and the warehouse named as not sellable.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { testEnv } from "@studio/test/fixtures";
import { warehouseSellable } from "@studio/lib/inventory/reach";
import { variantStock } from "@studio/lib/products/rules";

vi.mock("@studio/lib/env", () => ({ getStudioEnv: () => testEnv }));
vi.mock("react", async (original) => ({
	...(await original<typeof import("react")>()),
	cache: <T>(fn: T) => fn,
}));

const { readProduct, readProductsList } = await import("./products");
const { readInventory, readProductStock } = await import("./inventory");
const { readStockAlerts } = await import("./stock");

const CHANNEL_ID = "Q2hhbm5lbDox";
const PRODUCT_ID = btoa("Product:7");
const WH = { id: "w1", name: "MURIDEEN — Dakar" };
const RECORDED: Record<string, number> = { v1: 29, v2: 39 };
const recordedLine = (variantId: string) => ({
	id: `s-${variantId}`,
	warehouse: WH,
	quantity: RECORDED[variantId]!,
	quantityAllocated: 0,
	quantityReserved: 0,
});

type Reach = { zoneMode: boolean | undefined; zoneChannels: readonly string[]; pickup: string };
function channelResponse(reach: Reach) {
	return {
		shop: reach.zoneMode === undefined ? null : { useLegacyShippingZoneStockAvailability: reach.zoneMode },
		channel: {
			id: CHANNEL_ID,
			slug: "boutique",
			currencyCode: "XOF",
			warehouses: [
				{
					...WH,
					clickAndCollectOption: reach.pickup,
					shippingZones: {
						edges: reach.zoneChannels.map((id) => ({ node: { channels: [{ id }] } })),
					},
				},
			],
			settlement: {},
			lowStock: "5",
		},
	};
}

const variant = (id: string, name: string, stocks: unknown[]) => ({
	id,
	name,
	sku: `ABAYA-BISAP-${name}`,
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
	product: { id: PRODUCT_ID, name: "abaya bisap", thumbnail: null, category: null },
	stocks,
	history: null,
	pending: null,
});

/**
 * Saleor double: with `channel`, stock lines of an unreachable warehouse are left out (as Saleor
 * does in shipping-zone mode); without it, the recorded lines are returned.
 */
function fakeSession(reach: Reach) {
	const sellable = warehouseSellable(
		{
			id: WH.id,
			clickAndCollectOption: reach.pickup,
			shippingZones: { edges: reach.zoneChannels.map((id) => ({ node: { channels: [{ id }] } })) },
		},
		CHANNEL_ID,
		reach.zoneMode,
	);
	const scoped = (id: string) => (sellable ? [recordedLine(id)] : []);
	const variants = (lines: (id: string) => unknown[]) => [
		variant("v1", "XL", lines("v1")),
		variant("v2", "XXL", lines("v2")),
	];
	const saleor = vi.fn(
		async (document: { toString(): string }, options?: { variables?: Record<string, unknown> }) => {
			const query = document.toString();
			const vars = options?.variables ?? {};
			if (query.includes("query DashboardChannel")) return { ok: true, data: channelResponse(reach) };
			if (query.includes("query StudioWarehouseStockLines")) {
				const ids = vars.ids as string[];
				return {
					ok: true,
					data: {
						productVariants: { edges: ids.map((id) => ({ node: { id, stocks: [recordedLine(id)] } })) },
					},
				};
			}
			const product = (lines: (id: string) => unknown[]) => ({
				id: PRODUCT_ID,
				name: "abaya bisap",
				slug: "abaya-bisap",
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
				variants: variants(lines),
			});
			if (query.includes("query ProductDetail")) return { ok: true, data: { product: product(scoped) } };
			if (query.includes("query ProductsList"))
				return {
					ok: true,
					data: {
						products: {
							totalCount: 1,
							pageInfo: { hasNextPage: false, hasPreviousPage: false, startCursor: null, endCursor: null },
							edges: [{ node: product(scoped) }],
						},
					},
				};
			if (query.includes("query InventoryVariants"))
				return {
					ok: true,
					data: {
						productVariants: {
							pageInfo: { hasNextPage: false, endCursor: null },
							edges: variants(scoped).map((node) => ({ node })),
						},
					},
				};
			// No channel argument: Saleor returns the recorded lines.
			if (query.includes("query InventoryProductVariants"))
				return { ok: true, data: { product: product((id) => [recordedLine(id)]) } };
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
const UNREACHABLE: Reach = { zoneMode: true, zoneChannels: [], pickup: "DISABLED" };

describe("warehouseSellable", () => {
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
});

describe("variantStock with sellable warehouses", () => {
	it("counts units of an unsellable warehouse as physical, never as available", () => {
		const lines = [
			{ warehouse: { id: "a" }, quantity: 29, quantityAllocated: 2, quantityReserved: 1 },
			{ warehouse: { id: "b" }, quantity: 10, quantityAllocated: 0, quantityReserved: 0 },
		];
		expect(variantStock(lines, new Set(["a", "b"]), new Set(["b"]))).toEqual({
			physical: 39,
			allocated: 2,
			reserved: 1,
			available: 10,
		});
		expect(variantStock(lines, new Set(["a", "b"])).available).toBe(36);
	});
});

describe("stock in a warehouse no delivery or pickup reaches", () => {
	beforeEach(() => vi.clearAllMocks());

	it("product editor: recorded units as physical, none available, warehouse named", async () => {
		const { session } = fakeSession(UNREACHABLE);
		const product = ok<{
			variants: { sku: string; stock: unknown; stockStatus: string }[];
			unsellableWarehouses: string[];
		}>(await readProduct(session, 7));
		expect(product.variants.map((v) => [v.sku, v.stock, v.stockStatus])).toEqual([
			["ABAYA-BISAP-XL", { physical: 29, allocated: 0, reserved: 0, available: 0 }, "rupture"],
			["ABAYA-BISAP-XXL", { physical: 39, allocated: 0, reserved: 0, available: 0 }, "rupture"],
		]);
		expect(product.unsellableWarehouses).toEqual(["MURIDEEN — Dakar"]);
	});

	it("every surface agrees: editor, product list, Catalogue → Stocks, replenishment, dashboard", async () => {
		const { session } = fakeSession(UNREACHABLE);
		const editor = ok<{ variants: { stock: { physical: number; available: number } }[] }>(
			await readProduct(session, 7),
		);
		const list = ok<{ rows: { stock: { physical: number; available: number; outOfStock: boolean } }[] }>(
			await readProductsList(session, {}),
		);
		const inventory = ok<{
			rows: { sku: string | null; figures: { physical: number; available: number } }[];
		}>(await readInventory(session));
		const restock = ok<{ variants: { row: { figures: { physical: number; available: number } } }[] }>(
			await readProductStock(session, PRODUCT_ID),
		);
		const alerts = ok<{ out: number; alerts: { available: number }[]; unsellableWarehouses: string[] }>(
			await readStockAlerts(session),
		);
		const sum = (values: { physical: number; available: number }[]) =>
			values.reduce((t, v) => ({ physical: t.physical + v.physical, available: t.available + v.available }), {
				physical: 0,
				available: 0,
			});
		const expected = { physical: 68, available: 0 };
		expect(sum(editor.variants.map((v) => v.stock))).toEqual(expected);
		expect(sum(list.rows.map((r) => r.stock))).toEqual(expected);
		expect(list.rows[0]!.stock.outOfStock).toBe(true);
		expect(sum(inventory.rows.map((r) => r.figures))).toEqual(expected);
		expect(sum(restock.variants.map((v) => v.row.figures))).toEqual(expected);
		expect(alerts.out).toBe(2);
		expect(alerts.unsellableWarehouses).toEqual(["MURIDEEN — Dakar"]);
	});

	it.each([
		["a delivery zone of this channel", { zoneMode: true, zoneChannels: [CHANNEL_ID], pickup: "DISABLED" }],
		["pickup at the warehouse", { zoneMode: true, zoneChannels: [], pickup: "LOCAL" }],
		["the shipping-zone mode off", { zoneMode: false, zoneChannels: [], pickup: "DISABLED" }],
	] as const)("with %s: sellable everywhere, and no extra Saleor read", async (_label, reach) => {
		const { session, saleor } = fakeSession(reach);
		const editor = ok<{
			variants: { stock: { physical: number; available: number } }[];
			unsellableWarehouses: string[];
		}>(await readProduct(session, 7));
		const inventory = ok<{ rows: { figures: { physical: number; available: number } }[] }>(
			await readInventory(session),
		);
		expect(editor.variants.map((v) => v.stock.available)).toEqual([29, 39]);
		expect(editor.unsellableWarehouses).toEqual([]);
		expect(inventory.rows.map((r) => r.figures.available)).toEqual([29, 39]);
		expect(
			saleor.mock.calls.some(([document]) => String(document).includes("query StudioWarehouseStockLines")),
		).toBe(false);
	});

	it("keeps Saleor's channel lines when the recorded lines cannot be read (never invents stock)", async () => {
		const { session, saleor } = fakeSession(UNREACHABLE);
		const original = saleor.getMockImplementation()!;
		saleor.mockImplementation(async (document, options) =>
			String(document).includes("query StudioWarehouseStockLines")
				? ({ ok: false, error: { kind: "network", message: "down" } } as never)
				: original(document, options),
		);
		const editor = ok<{ variants: { stock: { physical: number; available: number } }[] }>(
			await readProduct(session, 7),
		);
		expect(editor.variants.map((v) => v.stock)).toEqual([
			{ physical: 0, allocated: 0, reserved: 0, available: 0 },
			{ physical: 0, allocated: 0, reserved: 0, available: 0 },
		]);
	});
});
