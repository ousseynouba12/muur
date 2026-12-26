import { describe, expect, it } from "vitest";
import {
	appendFreeDeliveryHistory,
	checkoutEligibilityLines,
	eligibleSubtotal,
	freeDeliveryProgress,
	freeDeliveryStatus,
	orderEligibilityLines,
	parseFreeDeliveryHistory,
	parseFreeDeliveryPolicy,
	policyAt,
} from "./free-delivery";

const on = (threshold: number) => ({ enabled: true, threshold, since: null });
const line = (total: number, requiresShipping = true) => ({ total, requiresShipping });

describe("national free delivery — the one calculation", () => {
	it("compares the original subtotal of the items that need delivery, boundary included", () => {
		expect(freeDeliveryStatus(on(25000), { lines: [line(24999)] })).toEqual({
			kind: "below",
			threshold: 25000,
			subtotal: 24999,
			remaining: 1,
		});
		expect(freeDeliveryStatus(on(25000), { lines: [line(25000)] }).kind).toBe("reached");
		expect(freeDeliveryStatus(on(25000), { lines: [line(9000), line(16000)] }).kind).toBe("reached");
	});

	it("never counts digital gift cards; a gift-card-only cart has no delivery", () => {
		expect(eligibleSubtotal([line(20000), line(10000, false)])).toBe(20000);
		expect(freeDeliveryStatus(on(25000), { lines: [line(20000), line(10000, false)] }).kind).toBe("below");
		expect(freeDeliveryStatus(on(25000), { lines: [line(50000, false)] }).kind).toBe("no-delivery");
	});

	it("is off without a valid enabled policy, and never free with unknown lines", () => {
		expect(freeDeliveryStatus(undefined, { lines: [line(99999)] }).kind).toBe("off");
		expect(
			freeDeliveryStatus({ enabled: false, threshold: 1000, since: null }, { lines: [line(99999)] }).kind,
		).toBe("off");
		expect(freeDeliveryStatus(on(1000), { lines: null }).kind).toBe("unknown");
		expect(parseFreeDeliveryPolicy({ enabled: true, threshold: 0 })?.enabled).toBe(false);
		expect(parseFreeDeliveryPolicy({ enabled: true, threshold: 2.5 })?.enabled).toBe(false);
		expect(parseFreeDeliveryPolicy(undefined)).toBeUndefined();
	});

	it("does not let float sums decide a boundary", () => {
		expect(freeDeliveryStatus(on(1), { lines: [line(0.1), line(0.2), line(0.7)] }).kind).toBe("reached");
	});

	it("progress is clamped", () => {
		expect(freeDeliveryProgress(freeDeliveryStatus(on(20000), { lines: [line(5000)] }))).toBe(0.25);
		expect(freeDeliveryProgress(freeDeliveryStatus(on(20000), { lines: [line(50000)] }))).toBe(1);
	});

	it("reads Saleor checkout lines (original total), refusing incomplete ones", () => {
		expect(
			checkoutEligibilityLines([{ requiresShipping: true, undiscountedTotalPrice: { amount: 9000 } }]),
		).toEqual([{ requiresShipping: true, total: 9000 }]);
		expect(checkoutEligibilityLines([{ requiresShipping: true, undiscountedTotalPrice: null }])).toBeNull();
		expect(checkoutEligibilityLines([{ undiscountedTotalPrice: { amount: 1 } }])).toBeNull();
	});

	it("reads Saleor order lines (net original total)", () => {
		expect(
			orderEligibilityLines([
				{ isShippingRequired: true, undiscountedTotalPrice: { net: { amount: 8000 } } },
				{ isShippingRequired: false, undiscountedTotalPrice: { net: { amount: 10000 } } },
			]),
		).toEqual([line(8000), line(10000, false)]);
	});
});

describe("policy history", () => {
	const history = parseFreeDeliveryHistory(
		JSON.stringify([
			{ at: "2026-12-02T10:00:00Z", enabled: true, threshold: 30000 },
			{ at: "2026-12-01T10:00:00Z", enabled: true, threshold: 25000 },
			{ at: "2026-12-03T10:00:00Z", enabled: false, threshold: 30000 },
		]),
	)!;

	it("judges an order by the policy of its time", () => {
		expect(policyAt(history, "2026-11-30T10:00:00Z")).toBeUndefined();
		expect(policyAt(history, "2026-12-01T12:00:00Z")?.threshold).toBe(25000);
		expect(policyAt(history, "2026-12-02T10:00:00Z")?.threshold).toBe(30000);
		expect(policyAt(history, "2026-12-04T10:00:00Z")?.enabled).toBe(false);
	});

	it("refuses an unreadable history and caps its length", () => {
		expect(parseFreeDeliveryHistory("{")).toBeNull();
		expect(parseFreeDeliveryHistory(JSON.stringify([{ at: "nope" }]))).toBeNull();
		let long = history;
		for (let i = 0; i < 600; i++)
			long = appendFreeDeliveryHistory(long, {
				at: new Date(Date.UTC(2027, 0, 1, 0, i)).toISOString(),
				enabled: true,
				threshold: 1,
			});
		expect(long).toHaveLength(500);
	});
});
