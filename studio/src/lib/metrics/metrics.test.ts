import { describe, expect, it } from "vitest";
import { outstandingAmount, paymentStatusFor } from "./orders";
import { collectPages } from "./pagination";
import { collectedPaymentsInPeriod, type OrderPaymentsInput } from "./payments";
import { stockAlerts } from "./stock";
import { monthLabel, startOfMonthInZone } from "./time";

const XOF = (amount: number) => ({ amount, currency: "XOF" });
const period = {
	from: new Date("2026-12-01T00:00:00Z"),
	to: new Date("2027-01-01T00:00:00Z"),
	currency: "XOF",
};
const ev = (type: string, amount: number, createdAt: string, pspReference: string | null = null) => ({
	type,
	pspReference,
	createdAt,
	amount: XOF(amount),
});
const order = (id: string, events: ReturnType<typeof ev>[]): OrderPaymentsInput => ({
	id,
	transactions: [{ id: `t-${id}`, events }],
	payments: [],
});

describe("startOfMonthInZone", () => {
	it("uses Africa/Dakar (UTC+0, no daylight saving)", () => {
		expect(startOfMonthInZone(new Date("2026-12-31T23:59:59Z"), "Africa/Dakar").toISOString()).toBe(
			"2026-12-01T00:00:00.000Z",
		);
		expect(startOfMonthInZone(new Date("2027-01-01T00:00:00Z"), "Africa/Dakar").toISOString()).toBe(
			"2027-01-01T00:00:00.000Z",
		);
		expect(monthLabel(new Date("2026-12-03T12:00:00Z"), "Africa/Dakar")).toBe("décembre 2026");
	});

	it("handles zones with an offset and DST correctly", () => {
		// Paris is UTC+1 in December: the month starts at 23:00 UTC the day before.
		expect(startOfMonthInZone(new Date("2026-12-10T10:00:00Z"), "Europe/Paris").toISOString()).toBe(
			"2026-11-30T23:00:00.000Z",
		);
		// …and UTC+2 in July (summer time).
		expect(startOfMonthInZone(new Date("2026-07-10T10:00:00Z"), "Europe/Paris").toISOString()).toBe(
			"2026-06-30T22:00:00.000Z",
		);
	});
});

describe("collectedPaymentsInPeriod", () => {
	it("counts payments by payment date, not order date, and handles partial payments", () => {
		const result = collectedPaymentsInPeriod(
			[
				order("a", [
					ev("CHARGE_SUCCESS", 10_000, "2026-12-02T10:00:00Z"),
					ev("CHARGE_SUCCESS", 5_000, "2026-12-05T10:00:00Z"),
				]),
				order("b", [ev("CHARGE_SUCCESS", 7_000, "2026-11-30T23:59:59Z")]), // previous month
			],
			period,
		);
		expect(result).toMatchObject({ received: 15_000, refunded: 0, net: 15_000, movements: 2, orders: 1 });
	});

	it("subtracts refunds made in the period, including refunds of earlier payments", () => {
		const result = collectedPaymentsInPeriod(
			[
				order("a", [
					ev("CHARGE_SUCCESS", 20_000, "2026-11-20T10:00:00Z"),
					ev("REFUND_SUCCESS", 5_000, "2026-12-03T10:00:00Z"),
				]),
				order("b", [ev("CHARGE_SUCCESS", 8_000, "2026-12-04T10:00:00Z")]),
			],
			period,
		);
		expect(result).toMatchObject({ received: 8_000, refunded: 5_000, net: 3_000, orders: 2 });
	});

	it("handles chargebacks, refund reversals and negative manual corrections", () => {
		const result = collectedPaymentsInPeriod(
			[
				order("a", [
					ev("CHARGE_SUCCESS", 10_000, "2026-12-02T10:00:00Z"),
					ev("CHARGE_BACK", 2_000, "2026-12-03T10:00:00Z"),
					ev("REFUND_SUCCESS", 1_000, "2026-12-04T10:00:00Z"),
					ev("REFUND_REVERSE", 1_000, "2026-12-05T10:00:00Z"),
					ev("CHARGE_SUCCESS", -500, "2026-12-06T10:00:00Z"),
					ev("CHARGE_REQUEST", 9_999, "2026-12-06T10:00:00Z"),
				]),
			],
			period,
		);
		expect(result).toMatchObject({ received: 7_500, refunded: 0, net: 7_500 });
	});

	it("mirrors Saleor's PSP rules: latest success per reference, cancelled by a newer failure", () => {
		const result = collectedPaymentsInPeriod(
			[
				order("a", [
					ev("CHARGE_REQUEST", 10_000, "2026-12-02T09:00:00Z", "psp-1"),
					ev("CHARGE_SUCCESS", 10_000, "2026-12-02T10:00:00Z", "psp-1"),
					ev("CHARGE_SUCCESS", 10_000, "2026-12-02T10:05:00Z", "psp-1"), // duplicate report
					ev("CHARGE_SUCCESS", 3_000, "2026-12-03T10:00:00Z", "psp-2"),
					ev("CHARGE_FAILURE", 3_000, "2026-12-03T11:00:00Z", "psp-2"), // newer failure wins
					ev("REFUND_SUCCESS", 4_000, "2026-12-04T10:00:00Z", "psp-3"),
				]),
			],
			period,
		);
		expect(result).toMatchObject({ received: 10_000, refunded: 4_000, net: 6_000 });
	});

	it("includes legacy payments and leaves other currencies out (reported)", () => {
		const result = collectedPaymentsInPeriod(
			[
				{
					id: "legacy",
					transactions: [
						{
							id: "t",
							events: [
								{
									type: "CHARGE_SUCCESS",
									createdAt: "2026-12-02T10:00:00Z",
									amount: { amount: 12, currency: "USD" },
								},
							],
						},
					],
					payments: [
						{
							id: "p",
							transactions: [
								{ kind: "CAPTURE", isSuccess: true, created: "2026-12-02T10:00:00Z", amount: XOF(4_000) },
								{ kind: "CAPTURE", isSuccess: false, created: "2026-12-02T11:00:00Z", amount: XOF(9_000) },
								{ kind: "REFUND", isSuccess: true, created: "2026-12-03T10:00:00Z", amount: XOF(1_000) },
							],
						},
					],
				},
			],
			period,
		);
		expect(result).toMatchObject({ received: 4_000, refunded: 1_000, net: 3_000, otherCurrencyMovements: 1 });
	});

	it("returns zeros only when there is genuinely no movement", () => {
		expect(collectedPaymentsInPeriod([], period)).toMatchObject({ net: 0, movements: 0, orders: 0 });
	});
});

