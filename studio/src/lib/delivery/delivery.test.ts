import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { CAPABILITIES, checkCapability, type AuthorizationContext } from "@studio/lib/auth/permissions";
import type { DeliverySettings } from "@/lib/merchant-settings/delivery";
import { checkOrderDelivery, reviewValue } from "./hold";
import { parseAreaInput, parsePickupInput } from "./operations";

const gid = (type: string, pk: number) => btoa(`${type}:${pk}`);
const settings: DeliverySettings = {
	rev: "r",
	areas: [
		{ id: "a", methodId: gid("ShippingMethodType", 10), freeMethodId: null, destinations: ["Plateau"] },
	],
	pickup: { enabled: true, warehouseId: "WH1", name: "Atelier", hours: "10 h", instructions: "" },
};
const order = (overrides: Partial<Parameters<typeof checkOrderDelivery>[1]> = {}) => ({
	status: "UNCONFIRMED",
	deliveryMethod: {
		__typename: "ShippingMethod" as const,
		id: gid("ShippingMethod", 10),
		name: "Dakar centre",
	},
	shippingCity: "PLATEAU",
	review: null,
	...overrides,
});

describe("« Zone de livraison à vérifier » hold", () => {
	it("leaves a matching order alone", () => {
		expect(checkOrderDelivery(settings, order())).toEqual({ status: "fine" });
	});

	it("holds an order whose area does not cover its address", () => {
		const check = checkOrderDelivery(settings, order({ shippingCity: "THIÈS" }));
		expect(check.status).toBe("held");
		expect(check.status === "held" && check.reason).toMatch(/ne dessert pas la localité/);
	});

	it("holds an order placed with a method outside the areas", () => {
		const check = checkOrderDelivery(
			settings,
			order({
				deliveryMethod: { __typename: "ShippingMethod", id: gid("ShippingMethod", 22), name: "Dashboard" },
			}),
		);
		expect(check.status === "held" && check.reason).toMatch(/ne fait pas partie des zones/);
	});

	it("never trusts the customer-writable snapshot: only the payments role's private decision releases it", () => {
		const accepted = checkOrderDelivery(
			settings,
			order({ shippingCity: "THIÈS", review: reviewValue("VXNlcjox", new Date("2026-12-24T10:00:00Z")) }),
		);
		expect(accepted).toEqual({
			status: "accepted",
			by: "VXNlcjox",
			at: "2026-12-24T10:00:00.000Z",
			kind: "zone",
		});
		expect(
			checkOrderDelivery(settings, order({ shippingCity: "THIÈS", review: '{"decision":"maybe"}' })).status,
		).toBe("held");
	});

	it("ignores cancelled orders, orders whose method was deleted, and channels without areas", () => {
		expect(checkOrderDelivery(settings, order({ status: "CANCELED", shippingCity: "THIÈS" })).status).toBe(
			"fine",
		);
		expect(checkOrderDelivery(settings, order({ deliveryMethod: null, shippingCity: "THIÈS" })).status).toBe(
			"fine",
		);
		expect(checkOrderDelivery({ ...settings, areas: [] }, order({ shippingCity: "THIÈS" })).status).toBe(
			"fine",
		);
	});

	it("holds when the stored areas are unreadable, and checks pickup points", () => {
		expect(checkOrderDelivery(null, order()).status).toBe("held");
		expect(
			checkOrderDelivery(
				settings,
				order({ deliveryMethod: { __typename: "Warehouse", id: "WH1", name: "Dépôt" } }),
			).status,
		).toBe("fine");
		expect(
			checkOrderDelivery(
				settings,
				order({ deliveryMethod: { __typename: "Warehouse", id: "WH2", name: "Autre" } }),
			).status,
		).toBe("held");
	});
});

describe("delivery form input (server side)", () => {
	it("reads whole amounts only, never trusting the browser's types", () => {
		const input = parseAreaInput({
			name: "Zone",
			destinations: "Plateau\nMédina, Fann",
			fee: "1 500",
			freeFrom: "",
			minDays: "1",
			maxDays: "2",
			active: true,
		})!;
		expect(input.destinations).toEqual(["Plateau", "Médina", " Fann"]);
		expect([input.fee, input.freeFrom, input.minDays, input.maxDays, input.active]).toEqual([
			1500,
			null,
			1,
			2,
			true,
		]);
		expect(Number.isNaN(parseAreaInput({ fee: "15,5" })!.fee)).toBe(true);
		expect(parseAreaInput({ fee: 1500, active: "true" })!.active).toBe(false);
		expect(parseAreaInput(null)).toBeNull();
	});

	it("reads pickup input as plain text", () => {
		expect(parsePickupInput({ enabled: "yes", name: 3 })).toMatchObject({ enabled: false, name: "" });
	});
});

describe("delivery rights", () => {
	const ctx = (permissions: string[], roles: string[] = []): AuthorizationContext => ({
		permissions: new Set(permissions) as AuthorizationContext["permissions"],
		roles: new Set(roles) as AuthorizationContext["roles"],
		secondsSinceAuth: 99_999,
	});

	it("livraison.manage = MANAGE_SHIPPING + MANAGE_CHANNELS, not owner-only, no recent sign-in", () => {
		expect(CAPABILITIES["livraison.manage"]).toEqual({ permissions: ["MANAGE_SHIPPING", "MANAGE_CHANNELS"] });
		expect(checkCapability(ctx(["MANAGE_SHIPPING", "MANAGE_CHANNELS"]), "livraison.manage")).toEqual({
			allowed: true,
		});
		expect(checkCapability(ctx(["MANAGE_SHIPPING"]), "livraison.manage").allowed).toBe(false);
		expect(checkCapability(ctx(["MANAGE_CHANNELS", "MANAGE_PRODUCTS"]), "livraison.view").allowed).toBe(
			false,
		);
	});

	it("pickup also needs MANAGE_PRODUCTS (a Saleor warehouse update)", () => {
		expect(checkCapability(ctx(["MANAGE_SHIPPING", "MANAGE_CHANNELS"]), "livraison.pickup").allowed).toBe(
			false,
		);
		expect(
			checkCapability(ctx(["MANAGE_SHIPPING", "MANAGE_CHANNELS", "MANAGE_PRODUCTS"]), "livraison.pickup")
				.allowed,
		).toBe(true);
	});

	it("accepting a held order is a payments-role decision", () => {
		expect(checkCapability(ctx(["MANAGE_ORDERS"]), "orders.deliveryReview").allowed).toBe(false);
		expect(checkCapability(ctx(["MANAGE_ORDERS"], ["payments"]), "orders.deliveryReview").allowed).toBe(true);
	});
});
