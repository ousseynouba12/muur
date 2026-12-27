import { describe, expect, it } from "vitest";
import { PARTIAL_PAYMENT_NOTICES_KEY, parsePartialNotices } from "./payment-confirmation";

describe("parsePartialNotices", () => {
	it("reads Studio's list of partial-payment e-mails", () => {
		expect(PARTIAL_PAYMENT_NOTICES_KEY).toBe("murideen.notifications.partial_payments");
		expect(
			parsePartialNotices(JSON.stringify([{ ref: "wave:WV-1", at: "2026-12-27T10:00:00Z", amount: 5000 }])),
		).toEqual([{ ref: "wave:WV-1", at: "2026-12-27T10:00:00Z", amount: 5000 }]);
	});

	it("ignores missing, malformed or foreign values", () => {
		expect(parsePartialNotices(null)).toEqual([]);
		expect(parsePartialNotices("not json")).toEqual([]);
		expect(parsePartialNotices(JSON.stringify({ ref: "x" }))).toEqual([]);
		expect(parsePartialNotices(JSON.stringify([{ at: "x" }, { ref: "ok", at: "y", amount: 1 }]))).toEqual([
			{ ref: "ok", at: "y", amount: 1 },
		]);
	});
});
