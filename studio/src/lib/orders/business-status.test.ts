import { describe, expect, it } from "vitest";
import {
	fulfilmentStatusKey,
	owesRefund,
	paymentStatusKey,
	preparable,
	refundDueAmount,
	refundedInFullFrom,
} from "./business-status";
import { parseListParams, planOrdersQuery, visibleViews } from "./list-query";

const m = (held: number, refunded: number, balance = 0) => ({ held, refunded, balance });
const pay = (status: string, chargeStatus: string, money?: ReturnType<typeof m> | null) =>
	paymentStatusKey({ status, chargeStatus, money });

describe("payment business status (precedence)", () => {
	it("cancelled orders: refund owed first, then refunded, then nothing received", () => {
		// Saleor reads a fully refunded cancelled order as NONE and a partly refunded one as FULL.
		expect(pay("CANCELED", "FULL", m(17_000, 0))).toBe("a-rembourser");
		expect(pay("CANCELED", "FULL", m(3_000, 14_000))).toBe("a-rembourser"); // partial refund: still owed
		expect(pay("CANCELED", "NONE", m(0, 5_000))).toBe("remboursee");
		expect(pay("CANCELED", "NONE", m(0, 0))).toBe("aucun");
		expect(pay("EXPIRED", "NONE", m(0, 0))).toBe("aucun");
	});

	it("open orders: overpaid, refunded, unpaid, partial, partly refunded, settled", () => {
		expect(pay("UNFULFILLED", "OVERCHARGED", m(20_000, 0, 3_000))).toBe("trop-percu");
		expect(pay("UNFULFILLED", "FULL", m(0, 17_000))).toBe("remboursee");
		expect(pay("UNCONFIRMED", "NONE", m(0, 0, -32_000))).toBe("attente");
		expect(pay("UNFULFILLED", "PARTIAL", m(10_000, 0, -14_500))).toBe("partiel");
		expect(pay("UNFULFILLED", "FULL", m(12_000, 5_000))).toBe("partiellement-remboursee");
		expect(pay("FULFILLED", "FULL", m(26_500, 0))).toBe("reglee");
	});

	it("without amounts (preparation staff) only the basic statuses, nothing about refunds", () => {
		expect(pay("UNFULFILLED", "FULL")).toBe("reglee");
		expect(pay("UNFULFILLED", "PARTIAL")).toBe("partiel");
		expect(pay("CANCELED", "FULL")).toBeNull();
		expect(pay("CANCELED", "NONE")).toBe("aucun");
	});

	it("« À rembourser » means money owed to the customer now", () => {
		expect(owesRefund("a-rembourser")).toBe(true);
		expect(owesRefund("trop-percu")).toBe(true);
		expect(owesRefund("remboursee")).toBe(false);
		expect(owesRefund("partiellement-remboursee")).toBe(false);
	});
});

describe("fulfilment business status", () => {
	it("never shows « À préparer » for an order that is not fully paid", () => {
		expect(fulfilmentStatusKey({ status: "UNFULFILLED", chargeStatus: "PARTIAL" })).toBe("non-preparee");
		expect(fulfilmentStatusKey({ status: "UNCONFIRMED", chargeStatus: "NONE" })).toBe("non-preparee");
		expect(fulfilmentStatusKey({ status: "UNFULFILLED", chargeStatus: "FULL" })).toBe("a-preparer");
		expect(fulfilmentStatusKey({ status: "UNCONFIRMED", chargeStatus: "FULL" })).toBe("a-confirmer");
		expect(fulfilmentStatusKey({ status: "PARTIALLY_FULFILLED", chargeStatus: "FULL" })).toBe("partielle");
		expect(fulfilmentStatusKey({ status: "CANCELED", chargeStatus: "FULL" })).toBe("annulee");
	});
});

