import { describe, expect, it } from "vitest";
import { filterShippingResponse, readFilterShippingPayload } from "./delivery-filter";

const gid = (pk: number) => btoa(`ShippingMethod:${pk}`);
const settings = JSON.stringify({
	v: 1,
	rev: "r",
	areas: [
		{ id: "a", methodId: btoa("ShippingMethodType:10"), freeMethodId: null, destinations: ["Plateau"] },
	],
	pickup: {},
});
const payload = (city: string | null, raw: string | null = settings) => ({
	checkout: {
		channel: { slug: "studio-test", metafield: raw },
		shippingAddress: city === null ? null : { city, country: { code: "SN" } },
	},
	shippingMethods: [{ id: gid(10) }, { id: gid(22) }],
});

describe("CHECKOUT_FILTER_SHIPPING_METHODS handler", () => {
	it("reads the subscription payload, plain or wrapped", () => {
		expect(readFilterShippingPayload(payload("PLATEAU"))).toEqual({
			channel: "studio-test",
			settingsRaw: settings,
			city: "PLATEAU",
			country: "SN",
			methodIds: [gid(10), gid(22)],
			lines: null,
		});
		expect(readFilterShippingPayload([{ data: { event: payload("X") } }])?.city).toBe("X");
		expect(readFilterShippingPayload({ checkout: {} })).toBeNull();
	});

	it("keeps the covering area and excludes foreign methods", () => {
		const body = filterShippingResponse(readFilterShippingPayload(payload("PLATEAU"))!);
		expect(body.excluded_methods.map((entry) => entry.id)).toEqual([gid(22)]);
	});

	it("excludes the area for an address it does not cover, or without a city", () => {
		expect(
			filterShippingResponse(readFilterShippingPayload(payload("THIÈS"))!).excluded_methods,
		).toHaveLength(2);
		expect(filterShippingResponse(readFilterShippingPayload(payload(null))!).excluded_methods).toHaveLength(
			2,
		);
	});

	it("changes nothing for a channel without delivery areas (default-channel)", () => {
		expect(
			filterShippingResponse(readFilterShippingPayload(payload("NEW YORK", null))!).excluded_methods,
		).toEqual([]);
	});

	it("excludes everything when the stored settings are damaged (fail closed)", () => {
		expect(
			filterShippingResponse(readFilterShippingPayload(payload("PLATEAU", "{broken"))!).excluded_methods,
		).toHaveLength(2);
	});
});

describe("national free delivery through the signed payload", () => {
	it("reads the original line totals and shipping requirement Saleor sends", () => {
		const payload = readFilterShippingPayload({
			checkout: {
				channel: { slug: "studio-test", metafield: null },
				shippingAddress: { city: "PLATEAU", country: { code: "SN" } },
				lines: [
					{ quantity: 1, requiresShipping: true, undiscountedTotalPrice: { amount: 9000, currency: "XOF" } },
					{ quantity: 2, requiresShipping: true, undiscountedTotalPrice: { amount: 8000, currency: "XOF" } },
				],
			},
			shippingMethods: [{ id: "a" }],
		});
		expect(payload?.lines).toEqual([
			{ requiresShipping: true, total: 9000 },
			{ requiresShipping: true, total: 8000 },
		]);
	});

	it("a subscription without lines means unknown (never free)", () => {
		const payload = readFilterShippingPayload({
			checkout: { channel: { slug: "s", metafield: null }, shippingAddress: null },
			shippingMethods: [],
		});
		expect(payload?.lines).toBeNull();
	});
});
