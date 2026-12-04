import { describe, expect, it } from "vitest";
import { buildHistory } from "./history";
import { buildOrdersVariables, listHref, parseListParams } from "./list-query";
import { compareMoney, parseAmountInput } from "./money";
import {
	cancelEligibility,
	fulfilmentEligibility,
	normalizeReference,
	orderFinance,
	planFulfilment,
	refundStillDue,
	settlementContainer,
	settlementEligibility,
	validateRefund,
	validateSettlement,
	type FinanceInput,
	type TransactionInput,
} from "./settlement";

const XOF = (amount: number) => ({ amount, currency: "XOF" });
const tx = (
	id: string,
	method: string | null,
	charged: number,
	refunded = 0,
	createdAt = "2026-12-03T10:00:00Z",
): TransactionInput => ({
	id,
	name: "t",
	createdAt,
	chargedAmount: XOF(charged),
	refundedAmount: XOF(refunded),
	metadata: method ? [{ key: "murideen.settlement.method", value: method }] : [],
});
const order = (overrides: Partial<FinanceInput> = {}): FinanceInput => {
	const transactions = overrides.transactions ?? [];
	const charged = transactions.reduce((sum, t) => sum + t.chargedAmount.amount, 0);
	const total = overrides.total?.amount ?? 32_000;
	const granted = overrides.totalGrantedRefund?.amount ?? 0;
	return {
		status: "UNCONFIRMED",
		chargeStatus: charged === 0 ? "NONE" : charged < total - granted ? "PARTIAL" : "FULL",
		total: XOF(total),
		totalCharged: XOF(charged),
		totalBalance: XOF(charged - (total - granted)),
		totalGrantedRefund: XOF(granted),
		transactions,
		...overrides,
	};
};
const settle = (input: Partial<Parameters<typeof validateSettlement>[0]>, state = order()) =>
	validateSettlement(
		{ method: "wave", amount: 32_000, currency: "XOF", reference: "WV-ABC123", verified: true, ...input },
		state,
		["wave", "orange_money"],
	);

describe("amount input", () => {
	it("parses French input at the currency's precision", () => {
		expect(parseAmountInput("15 000", "XOF")).toBe(15000);
		expect(parseAmountInput("15000,5", "XOF")).toBeNull(); // XOF has no decimals
		expect(parseAmountInput("1 500,50", "USD")).toBe(1500.5);
		expect(parseAmountInput("-5", "XOF")).toBeNull();
		expect(parseAmountInput("1e3", "XOF")).toBeNull();
		expect(compareMoney(0.1 + 0.2, 0.3, "USD")).toBe(0);
	});
});

