import { describe, expect, it } from "vitest";
import { staffUser, testEnv } from "@studio/test/fixtures";
import { checkCapability, grantedCapabilities, resolveRoles, RECENT_AUTH_SECONDS } from "./permissions";
import { evaluateStaffAccess, toStaffIdentity } from "./staff";

describe("evaluateStaffAccess", () => {
	it("admits active staff with access to the store channel only", () => {
		expect(evaluateStaffAccess(staffUser(), "boutique").ok).toBe(true);
		expect(evaluateStaffAccess(staffUser({ isStaff: false }), "boutique")).toEqual({
			ok: false,
			reason: "not_staff",
		});
		expect(evaluateStaffAccess(staffUser({ isActive: false }), "boutique")).toEqual({
			ok: false,
			reason: "inactive",
		});
		expect(evaluateStaffAccess(null, "boutique")).toEqual({ ok: false, reason: "not_staff" });
		expect(
			evaluateStaffAccess(
				staffUser({ restrictedAccessToChannels: true, accessibleChannels: [{ slug: "autre" }] }),
				"boutique",
			),
		).toEqual({ ok: false, reason: "no_channel_access" });
		expect(
			evaluateStaffAccess(
				staffUser({ restrictedAccessToChannels: true, accessibleChannels: [{ slug: "boutique" }] }),
				"boutique",
			).ok,
		).toBe(true);
	});
});

describe("roles", () => {
	it("owner comes only from deployment config; payments from owner or configured groups", () => {
		const preparer = toStaffIdentity(staffUser());
		expect([...resolveRoles(preparer, testEnv)]).toEqual([]);
		const owner = toStaffIdentity(staffUser({ id: "VXNlcjox" }));
		expect([...resolveRoles(owner, testEnv)].sort()).toEqual(["owner", "payments"]);
		const cashier = toStaffIdentity(
			staffUser({ permissionGroups: [{ id: "R3JvdXA6Mg==", name: "Règlements" }] }),
		);
		expect([...resolveRoles(cashier, testEnv)]).toEqual(["payments"]);
		// A group merely *named* like the owner group grants nothing.
		const impostor = toStaffIdentity(
			staffUser({ permissionGroups: [{ id: "R3JvdXA6OQ==", name: "Propriétaire" }] }),
		);
		expect([...resolveRoles(impostor, testEnv)]).toEqual([]);
	});
});

describe("checkCapability", () => {
	const orders = new Set(["MANAGE_ORDERS"] as const);

	it("separates preparation from payment confirmation and cancellation", () => {
		const preparer = { permissions: orders, roles: new Set<never>(), secondsSinceAuth: 10 };
		expect(checkCapability(preparer, "orders.fulfill")).toEqual({ allowed: true });
		expect(checkCapability(preparer, "orders.confirm")).toEqual({ allowed: true });
		expect(checkCapability(preparer, "orders.confirmPayment")).toEqual({
			allowed: false,
			reason: "missing_permission",
		});
		expect(checkCapability(preparer, "orders.refund")).toEqual({
			allowed: false,
			reason: "missing_permission",
		});
		expect(checkCapability(preparer, "orders.cancel")).toEqual({ allowed: false, reason: "missing_role" });
		expect(checkCapability(preparer, "catalogue.manage")).toEqual({
			allowed: false,
			reason: "missing_permission",
		});
	});

	it("delivery fees on request: payments role with MANAGE_ORDERS and MANAGE_SHIPPING only", () => {
		const both = new Set(["MANAGE_ORDERS", "MANAGE_SHIPPING"] as const);
		const cashier = { permissions: both, roles: new Set(["payments"] as const), secondsSinceAuth: null };
		expect(checkCapability(cashier, "orders.deliveryQuote")).toEqual({ allowed: true });
		// Preparation staff (no payments role) never change a delivery fee, even with both permissions.
		expect(checkCapability({ ...cashier, roles: new Set<never>() }, "orders.deliveryQuote")).toEqual({
			allowed: false,
			reason: "missing_role",
		});
		// The payments role without Saleor's MANAGE_SHIPPING cannot list the pricing twin.
		expect(checkCapability({ ...cashier, permissions: orders }, "orders.deliveryQuote")).toEqual({
			allowed: false,
			reason: "missing_permission",
		});
	});

	it("recording money needs Saleor's HANDLE_PAYMENTS and the payments role", () => {
		const payments = new Set(["MANAGE_ORDERS", "HANDLE_PAYMENTS"] as const);
		const cashier = { permissions: payments, roles: new Set(["payments"] as const), secondsSinceAuth: null };
		for (const capability of ["orders.confirmPayment", "orders.refund", "finance.view"] as const) {
			expect(checkCapability(cashier, capability)).toEqual({ allowed: true });
		}
		// A payments-group member without Saleor's HANDLE_PAYMENTS cannot record money.
		expect(checkCapability({ ...cashier, permissions: orders }, "orders.confirmPayment")).toEqual({
			allowed: false,
			reason: "missing_permission",
		});
		// HANDLE_PAYMENTS alone (no Studio payments role) is not enough either.
		expect(checkCapability({ ...cashier, roles: new Set<never>() }, "orders.refund")).toEqual({
			allowed: false,
			reason: "missing_role",
		});
	});

	it("settlement requires the owner role and a recent sign-in", () => {
		const owner = {
			permissions: new Set(["MANAGE_CHANNELS"] as const),
			roles: new Set(["owner", "payments"] as const),
			secondsSinceAuth: 30,
		};
		expect(checkCapability(owner, "settlement.manage")).toEqual({ allowed: true });
		// Saleor itself requires MANAGE_CHANNELS to write the channel's settings.
		expect(checkCapability({ ...owner, permissions: new Set<never>() }, "settlement.manage")).toEqual({
			allowed: false,
			reason: "missing_permission",
		});
		expect(
			checkCapability({ ...owner, secondsSinceAuth: RECENT_AUTH_SECONDS + 1 }, "settlement.manage"),
		).toEqual({
			allowed: false,
			reason: "reauthentication_required",
		});
		expect(checkCapability({ ...owner, secondsSinceAuth: null }, "settlement.manage").allowed).toBe(false);
		expect(checkCapability({ ...owner, roles: new Set(["payments"] as const) }, "settlement.manage")).toEqual(
			{
				allowed: false,
				reason: "missing_role",
			},
		);
		expect(grantedCapabilities({ ...owner, secondsSinceAuth: 99_999 })).toContain("settlement.manage");
	});
});
