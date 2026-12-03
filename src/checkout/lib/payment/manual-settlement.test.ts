import { beforeEach, describe, expect, it, vi } from "vitest";

import { setCheckoutTransport, type CheckoutTransport } from "@/checkout/lib/checkout-transport";
import { buildCheckoutGatewayMessages } from "@/checkout/lib/payment/gateway-messages";
import { executePayment } from "./execute-payment";
import { canSubmitPayment, resolvePaymentProvider } from "./resolve-provider";

const messages = buildCheckoutGatewayMessages((key) => key);
const initializeTransaction = vi.fn<CheckoutTransport["initializeTransaction"]>();
const completeCheckout = vi.fn<CheckoutTransport["completeCheckout"]>();

setCheckoutTransport({
	fetchCheckout: vi.fn(),
	attachCustomer: vi.fn(),
	updateBillingAddress: vi.fn(),
	initializePaymentGateways: vi.fn(),
	initializeTransaction,
	processTransaction: vi.fn(),
	completeCheckout,
});

const DUMMY = [{ id: "saleor.io.dummy-payment-app", name: "Dummy" }];

describe("manual settlement provider", () => {
	beforeEach(() => {
		initializeTransaction.mockReset();
		completeCheckout.mockReset();
	});

	it("ignores every gateway (Dummy included) when manual settlement is on", () => {
		expect(resolvePaymentProvider(DUMMY, { manualSettlement: true })).toEqual({ type: "manual" });
		expect(canSubmitPayment({ type: "manual" })).toBe(true);
	});

	it("completes the checkout without registering a transaction", async () => {
		completeCheckout.mockResolvedValue({
			ok: true,
			orderId: "o1",
			orderNumber: "1042",
			orderViewToken: "ov1.t",
		});
		const result = await executePayment({ type: "manual" }, { checkoutId: "c1", amount: 37000 }, messages);
		expect(result).toEqual({ ok: true, orderId: "o1", orderViewToken: "ov1.t" });
		expect(initializeTransaction).not.toHaveBeenCalled();
		expect(completeCheckout).toHaveBeenCalledTimes(1);
	});

	it("retries once after a transport failure (Saleor returns the same order)", async () => {
		completeCheckout
			.mockRejectedValueOnce(new Error("network"))
			.mockResolvedValueOnce({ ok: true, orderId: "o1", orderViewToken: "ov1.t" });
		const result = await executePayment({ type: "manual" }, { checkoutId: "c1", amount: 10 }, messages);
		expect(result.ok).toBe(true);
		expect(completeCheckout).toHaveBeenCalledTimes(2);
		expect(completeCheckout).toHaveBeenNthCalledWith(2, "c1");
	});

	it("does not retry a Saleor validation error", async () => {
		completeCheckout.mockResolvedValue({ ok: false, error: "unpaid orders disabled" });
		const result = await executePayment({ type: "manual" }, { checkoutId: "c1", amount: 10 }, messages);
		expect(result).toEqual({ ok: false, error: "unpaid orders disabled", errorKey: "payment" });
		expect(completeCheckout).toHaveBeenCalledTimes(1);
	});

	it("surfaces a second transport failure to the caller", async () => {
		completeCheckout.mockRejectedValue(new Error("network"));
		await expect(
			executePayment({ type: "manual" }, { checkoutId: "c1", amount: 10 }, messages),
		).rejects.toThrow("network");
		expect(completeCheckout).toHaveBeenCalledTimes(2);
	});
});