describe("outstandingAmount", () => {
	it("sums what is still owed from Saleor's balance", () => {
		expect(
			outstandingAmount(
				[
					{ chargeStatus: "NONE", totalBalance: XOF(-15_000) },
					{ chargeStatus: "PARTIAL", totalBalance: XOF(-5_000) },
					{ chargeStatus: "PARTIAL", totalBalance: XOF(0) }, // settled after a granted refund
					{ chargeStatus: "NONE", totalBalance: { amount: -3, currency: "USD" } },
				],
				"XOF",
			),
		).toEqual({ amount: 20_000, orders: 2, partiallyPaid: 1, otherCurrencyOrders: 1 });
	});
});

describe("stockAlerts", () => {
	const variant = (id: string, available: number | null, extra: Record<string, unknown> = {}) => ({
		id,
		name: `V${id}`,
		sku: `SKU-${id}`,
		trackInventory: true,
		preorder: null,
		quantityAvailable: available,
		product: { id: "p", name: `Produit ${id}` },
		stocks: [
			{ warehouse: { id: "w-sn", name: "Dakar" }, quantity: 5, quantityAllocated: 3, quantityReserved: 0 },
			{
				warehouse: { id: "w-other", name: "Autre canal" },
				quantity: 50,
				quantityAllocated: 0,
				quantityReserved: 0,
			},
		],
		...extra,
	});

	it("classifies by Saleor's available quantity, excluding untracked and pre-order variants", () => {
		const result = stockAlerts(
			[
				variant("1", 0),
				variant("2", 2),
				variant("3", 3),
				variant("4", 4),
				variant("5", 0, { trackInventory: false }),
				variant("6", 0, { preorder: { globalThreshold: 10 } }),
				variant("7", null),
			],
			{ threshold: 3, channelWarehouseIds: new Set(["w-sn"]) },
		);
		expect(result).toMatchObject({ out: 1, low: 2, tracked: 5, unknown: 1 });
		expect(result.alerts.map((alert) => [alert.variantId, alert.level, alert.available])).toEqual([
			["1", "out", 0],
			["2", "low", 2],
			["3", "low", 3],
		]);
		// Only the channel's warehouses, with physical, allocated and reserved quantities.
		expect(result.alerts[0]?.warehouses).toEqual([{ name: "Dakar", quantity: 5, allocated: 3, reserved: 0 }]);
	});
});

describe("collectPages", () => {
	it("follows cursors, and reports instead of truncating", async () => {
		const pages = [
			{ items: [1, 2], hasNextPage: true, endCursor: "a" },
			{ items: [3], hasNextPage: false, endCursor: null },
		];
		let call = 0;
		expect(await collectPages(async () => pages[call++]!, 5)).toEqual({ ok: true, items: [1, 2, 3] });
		expect(await collectPages(async () => ({ items: [1], hasNextPage: true, endCursor: "x" }), 3)).toEqual({
			ok: false,
			reason: "too_large",
		});
		expect(await collectPages(async () => ({ error: "boom" }), 3)).toEqual({
			ok: false,
			reason: "error",
			error: "boom",
		});
	});
});

describe("paymentStatusFor", () => {
	it("does not present an unpaid cancelled order as awaiting payment", () => {
		expect(paymentStatusFor("NONE", "CANCELED")).toMatchObject({
			label: "Aucun règlement",
			tone: "neutral",
			chargeStatus: "NONE",
		});
		expect(paymentStatusFor("NONE", "EXPIRED")).toMatchObject({ tone: "neutral" });
		expect(paymentStatusFor("NONE", "UNCONFIRMED")).toMatchObject({
			label: "En attente de règlement",
			tone: "pending",
		});
		// Money received on a cancelled order keeps its status (a refund may be due).
		expect(paymentStatusFor("FULL", "CANCELED")).toMatchObject({ label: "Réglée", tone: "success" });
		expect(paymentStatusFor("UNKNOWN", "UNFULFILLED")).toBeNull();
	});
});
