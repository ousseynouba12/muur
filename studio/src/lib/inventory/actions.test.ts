import { beforeEach, describe, expect, it, vi } from "vitest";

/** Forged and unauthorized calls to the stock server actions never reach an operation. */
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
const authorize = vi.fn();
vi.mock("@studio/lib/auth/session", () => ({ authorize: (...args: unknown[]) => authorize(...args) }));
const ops = { adjustStock: vi.fn(), bulkRestock: vi.fn(), setLowStockThreshold: vi.fn() };
vi.mock("@studio/lib/inventory/operations", () => ops);

const actions = await import("@studio/app/(studio)/catalogue/stocks/actions");

beforeEach(() => {
	vi.clearAllMocks();
	for (const op of Object.values(ops)) op.mockResolvedValue({ ok: true, message: "fait" });
});

describe("stock server actions", () => {
	it("authorize first, with the right capability, before any operation", async () => {
		authorize.mockResolvedValue({ ok: false, reason: "missing_permission" });
		expect(await actions.adjustStockAction({ variantId: "x" })).toMatchObject({ ok: false });
		expect(await actions.bulkRestockAction({ productId: "x" })).toMatchObject({ ok: false });
		expect(await actions.setLowStockThresholdAction("3")).toMatchObject({ ok: false });
		expect(authorize.mock.calls.map((call) => call[0])).toEqual([
			"inventory.manage",
			"inventory.manage",
			"inventory.settings",
		]);
		for (const op of Object.values(ops)) expect(op).not.toHaveBeenCalled();
	});

	it("an unexpected error is reported as uncertain (never an invitation to repeat blindly)", async () => {
		authorize.mockResolvedValue({ ok: true, session: {} });
		ops.adjustStock.mockRejectedValue(new Error("socket hang up at saleor.internal token=abc"));
		const result = await actions.adjustStockAction({});
		expect(result).toMatchObject({ ok: false, uncertain: true });
		expect(result.message).not.toMatch(/saleor\.internal|token/);
	});
});