describe("settlement rules", () => {
	it("normalizes transaction references", () => {
		expect(normalizeReference(" wv-abc 123 ")).toBe("WV-ABC123");
		expect(normalizeReference("ab")).toBeNull();
		expect(normalizeReference("<script>")).toBeNull();
	});

	it("accepts a full payment and flags that it completes the order", () => {
		expect(settle({})).toEqual({
			ok: true,
			value: { method: "wave", amount: 32_000, reference: "WV-ABC123", completesPayment: true },
		});
	});

	it("supports partial and multiple payments against the live balance", () => {
		const first = settle({ amount: 10_000 });
		expect(first).toMatchObject({ ok: true, value: { completesPayment: false } });
		const afterFirst = order({ transactions: [tx("t1", "wave", 10_000)] });
		expect(orderFinance(afterFirst)).toMatchObject({ outstanding: 22_000, received: 10_000 });
		expect(settle({ amount: 22_000, method: "orange_money", reference: "OM-1" }, afterFirst)).toMatchObject({
			ok: true,
			value: { completesPayment: true },
		});
		expect(settle({ amount: 22_001 }, afterFirst)).toMatchObject({
			ok: false,
			errors: { amount: expect.stringMatching(/dépasse/) },
		});
	});

	it("rejects invalid amounts, currency mismatches, missing verification and unknown methods", () => {
		expect(settle({ amount: 0 })).toMatchObject({ ok: false, errors: { amount: expect.any(String) } });
		expect(settle({ amount: null })).toMatchObject({ ok: false, errors: { amount: expect.any(String) } });
		expect(settle({ currency: "USD" })).toMatchObject({
			ok: false,
			message: expect.stringMatching(/devise/),
		});
		expect(settle({ verified: false })).toMatchObject({
			ok: false,
			errors: { verified: expect.any(String) },
		});
		expect(settle({ method: "cash" })).toMatchObject({ ok: false, errors: { method: expect.any(String) } });
		expect(
			validateSettlement(
				{ method: "orange_money", amount: 1, currency: "XOF", reference: "OM-1234", verified: true },
				order(),
				["wave"],
			),
		).toMatchObject({ ok: false, errors: { method: expect.any(String) } });
	});

	it("refuses cancelled, expired and fully paid orders", () => {
		expect(settlementEligibility(order({ status: "CANCELED" }))).toMatchObject({
			ok: false,
			reason: expect.stringMatching(/annulée/),
		});
		expect(settlementEligibility(order({ status: "EXPIRED" }))).toMatchObject({ ok: false });
		expect(settlementEligibility(order({ status: "DRAFT" }))).toMatchObject({ ok: false });
		expect(settlementEligibility(order({ transactions: [tx("t1", "wave", 32_000)] }))).toMatchObject({
			ok: false,
			reason: expect.stringMatching(/entièrement/),
		});
	});

	it("keeps an overpayment visible without altering it", () => {
		const over = order({ chargeStatus: "OVERCHARGED", transactions: [tx("t1", "wave", 35_000)] });
		expect(orderFinance(over)).toMatchObject({ outstanding: 0, overpaid: 3_000 });
		expect(settlementEligibility(over).ok).toBe(false);
	});

	it("uses the oldest settlement container of a method (stable under concurrent creation)", () => {
		const transactions = [
			tx("late", "wave", 0, 0, "2026-12-03T10:00:01Z"),
			tx("om", "orange_money", 0),
			tx("early", "wave", 0, 0, "2026-12-03T10:00:00Z"),
			tx("other", null, 0),
		];
		expect(settlementContainer(transactions, "wave")?.id).toBe("early");
		expect(settlementContainer([], "wave")).toBeNull();
	});
});

