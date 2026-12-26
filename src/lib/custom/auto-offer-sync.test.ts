import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

/** Simulated Saleor: one checkout; each offer code gives a discount if the subtotal reaches its minimum. */
const state = {
	lines: [] as { quantity: number; variant: { product: { productType: { kind: string } } } }[],
	subtotal: 0,
	voucherCode: null as string | null,
	offers: [] as { key: string; name: string; startsAt: string | null; endsAt: string | null }[],
	rules: new Map<string, { min: number; percent: number }>(),
	down: false,
	calls: [] as string[],
};
const discountOf = (code: string | null) => {
	const rule = code ? state.rules.get(code) : undefined;
	return rule && state.subtotal >= rule.min ? (state.subtotal * rule.percent) / 100 : 0;
};
vi.mock("@/lib/saleor", () => ({
	liveQuery: vi.fn(async (doc: { toString(): string }) => {
		const name = /query (\w+)/.exec(doc.toString())?.[1];
		state.calls.push(name ?? "?");
		if (state.down) return { ok: false, error: { type: "network" } };
		if (name === "ChannelPromotionSettingsLive")
			return {
				ok: true,
				data: { channel: { id: "C1", metafields: { murideen_auto_offers: JSON.stringify(state.offers) } } },
			};
		return {
			ok: true,
			data: {
				checkout: {
					id: "K1",
					channel: { slug: "studio-test" },
					voucherCode: state.voucherCode,
					discount: { amount: discountOf(state.voucherCode) },
					totalPrice: { gross: { amount: state.subtotal - discountOf(state.voucherCode) } },
					lines: state.lines,
				},
			},
		};
	}),
	mutate: vi.fn(async (doc: { toString(): string }, options: { variables: { code: string } }) => {
		const name = /mutation (\w+)/.exec(doc.toString())?.[1];
		state.calls.push(name ?? "?");
		const code = options.variables.code;
		if (name === "AutoOfferApply") {
			if (!state.rules.has(code) || discountOf(code) === 0)
				return {
					ok: true,
					data: { checkoutAddPromoCode: { checkout: null, errors: [{ code: "VOUCHER_NOT_APPLICABLE" }] } },
				};
			state.voucherCode = code;
			return {
				ok: true,
				data: {
					checkoutAddPromoCode: {
						checkout: {
							voucherCode: code,
							discount: { amount: discountOf(code) },
							totalPrice: { gross: { amount: 0 } },
						},
						errors: [],
					},
				},
			};
		}
		state.voucherCode = null;
		return { ok: true, data: { checkoutRemovePromoCode: { checkout: { voucherCode: null }, errors: [] } } };
	}),
}));

process.env.MURIDEEN_OFFER_CODE_SECRET = "z".repeat(40);
const { syncAutoOffer } = await import("./auto-offer-sync");
const { autoOfferCode } = await import("@/lib/promotions/auto-offer-code");
const merch = { quantity: 1, variant: { product: { productType: { kind: "NORMAL" } } } };
const giftCard = { quantity: 1, variant: { product: { productType: { kind: "GIFT_CARD" } } } };
const offer = (key: string, name: string, min: number, percent: number) => {
	state.offers.push({ key, name, startsAt: "2026-01-01T00:00:00Z", endsAt: null });
	state.rules.set(autoOfferCode("z".repeat(40), "studio-test", key), { min, percent });
	return autoOfferCode("z".repeat(40), "studio-test", key);
};

beforeEach(() => {
	Object.assign(state, {
		lines: [merch],
		subtotal: 10000,
		voucherCode: null,
		offers: [],
		rules: new Map(),
		down: false,
		calls: [],
	});
});

describe("syncAutoOffer", () => {
	it("applies the best eligible offer, by Saleor's discount", async () => {
		offer("aaaaaaaa01", "Dès 5 000", 5000, 5);
		const best = offer("bbbbbbbb02", "Dès 8 000", 8000, 10);
		offer("cccccccc03", "Dès 20 000", 20000, 30);
		const outcome = await syncAutoOffer("K1");
		expect(outcome).toMatchObject({ status: "applied", offer: { name: "Dès 8 000" }, discount: 1000 });
		expect(state.voucherCode).toBe(best);
	});
	it("removes an offer that no longer fits, and re-applies after the cart changes", async () => {
		const code = offer("aaaaaaaa01", "Dès 8 000", 8000, 10);
		await syncAutoOffer("K1");
		expect(state.voucherCode).toBe(code);
		state.subtotal = 6000;
		expect((await syncAutoOffer("K1")).status).toBe("removed");
		expect(state.voucherCode).toBeNull();
		state.subtotal = 9000;
		expect((await syncAutoOffer("K1")).status).toBe("applied");
	});
	it("never touches a code the customer entered", async () => {
		offer("aaaaaaaa01", "Dès 5 000", 5000, 10);
		state.voucherCode = "BIENVENUE";
		expect((await syncAutoOffer("K1")).status).toBe("customer-code");
		expect(state.voucherCode).toBe("BIENVENUE");
		expect(state.calls.filter((c) => c.startsWith("AutoOffer") && c !== "AutoOfferCheckout")).toEqual([]);
	});
	it("never applies an offer to a gift card purchase, and removes one left on it", async () => {
		const code = offer("aaaaaaaa01", "Dès 5 000", 5000, 10);
		state.lines = [giftCard];
		expect((await syncAutoOffer("K1")).status).toBe("none");
		expect(state.calls).not.toContain("AutoOfferApply");
		state.voucherCode = code;
		expect((await syncAutoOffer("K1")).status).toBe("removed");
		expect(state.voucherCode).toBeNull();
	});
	it("removes an offer whose end has passed (no longer listed as active)", async () => {
		const code = offer("aaaaaaaa01", "Finie", 5000, 10);
		state.voucherCode = code;
		state.offers[0]!.endsAt = "2026-01-02T00:00:00Z";
		expect((await syncAutoOffer("K1")).status).toBe("removed");
	});
	it("keeps a single applied offer without trying it again", async () => {
		const code = offer("aaaaaaaa01", "Dès 5 000", 5000, 10);
		state.voucherCode = code;
		expect((await syncAutoOffer("K1")).status).toBe("unchanged");
		expect(state.calls).not.toContain("AutoOfferApply");
	});
	it("serializes concurrent evaluations of one checkout", async () => {
		offer("aaaaaaaa01", "A", 5000, 5);
		offer("bbbbbbbb02", "B", 5000, 10);
		const [one, two] = await Promise.all([syncAutoOffer("K1"), syncAutoOffer("K1")]);
		expect(one.status).toBe("applied");
		expect(two.status).toBe("unchanged");
	});
	it("reports Saleor outages instead of guessing", async () => {
		state.down = true;
		expect((await syncAutoOffer("K1")).status).toBe("unavailable");
	});
	it("without the shared secret, offers are off and a leftover code is removed", async () => {
		const code = offer("aaaaaaaa01", "A", 5000, 10);
		state.voucherCode = code;
		const secret = process.env.MURIDEEN_OFFER_CODE_SECRET;
		process.env.MURIDEEN_OFFER_CODE_SECRET = "";
		expect((await syncAutoOffer("K1")).status).toBe("removed");
		process.env.MURIDEEN_OFFER_CODE_SECRET = secret;
	});
});
