import { beforeEach, describe, expect, it, vi } from "vitest";

/** Forged and unauthorized calls to the customer server actions never reach an operation. */
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
const authorize = vi.fn();
vi.mock("@studio/lib/auth/session", () => ({ authorize: (...args: unknown[]) => authorize(...args) }));
const ops = {
	createCustomer: vi.fn(),
	updateCustomer: vi.fn(),
	setCustomerActive: vi.fn(),
	saveAddress: vi.fn(),
	setDefaultAddress: vi.fn(),
	deleteAddress: vi.fn(),
	addCustomerNote: vi.fn(),
	removeCustomerNote: vi.fn(),
};
vi.mock("@studio/lib/customers/operations", () => ops);
const actions = await import("@studio/app/(studio)/clients/actions");

beforeEach(() => {
	vi.clearAllMocks();
	for (const op of Object.values(ops)) op.mockResolvedValue({ ok: true, message: "fait" });
});

describe("customer server actions", () => {
	it("each action checks its own capability before any operation", async () => {
		authorize.mockResolvedValue({ ok: false, reason: "missing_permission" });
		await actions.createCustomerAction({});
		await actions.updateCustomerAction("1", {});
		await actions.setCustomerActiveAction("1", false);
		await actions.saveAddressAction("1", null, {}, {});
		await actions.deleteAddressAction("1", "x");
		await actions.addCustomerNoteAction("1", "x", null);
		expect(authorize.mock.calls.map((call) => call[0])).toEqual([
			"customers.edit",
			"customers.edit",
			"customers.deactivate",
			"customers.edit",
			"customers.edit",
			"customers.notes",
		]);
		for (const op of Object.values(ops)) expect(op).not.toHaveBeenCalled();
	});

	it("refuses forged numbers, and only a strict `true` reactivates", async () => {
		authorize.mockResolvedValue({ ok: true, session: {} });
		for (const forged of ["0", "-3", "1e2", "VXNlcjox", "../2", ""])
			expect(await actions.updateCustomerAction(forged, {})).toMatchObject({ ok: false });
		expect(ops.updateCustomer).not.toHaveBeenCalled();
		await actions.setCustomerActiveAction("4", "true");
		expect(ops.setCustomerActive).toHaveBeenCalledWith({}, 4, false);
	});

	it("never leaks an internal error", async () => {
		authorize.mockResolvedValue({ ok: true, session: {} });
		ops.updateCustomer.mockRejectedValue(new Error("client@example.com token=abc"));
		const result = await actions.updateCustomerAction("1", {});
		expect(result.message).not.toMatch(/example\.com|token/);
	});
});