describe("refund rules", () => {
	const paid = order({
		status: "UNFULFILLED",
		transactions: [tx("w", "wave", 20_000), tx("o", "orange_money", 12_000)],
	});
	const refund = (
		input: Partial<Parameters<typeof validateRefund>[0]>,
		state = paid,
		reasons: { id: string; title: string }[] | null = [{ id: "r1", title: "Article manquant" }],
	) =>
		validateRefund(
			{
				method: "wave",
				amount: 5_000,
				currency: "XOF",
				reference: "RF-0001",
				reason: "",
				reasonReferenceId: "r1",
				confirmed: true,
				...input,
			},
			state,
			{ reasons },
		);

	it("records partial refunds on the transaction of the same method", () => {
		expect(refund({})).toMatchObject({
			ok: true,
			value: { amount: 5_000, transaction: { id: "w" }, reasonReferenceId: "r1", reason: "Article manquant" },
		});
		expect(refund({ method: "orange_money" })).toMatchObject({
			ok: true,
			value: { transaction: { id: "o" } },
		});
	});

	it("never exceeds what is still held, and splits refunds no single payment covers", () => {
		expect(refund({ amount: 32_001 })).toMatchObject({
			ok: false,
			errors: { amount: expect.stringMatching(/dépasse/) },
		});
		expect(refund({ amount: 25_000 })).toMatchObject({
			ok: false,
			errors: { amount: expect.stringMatching(/plusieurs fois/) },
		});
		expect(refund({ amount: 15_000, method: "orange_money" })).toMatchObject({
			ok: true,
			value: { transaction: { id: "w" } },
		});
	});

	it("requires a reason, a Saleor reason when configured, a reference and the external refund confirmation", () => {
		// With Saleor reasons the note is optional and appended to the chosen reason.
		expect(refund({ reason: "colis abîmé" })).toMatchObject({
			ok: true,
			value: { reason: "Article manquant — colis abîmé" },
		});
		// Without Saleor reasons a written motive is required.
		expect(refund({ reason: "" }, paid, null)).toMatchObject({
			ok: false,
			errors: { reason: expect.any(String) },
		});
		expect(refund({ reasonReferenceId: "forged" })).toMatchObject({
			ok: false,
			errors: { reasonReferenceId: expect.any(String) },
		});
		expect(refund({ reasonReferenceId: "", reason: "Geste commercial" }, paid, null)).toMatchObject({
			ok: true,
			value: { reasonReferenceId: null },
		});
		expect(refund({ reference: "x" })).toMatchObject({
			ok: false,
			errors: { reference: expect.any(String) },
		});
		expect(refund({ confirmed: false })).toMatchObject({
			ok: false,
			errors: { confirmed: expect.any(String) },
		});
		expect(refund({}, order())).toMatchObject({ ok: false, message: expect.stringMatching(/Aucun montant/) });
	});

	it("flags cancelled orders that still hold money", () => {
		expect(refundStillDue({ ...paid, status: "CANCELED" })).toBe(32_000);
		expect(refundStillDue(paid)).toBe(0);
		expect(refundStillDue(order({ status: "CANCELED" }))).toBe(0);
	});
});

describe("lifecycle rules", () => {
	it("prepares only fully paid, confirmed orders", () => {
		expect(
			fulfilmentEligibility({ status: "UNFULFILLED", chargeStatus: "FULL", refundedInFull: false }).ok,
		).toBe(true);
		expect(
			fulfilmentEligibility({
				status: "PARTIALLY_FULFILLED",
				chargeStatus: "OVERCHARGED",
				refundedInFull: false,
			}).ok,
		).toBe(true);
		expect(
			fulfilmentEligibility({ status: "UNFULFILLED", chargeStatus: "PARTIAL", refundedInFull: false }),
		).toMatchObject({
			ok: false,
			reason: expect.stringMatching(/entièrement réglée/),
		});
		expect(
			fulfilmentEligibility({ status: "UNCONFIRMED", chargeStatus: "FULL", refundedInFull: false }),
		).toMatchObject({
			ok: false,
			reason: expect.stringMatching(/Confirmez/),
		});
		expect(
			fulfilmentEligibility({ status: "CANCELED", chargeStatus: "FULL", refundedInFull: false }).ok,
		).toBe(false);
	});

	it("never prepares or ships an order refunded in full, even when Saleor reads it FULL", () => {
		for (const status of ["UNFULFILLED", "PARTIALLY_FULFILLED", "UNCONFIRMED"]) {
			expect(fulfilmentEligibility({ status, chargeStatus: "FULL", refundedInFull: true })).toMatchObject({
				ok: false,
				reason: expect.stringMatching(/entièrement remboursée/),
			});
		}
	});

	it("cancels only orders with nothing shipped", () => {
		expect(cancelEligibility({ status: "UNFULFILLED", fulfillments: [] }).ok).toBe(true);
		expect(cancelEligibility({ status: "UNFULFILLED", fulfillments: [{ status: "CANCELED" }] }).ok).toBe(
			true,
		);
		expect(
			cancelEligibility({ status: "PARTIALLY_FULFILLED", fulfillments: [{ status: "FULFILLED" }] }).ok,
		).toBe(false);
		expect(cancelEligibility({ status: "CANCELED", fulfillments: [] }).ok).toBe(false);
	});

	it("plans fulfilment from allocations, keeps the remainder and refuses over-shipping", () => {
		const lines = [
			{
				id: "l1",
				quantityToFulfill: 3,
				allocations: [
					{ quantity: 2, warehouse: { id: "w1" } },
					{ quantity: 1, warehouse: { id: "w2" } },
				],
				stocks: [],
			},
			{
				id: "l2",
				quantityToFulfill: 2,
				allocations: [],
				stocks: [
					{ quantity: 5, quantityAllocated: 4, warehouse: { id: "w1" } },
					{ quantity: 9, quantityAllocated: 0, warehouse: { id: "w3" } },
					{ quantity: 99, quantityAllocated: 0, warehouse: { id: "elsewhere" } },
				],
			},
		];
		const channel = new Set(["w1", "w2", "w3"]);
		expect(planFulfilment(lines, { l1: 2 }, channel)).toEqual({
			ok: true,
			plan: [{ orderLineId: "l1", stocks: [{ warehouse: "w1", quantity: 2 }] }],
		});
		expect(planFulfilment(lines, { l1: 3, l2: 1 }, channel)).toEqual({
			ok: true,
			plan: [
				{
					orderLineId: "l1",
					stocks: [
						{ warehouse: "w1", quantity: 2 },
						{ warehouse: "w2", quantity: 1 },
					],
				},
				{ orderLineId: "l2", stocks: [{ warehouse: "w3", quantity: 1 }] },
			],
		});
		expect(planFulfilment(lines, { l1: 4 }, channel)).toMatchObject({
			ok: false,
			message: expect.stringMatching(/dépasse/),
		});
		expect(planFulfilment(lines, { l1: 0 }, channel)).toMatchObject({ ok: false });
		expect(planFulfilment(lines, { other: 1 }, channel)).toMatchObject({ ok: false });
		expect(planFulfilment(lines, { l1: 1.5 }, channel)).toMatchObject({ ok: false });
	});
});

