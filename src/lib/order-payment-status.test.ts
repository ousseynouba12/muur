import { describe, expect, it } from "vitest";
import { getOrderPaymentState, needsSettlement } from "./order-payment-status";

describe("getOrderPaymentState", () => {
	it("maps Saleor chargeStatus", () => {
		expect(getOrderPaymentState({ status: "UNFULFILLED", chargeStatus: "NONE" })).toBe("awaiting");
		expect(getOrderPaymentState({ status: "UNFULFILLED", chargeStatus: "PARTIAL" })).toBe("partial");
		expect(getOrderPaymentState({ status: "UNFULFILLED", chargeStatus: "FULL" })).toBe("paid");
		expect(getOrderPaymentState({ status: "FULFILLED", chargeStatus: "OVERCHARGED" })).toBe("paid");
	});

	it("never asks for payment on a cancelled or expired order", () => {
		expect(getOrderPaymentState({ status: "CANCELED", chargeStatus: "NONE" })).toBe("closed");
		expect(getOrderPaymentState({ status: "EXPIRED", chargeStatus: "NONE" })).toBe("closed");
		expect(needsSettlement("closed")).toBe(false);
	});

	it("is unknown when financial fields are redacted", () => {
		expect(getOrderPaymentState({ status: "UNFULFILLED", chargeStatus: null, isPaid: null })).toBe("unknown");
		expect(needsSettlement("unknown")).toBe(false);
	});
});
