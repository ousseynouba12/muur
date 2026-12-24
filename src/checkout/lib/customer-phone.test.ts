import { describe, expect, it } from "vitest";
import { checkCustomerPhone } from "./customer-phone";

describe("checkCustomerPhone", () => {
	it("requires a number", () => {
		expect(checkCustomerPhone("", "SN")).toEqual({ ok: false, reason: "required" });
		expect(checkCustomerPhone("   ", "SN")).toEqual({ ok: false, reason: "required" });
		expect(checkCustomerPhone(null, "FR")).toEqual({ ok: false, reason: "required" });
	});
	it("normalizes Senegalese national and international forms", () => {
		expect(checkCustomerPhone("77 123 45 67", "SN")).toEqual({ ok: true, value: "+221771234567" });
		expect(checkCustomerPhone("33.822.00.00", "SN")).toEqual({ ok: true, value: "+221338220000" });
		expect(checkCustomerPhone("221771234567", "SN")).toEqual({ ok: true, value: "+221771234567" });
		expect(checkCustomerPhone("00221 77 123 45 67", "SN")).toEqual({ ok: true, value: "+221771234567" });
		expect(checkCustomerPhone("+221 (77) 123-45-67", "FR")).toEqual({ ok: true, value: "+221771234567" });
	});
	it("refuses malformed numbers", () => {
		expect(checkCustomerPhone("12345", "SN").ok).toBe(false);
		expect(checkCustomerPhone("57 123 45 67", "SN").ok).toBe(false);
		expect(checkCustomerPhone("+221 07 123 45 67", "SN").ok).toBe(false);
		expect(checkCustomerPhone("+12", "FR").ok).toBe(false);
		expect(checkCustomerPhone("77 abc", "SN").ok).toBe(false);
	});
	it("accepts international numbers and passes other national forms to Saleor", () => {
		expect(checkCustomerPhone("+33 6 12 34 56 78", "SN")).toEqual({ ok: true, value: "+33612345678" });
		expect(checkCustomerPhone("06 12 34 56 78", "FR")).toEqual({ ok: true, value: "0612345678" });
	});
});