describe("orders list query", () => {
	it("keeps only known filters and builds channel-scoped Saleor variables", () => {
		const params = parseListParams({
			q: " 41 ",
			vue: "attente",
			reglement: "partiel",
			methode: "wave",
			du: "2026-12-01",
			au: "2026-12-03",
			evil: "x",
			preparation: "<x>",
		});
		expect(params).toEqual({
			q: "41",
			vue: "attente",
			reglement: "partiel",
			methode: "wave",
			du: "2026-12-01",
			au: "2026-12-03",
		});
		const variables = buildOrdersVariables(params, {
			channelId: "C1",
			timeZone: "Africa/Dakar",
			withMoney: true,
		});
		// « En attente » is computed by Studio (candidates first, then paginated): 100 per batch.
		expect(variables).toMatchObject({ search: "41", first: 100, withMoney: true });
		expect(variables.where.AND).toEqual(
			expect.arrayContaining([
				{ channelId: { eq: "C1" } },
				{ chargeStatus: { eq: "PARTIAL" } },
				{ transactions: [{ metadata: { key: "murideen.settlement.method", value: { eq: "wave" } } }] },
				{ createdAt: { gte: "2026-12-01T00:00:00.000Z", lt: "2026-12-04T00:00:00.000Z" } },
			]),
		);
	});

	it("never filters on payment details for staff who cannot see them", () => {
		const variables = buildOrdersVariables(parseListParams({ methode: "wave" }), {
			channelId: "C1",
			timeZone: "Africa/Dakar",
			withMoney: false,
		});
		expect(JSON.stringify(variables)).not.toContain("murideen.settlement.method");
		expect(variables.withMoney).toBe(false);
	});

	it("paginates with cursors and resets pagination when filters change", () => {
		expect(
			buildOrdersVariables(parseListParams({ avant: "abc" }), {
				channelId: "C1",
				timeZone: "UTC",
				withMoney: false,
			}),
		).toMatchObject({ last: 20, before: "abc" });
		expect(listHref({ vue: "attente", apres: "abc" }, { reglement: "reglee" })).toBe(
			"/commandes?vue=attente&reglement=reglee",
		);
	});
});

