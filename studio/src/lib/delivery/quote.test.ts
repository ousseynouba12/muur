import { describe, expect, it } from "vitest";
import {
	EMPTY_QUOTE_RECORD,
	feeApplied,
	parseQuoteRecord,
	quoteAllowsSettlement,
	quoteState,
	serializeQuoteRecord,
	waitingSince,
	type QuoteRecord,
} from "./quote";
import { parseDeliverySettings } from "@/lib/merchant-settings/delivery";

const gid = (type: string, pk: number) => btoa(`${type}:${pk}`);
const settings = parseDeliverySettings(
	JSON.stringify({
		v: 1,
		rev: "r",
		home: "SN",
		areas: [
			{ id: "dk", methodId: gid("ShippingMethodType", 10), freeMethodId: null, destinations: ["Plateau"] },
			{
				id: "q",
				methodId: gid("ShippingMethodType", 40),
				freeMethodId: null,
				quoteMethodId: gid("ShippingMethodType", 41),
				pricing: "quote",
				destinations: ["Saint-Louis"],
			},
		],
		pickup: {},
	}),
)!;
const REQUEST = gid("ShippingMethod", 40);
const TWIN = gid("ShippingMethod", 41);
const at = "2026-12-24T10:00:00Z";
const priced = (amount: number, extra: Partial<QuoteRecord> = {}): QuoteRecord => ({
	...EMPTY_QUOTE_RECORD,
	areaId: "q",
	priced: { amount, by: "u", at },
	history: [{ amount, by: "u", at }],
	...extra,
});
const state = (input: Partial<Parameters<typeof quoteState>[1]>) =>
	quoteState(settings, {
		status: "UNCONFIRMED",
		methodId: REQUEST,
		fee: 0,
		record: EMPTY_QUOTE_RECORD,
		...input,
	}).status;

describe("delivery request state", () => {
	it("is « à chiffrer » on the request method, nothing else on regular methods", () => {
		expect(state({})).toBe("pending");
		expect(state({ methodId: gid("ShippingMethod", 10), fee: 1500 })).toBe("none");
		expect(state({ methodId: null, fee: 0, record: EMPTY_QUOTE_RECORD })).toBe("none");
		expect(state({ status: "CANCELED" })).toBe("none");
	});

	it("still recognises a request Saleor detached from its method (flag or Studio record)", () => {
		expect(state({ methodId: null, flag: "1" })).toBe("pending");
		expect(state({ methodId: null, fee: 4000, record: priced(4000) })).toBe("priced");
		// A customer-written flag only blocks; a fee with no Studio record is « set outside Studio ».
		expect(state({ methodId: null, fee: 4000, flag: "1" })).toBe("mismatch");
	});

	it("needs Saleor's fee to match Studio's verified fee", () => {
		expect(state({ methodId: TWIN, fee: 4000, record: priced(4000) })).toBe("priced");
		expect(state({ methodId: TWIN, fee: 4500, record: priced(4000) })).toBe("mismatch");
		expect(state({ methodId: TWIN, fee: 4000 })).toBe("mismatch");
		expect(state({ methodId: REQUEST, fee: 0, record: priced(4000) })).toBe("mismatch");
	});

	it("goes through interrupted, confirming and confirmed", () => {
		const op = { id: "x", amount: 5000, by: "u", at };
		expect(state({ record: { ...EMPTY_QUOTE_RECORD, op } })).toBe("interrupted");
		expect(state({ methodId: null, fee: 4000, record: priced(4000, { op }) })).toBe("interrupted");
		const confirming = priced(4000, { confirming: { amount: 4000, by: "u", at } });
		expect(state({ methodId: null, fee: 4000, record: confirming })).toBe("confirming");
		expect(state({ status: "UNFULFILLED", methodId: null, fee: 4000, record: confirming })).toBe(
			"confirming",
		);
		const confirmed = priced(4000, { confirmed: { amount: 4000, total: 13000, by: "u", at } });
		expect(state({ status: "UNFULFILLED", methodId: null, fee: 4000, record: confirmed })).toBe("confirmed");
	});

	it("locks an unpriced request confirmed outside Studio until an explicit decision", () => {
		expect(state({ status: "UNFULFILLED" })).toBe("locked");
		expect(
			state({
				status: "UNFULFILLED",
				record: { ...EMPTY_QUOTE_RECORD, waived: { reason: "r", by: "u", at } },
			}),
		).toBe("waived");
	});

	it("refuses when the record cannot be read", () => {
		expect(parseQuoteRecord("{oops")).toBeNull();
		expect(state({ record: null })).toBe("unreadable");
	});

	it("allows settlement only once final", () => {
		expect(["none", "confirmed", "waived"].every((s) => quoteAllowsSettlement(s as never))).toBe(true);
		expect(
			["pending", "interrupted", "priced", "confirming", "locked", "mismatch", "unreadable"].some((s) =>
				quoteAllowsSettlement(s as never),
			),
		).toBe(false);
	});

	it("round-trips the record and checks an applied fee", () => {
		const record = priced(3000, { agreed: { amount: 3000, by: "u", at } });
		expect(parseQuoteRecord(serializeQuoteRecord(record))).toEqual(record);
		expect(feeApplied({ methodId: TWIN, fee: 3000 }, gid("ShippingMethodType", 41), 3000)).toBe(true);
		expect(feeApplied({ methodId: null, fee: 3000 }, gid("ShippingMethodType", 41), 3000)).toBe(true);
		expect(feeApplied({ methodId: REQUEST, fee: 3000 }, gid("ShippingMethodType", 41), 3000)).toBe(false);
		expect(feeApplied({ methodId: null, fee: 2000 }, gid("ShippingMethodType", 41), 3000)).toBe(false);
	});

	it("says how long a request has been waiting", () => {
		const now = new Date("2026-12-24T12:00:00Z");
		expect(waitingSince("2026-12-24T11:30:00Z", now)).toBe("moins d'une heure");
		expect(waitingSince("2026-12-24T07:00:00Z", now)).toBe("5 h");
		expect(waitingSince("2026-12-23T11:00:00Z", now)).toBe("1 jour");
		expect(waitingSince("2026-12-20T12:00:00Z", now)).toBe("4 jours");
	});
});