describe("filter plans", () => {
	const plan = (raw: Record<string, string>, withMoney = true) =>
		planOrdersQuery(parseListParams(raw), { channelId: "C1", timeZone: "UTC", withMoney });
	const row = (status: string, chargeStatus: string, money: ReturnType<typeof m>) => ({
		status,
		chargeStatus,
		money,
	});

	it("« En attente de règlement » never returns cancelled or refunded orders", () => {
		const p = plan({ reglement: "attente" });
		expect(JSON.stringify(p.variables.where)).toContain("UNCONFIRMED");
		expect(JSON.stringify(p.variables.where)).not.toContain('"CANCELED"');
		expect(p.keep?.(row("UNFULFILLED", "NONE", m(0, 17_000)))).toBe(false); // open, refunded
		expect(p.keep?.(row("UNCONFIRMED", "NONE", m(0, 0, -32_000)))).toBe(true);
	});

	it("« Remboursement à faire » keeps cancelled orders until everything held is returned", () => {
		const p = plan({ reglement: "a-rembourser" });
		expect(p.keep?.(row("CANCELED", "FULL", m(3_000, 14_000)))).toBe(true);
		expect(p.keep?.(row("CANCELED", "NONE", m(0, 17_000)))).toBe(false);
		const v = plan({ vue: "a-rembourser" });
		expect(v.keep?.(row("UNFULFILLED", "OVERCHARGED", m(20_000, 0, 3_000)))).toBe(true);
		expect(v.keep?.(row("FULFILLED", "FULL", m(12_000, 5_000)))).toBe(false); // refunded before: not owed
	});

	it("combines a computed view with exact filters (all applied before pagination)", () => {
		const p = plan({ vue: "a-rembourser", preparation: "annulee", du: "01/12/2026" });
		const where = JSON.stringify(p.variables.where);
		expect(where).toContain('"createdAt"');
		expect(where).toContain('"eq":"CANCELED"');
		expect(p.variables).toMatchObject({ first: 100 });
		expect(p.keep).toBeDefined();
	});

	it("exact filters stay on Saleor's cursor pagination", () => {
		const p = plan({ preparation: "retournee", par: "50" });
		expect(p.keep).toBeUndefined();
		expect(p.variables).toMatchObject({ first: 50 });
		expect(JSON.stringify(p.variables.where)).toContain("RETURNED");
		// « Expédiée » is narrowed (gift card purchases are FULFILLED too: « Carte émise »).
		expect(plan({ preparation: "expediee", par: "50" }).keep).toBeDefined();
		// « À préparer » is narrowed by Studio (orders refunded in full can read FULL).
		const ready = plan({ preparation: "a-preparer", par: "50" });
		expect(ready.keep).toBeDefined();
		expect(JSON.stringify(ready.variables.where)).toContain("FULL");
	});

	it("staff without finance access get no money views or refund filters", () => {
		expect(visibleViews(false)).toEqual([
			"a-chiffrer",
			"a-preparer",
			"pret-retrait",
			"expediees",
			"annulees",
			"cartes-cadeaux",
			"ecart-carte",
		]);
		const p = plan({ reglement: "a-rembourser", vue: "a-rembourser" }, false);
		expect(p.keep).toBeUndefined();
		expect(JSON.stringify(p.variables.where)).not.toMatch(/CANCELED|OVERCHARGED/);
		// « Réglée » is narrowed on the amount-free « refunded in full » flag only.
		expect(plan({ reglement: "attente" }, false).keep).toBeUndefined();
	});
});

describe("refund due amount (dashboard « À rembourser »)", () => {
	it("owes what is held on closed orders and the overpayment on open ones, nothing otherwise", () => {
		expect(refundDueAmount({ status: "CANCELED", chargeStatus: "FULL", money: m(3_000, 14_000) })).toBe(
			3_000,
		);
		expect(refundDueAmount({ status: "CANCELED", chargeStatus: "FULL", money: m(17_000, 0) })).toBe(17_000);
		expect(
			refundDueAmount({ status: "UNFULFILLED", chargeStatus: "OVERCHARGED", money: m(20_000, 0, 3_000) }),
		).toBe(3_000);
		expect(refundDueAmount({ status: "CANCELED", chargeStatus: "NONE", money: m(0, 17_000) })).toBe(0);
		expect(refundDueAmount({ status: "UNFULFILLED", chargeStatus: "FULL", money: m(17_000, 0) })).toBe(0);
		expect(refundDueAmount({ status: "UNFULFILLED", chargeStatus: "FULL", money: m(12_000, 5_000) })).toBe(0);
		// Without amounts (no finance access) nothing is ever reported.
		expect(refundDueAmount({ status: "CANCELED", chargeStatus: "FULL", money: null })).toBe(0);
	});
});