describe("history", () => {
	it("hides Saleor's automatic CONFIRMED event logged at placement, keeps real confirmations", () => {
		const titles = buildHistory(
			[
				{ id: "e1", date: "2026-12-03T10:00:00Z", type: "PLACED" },
				{ id: "e2", date: "2026-12-03T10:00:01Z", type: "CONFIRMED" },
				{ id: "e3", date: "2026-12-03T12:00:00Z", type: "CONFIRMED", user: { firstName: "Awa" } },
			],
			[],
		).map((entry) => entry.title);
		expect(titles).toEqual(["Commande confirmée", "Commande passée"]);
	});

	it("merges order and payment events, newest first, with staff names", () => {
		const history = buildHistory(
			[
				{ id: "e1", date: "2026-12-03T10:00:00Z", type: "PLACED" },
				{
					id: "e2",
					date: "2026-12-03T12:00:00Z",
					type: "FULFILLMENT_FULFILLED_ITEMS",
					user: { firstName: "Awa", lastName: "Ndiaye" },
					fulfilledItems: [{ quantity: 2, orderLine: { productName: "Hoodie" } }],
				},
				{ id: "e3", date: "2026-12-03T12:01:00Z", type: "EMAIL_SENT", emailType: "FULFILLMENT_CONFIRMATION" },
				{ id: "e4", date: "2026-12-03T12:02:00Z", type: "TRANSACTION_EVENT" },
			],
			[
				{
					id: "p1",
					type: "CHARGE_SUCCESS",
					createdAt: "2026-12-03T11:00:00Z",
					pspReference: "WV-1",
					message: "",
					amount: XOF(32_000),
					method: "Wave",
					createdBy: { email: "caisse@example.com" },
				},
			],
		);
		expect(history.map((entry) => entry.title)).toEqual([
			"E-mail envoyé : Commande expédiée",
			"Articles expédiés",
			expect.stringMatching(/^Règlement reçu : 32\s000\sF\sCFA · Wave$/),
			"Commande passée",
		]);
		expect(history[1]).toMatchObject({ actor: "Awa Ndiaye", detail: "2 × Hoodie" });
		expect(history[2]).toMatchObject({ actor: "caisse@example.com", detail: "Réf. WV-1" });
	});
});

describe("list filters (manual review fixes)", () => {
	it("reads JJ/MM/AAAA dates, keeps ISO links working and reports impossible dates", async () => {
		const { parseDateInput, formatDateInput } = await import("./list-query");
		expect(parseDateInput("02/12/2026")).toBe("2026-12-02");
		expect(parseDateInput("2/12/2026")).toBe("2026-12-02");
		expect(parseDateInput("2026-12-02")).toBe("2026-12-02");
		expect(parseDateInput("31/02/2026")).toBeNull();
		expect(parseDateInput("demain")).toBeNull();
		expect(parseDateInput("")).toBeUndefined();
		expect(formatDateInput("2026-12-02")).toBe("02/12/2026");
		expect(formatDateInput(undefined)).toBe("");
		expect(parseListParams({ du: "31/02/2026" })).toMatchObject({ du: undefined, dateError: "du" });
		expect(parseListParams({})).toMatchObject({ du: undefined, au: undefined, dateError: undefined });
	});

	it("supports 20/50/100 per page and a page number that never leaks into Saleor", () => {
		const params = parseListParams({ par: "50", page: "3", apres: "abc" });
		expect(params).toMatchObject({ par: 50, page: 3 });
		const variables = buildOrdersVariables(params, { channelId: "C1", timeZone: "UTC", withMoney: false });
		expect(variables).toMatchObject({ first: 50, after: "abc" });
		expect(JSON.stringify(variables)).not.toContain('"page"');
		expect(parseListParams({ par: "7" }).par).toBeUndefined();
		// Changing a filter goes back to page 1.
		expect(listHref(params, { reglement: "reglee" })).toBe("/commandes?reglement=reglee&par=50");
	});
});
