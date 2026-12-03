import { describe, expect, it } from "vitest";
import { buildSettlementEmailSnapshot, SETTLEMENT_EMAIL_METADATA_KEYS as K } from "./email-snapshot";
import type { ManualSettlementMethodView } from "./view";

const wave: ManualSettlementMethodView = {
	id: "wave",
	label: "Wave",
	holderName: "COMPTE FICTIF",
	phoneDisplay: "+221 77 000 00 01",
	phoneCopy: "770000001",
};

const toMap = (entries: { key: string; value: string }[]) =>
	Object.fromEntries(entries.map(({ key, value }) => [key, value]));

describe("buildSettlementEmailSnapshot", () => {
	it("formats totals in the real channel currency, French style", () => {
		const map = toMap(
			buildSettlementEmailSnapshot(
				{ methods: [wave], whatsappNumber: "221770000099" },
				{
					total: { amount: 15000, currency: "XOF" },
					subtotal: { amount: 13000, currency: "XOF" },
					shipping: { amount: 2000, currency: "XOF" },
					discount: { amount: 0, currency: "XOF" },
				},
			),
		);
		expect(map[K.totalLabel].replace(/\s/g, " ")).toBe("15 000 F CFA");
		expect(map[K.shippingLabel].replace(/\s/g, " ")).toBe("2 000 F CFA");
		expect(map[K.discountLabel]).toBe("");
		expect(map[K.wavePhone]).toBe("+221 77 000 00 01");
		expect(map[K.waveHolder]).toBe("COMPTE FICTIF");
		expect(map[K.wavePhoneTel]).toBe("+221770000001");
		expect(map[K.orangeMoneyPhoneTel]).toBe("");
		expect(map[K.whatsapp]).toBe("221770000099");
	});

	it("never hardcodes FCFA: a USD channel stays USD", () => {
		const map = toMap(
			buildSettlementEmailSnapshot(
				{ methods: [], whatsappNumber: null },
				{ total: { amount: 1.99, currency: "USD" }, subtotal: null, shipping: null, discount: null },
			),
		);
		expect(map[K.totalLabel].replace(/\s/g, " ")).toBe("1,99 $US");
		expect(map[K.totalLabel]).not.toMatch(/CFA/);
	});

	it("writes every key, clearing disabled methods and missing values", () => {
		const entries = buildSettlementEmailSnapshot(
			{ methods: [wave], whatsappNumber: null },
			{
				total: { amount: 10, currency: "USD" },
				subtotal: null,
				shipping: null,
				discount: { amount: 2, currency: "USD" },
			},
		);
		const map = toMap(entries);
		expect(entries).toHaveLength(Object.keys(K).length);
		expect(map[K.orangeMoneyPhone]).toBe("");
		expect(map[K.orangeMoneyHolder]).toBe("");
		expect(map[K.whatsapp]).toBe("");
		expect(map[K.subtotalLabel]).toBe("");
		expect(map[K.discountLabel].replace(/\s/g, " ")).toBe("2,00 $US");
	});
});