describe("refunded in full (never preparable)", () => {
	const fully = m(0, 17_000);
	it("an open order refunded in full reads Remboursée / Non préparée, even when Saleor says FULL", () => {
		expect(pay("UNFULFILLED", "FULL", fully)).toBe("remboursee");
		expect(fulfilmentStatusKey({ status: "UNFULFILLED", chargeStatus: "FULL", money: fully })).toBe(
			"non-preparee",
		);
		expect(fulfilmentStatusKey({ status: "UNCONFIRMED", chargeStatus: "FULL", money: fully })).toBe(
			"non-preparee",
		);
		expect(preparable({ status: "UNFULFILLED", chargeStatus: "FULL", money: fully })).toBe(false);
		// Refund after a partial shipment: the rest can no longer ship.
		expect(preparable({ status: "PARTIALLY_FULFILLED", chargeStatus: "FULL", money: fully })).toBe(false);
	});
	it("preparation staff get the same answer from the amount-free flag", () => {
		const input = { status: "UNFULFILLED", chargeStatus: "FULL", refundedInFull: true };
		expect(fulfilmentStatusKey(input)).toBe("non-preparee");
		expect(paymentStatusKey(input)).toBe("remboursee");
		expect(preparable(input)).toBe(false);
		expect(preparable({ ...input, refundedInFull: false })).toBe(true);
	});
	it("partial refunds and commercial gestures stay preparable while the rest is paid", () => {
		const partly = m(12_000, 5_000);
		expect(pay("UNFULFILLED", "FULL", partly)).toBe("partiellement-remboursee");
		expect(fulfilmentStatusKey({ status: "UNFULFILLED", chargeStatus: "FULL", money: partly })).toBe(
			"a-preparer",
		);
		expect(preparable({ status: "UNFULFILLED", chargeStatus: "FULL", money: partly })).toBe(true);
		// Partly refunded but Saleor no longer reads it fully paid: not preparable.
		expect(preparable({ status: "UNFULFILLED", chargeStatus: "PARTIAL", money: partly })).toBe(false);
	});
	it("derives the flag from Saleor's totals; a free order (nothing charged, nothing refunded) is not refunded", () => {
		expect(refundedInFullFrom({ amount: 0 }, { amount: 9_500 })).toBe(true);
		expect(refundedInFullFrom({ amount: 4_000 }, { amount: 5_500 })).toBe(false);
		expect(refundedInFullFrom({ amount: 0 }, { amount: 0 })).toBe(false);
	});
});

describe("preparation views exclude orders refunded in full", () => {
	const plan = (params: Record<string, string>, withMoney: boolean) =>
		planOrdersQuery(parseListParams(params), { channelId: "Q2g6MQ==", timeZone: "Africa/Dakar", withMoney });
	const refunded = { status: "UNFULFILLED", chargeStatus: "FULL", money: null, refundedInFull: true };
	const ready = { ...refunded, refundedInFull: false };
	for (const withMoney of [true, false]) {
		it(`« À préparer » quick view and filter (${withMoney ? "finance" : "preparation"} staff)`, () => {
			const view = plan({ vue: "a-preparer" }, withMoney);
			expect(view.keep?.(refunded)).toBe(false);
			expect(view.keep?.(ready)).toBe(true);
			const filter = plan({ preparation: "a-preparer" }, withMoney);
			expect(filter.keep?.(refunded)).toBe(false);
			expect(filter.keep?.(ready)).toBe(true);
			const notPrepared = plan({ preparation: "non-preparee" }, withMoney);
			expect(notPrepared.keep?.(refunded)).toBe(true);
			expect(notPrepared.keep?.(ready)).toBe(false);
		});
	}
	it("« Réglée » for preparation staff excludes orders refunded in full", () => {
		const settled = plan({ reglement: "reglee" }, false);
		expect(settled.keep?.(refunded)).toBe(false);
		expect(settled.keep?.(ready)).toBe(true);
	});
});
