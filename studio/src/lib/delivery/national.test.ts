import { describe, expect, it } from "vitest";
import { checkOrderDelivery, nationalRequestOffer, type OrderDeliverySettings } from "./hold";
import { nationalIssues } from "./national";
import { deliveryFreeKind } from "./free-kind";
import type { AreaView } from "./service";

const key = (n: number) => btoa(`ShippingMethodType:${n}`);
const orderMethod = (n: number) => ({
	__typename: "ShippingMethod" as const,
	id: btoa(`ShippingMethod:${n}`),
	name: "Dakar",
});

const settings: OrderDeliverySettings = {
	rev: "r",
	home: "SN",
	pickup: { enabled: true, warehouseId: "W", name: "Atelier", hours: "", instructions: "" },
	freeDelivery: { enabled: true, threshold: 30000, since: "2026-12-02T10:00:00Z" },
	areas: [
		{
			id: "dakar",
			methodId: key(1),
			freeMethodId: key(2),
			destinations: ["Plateau"],
			pricing: "fixed",
			countries: [],
		},
		{
			id: "regions",
			methodId: key(3),
			freeMethodId: key(4),
			quoteMethodId: key(5),
			destinations: ["Saint-Louis"],
			pricing: "quote",
			acceptOthers: true,
			countries: [],
		},
	],
	freeHistory: [
		{ at: "2026-12-01T10:00:00Z", enabled: true, threshold: 25000 },
		{ at: "2026-12-02T10:00:00Z", enabled: true, threshold: 30000 },
		{ at: "2026-12-03T10:00:00Z", enabled: false, threshold: 30000 },
	],
};
const order = (created: string, total: number, method = orderMethod(2), city = "PLATEAU") => ({
	status: "UNFULFILLED",
	deliveryMethod: method,
	shippingCity: city,
	shippingCountry: "SN",
	review: null,
	created,
	lines: [{ requiresShipping: true, total }],
});

describe("« Livraison offerte à vérifier » — the policy of the order's time", () => {
	it("a legitimate order stays fine after the threshold rises or the policy is turned off", () => {
		expect(checkOrderDelivery(settings, order("2026-12-01T12:00:00Z", 25000)).status).toBe("fine");
		expect(checkOrderDelivery(settings, order("2026-12-02T12:00:00Z", 30000)).status).toBe("fine");
	});

	it("holds a free twin below the threshold in force, or while the policy was off", () => {
		const below = checkOrderDelivery(settings, order("2026-12-02T12:00:00Z", 29999));
		expect(below).toMatchObject({ status: "held", kind: "free" });
		expect(checkOrderDelivery(settings, order("2026-12-03T12:00:00Z", 99999))).toMatchObject({
			status: "held",
			kind: "free",
		});
	});

	it("an accepted hold is recorded as accepted", () => {
		const accepted = checkOrderDelivery(settings, {
			...order("2026-12-02T12:00:00Z", 100),
			review: JSON.stringify({ decision: "accepted", by: "u", at: "2026-12-02T13:00:00Z" }),
		});
		expect(accepted).toMatchObject({ status: "accepted", kind: "free" });
	});

	it("never holds the fee method (codes are discounts on it), pickup, or orders before the policy", () => {
		expect(checkOrderDelivery(settings, order("2026-12-02T12:00:00Z", 100, orderMethod(1))).status).toBe(
			"fine",
		);
		expect(
			checkOrderDelivery(
				settings,
				order("2026-12-02T12:00:00Z", 100, { __typename: "Warehouse", id: "W", name: "A" } as never),
			).status,
		).toBe("fine");
		expect(checkOrderDelivery(settings, order("2026-11-20T12:00:00Z", 100)).status).toBe("fine");
	});

	it("an unlisted locality on a quote area's free twin is held (it must be a request)", () => {
		expect(
			checkOrderDelivery(settings, order("2026-12-02T12:00:00Z", 50000, orderMethod(4), "KEDOUGOU")),
		).toMatchObject({ status: "held", kind: "free" });
		expect(
			checkOrderDelivery(settings, order("2026-12-02T12:00:00Z", 50000, orderMethod(4), "SAINT-LOUIS"))
				.status,
		).toBe("fine");
	});
});

describe("delivery request offered at 0", () => {
	it("qualifies from the order lines and the policy of its time", () => {
		expect(
			nationalRequestOffer(settings, "regions", {
				created: "2026-12-02T12:00:00Z",
				lines: [{ requiresShipping: true, total: 30000 }],
			}),
		).toEqual({
			threshold: 30000,
			subtotal: 30000,
		});
		expect(
			nationalRequestOffer(settings, "regions", {
				created: "2026-12-02T12:00:00Z",
				lines: [{ requiresShipping: true, total: 29999 }],
			}),
		).toBeNull();
		expect(
			nationalRequestOffer(settings, "regions", {
				created: "2026-12-03T12:00:00Z",
				lines: [{ requiresShipping: true, total: 99999 }],
			}),
		).toBeNull();
		expect(
			nationalRequestOffer(settings, "regions", {
				created: "2026-12-02T12:00:00Z",
				shippingCountry: "FR",
				lines: [{ requiresShipping: true, total: 99999 }],
			}),
		).toBeNull();
	});
});

describe("consistent setup before advertising", () => {
	const area = (over: Partial<AreaView>): AreaView =>
		({
			id: "a",
			name: "Dakar",
			methodId: key(1),
			freeMethodId: key(2),
			destinations: [],
			pricing: "fixed",
			quoteMethodId: null,
			quoteListed: false,
			quoteLease: null,
			countries: [],
			zoneId: null,
			acceptOthers: false,
			fee: 1500,
			freeFrom: null,
			freeExists: true,
			freeListing: { price: 0, minimum: null, maximum: null },
			paidBounds: { minimum: 0, maximum: null },
			minDays: null,
			maxDays: null,
			active: true,
			problem: null,
			...over,
		}) as AreaView;

	it("flags missing twins, bounded listings and per-area thresholds; ignores international areas", () => {
		expect(nationalIssues([area({})])).toEqual([]);
		expect(nationalIssues([area({ freeMethodId: null })])).toHaveLength(1);
		expect(nationalIssues([area({ freeListing: null })])).toHaveLength(1);
		expect(nationalIssues([area({ freeListing: { price: 0, minimum: 25000, maximum: null } })])).toHaveLength(
			1,
		);
		expect(nationalIssues([area({ paidBounds: { minimum: null, maximum: 24999 } })])).toHaveLength(1);
		expect(nationalIssues([area({ countries: ["FR"], freeMethodId: null })])).toEqual([]);
		expect(nationalIssues([area({ active: false, freeListing: null })])).toEqual([]);
	});
});

describe("why a delivery costs nothing", () => {
	it("distinguishes national free delivery, pickup and fees confirmed at 0", () => {
		const base = {
			settings,
			methodId: null,
			pickup: false,
			quoteConfirmedAtZero: false,
			offeredRequest: false,
		};
		expect(deliveryFreeKind({ ...base, methodId: btoa("ShippingMethod:2") })).toBe("national");
		expect(deliveryFreeKind({ ...base, methodId: btoa("ShippingMethod:1") })).toBeNull();
		expect(deliveryFreeKind({ ...base, pickup: true })).toBe("pickup");
		expect(deliveryFreeKind({ ...base, quoteConfirmedAtZero: true })).toBe("quote-zero");
		expect(deliveryFreeKind({ ...base, quoteConfirmedAtZero: true, offeredRequest: true })).toBe(
			"national-request",
		);
	});
});
