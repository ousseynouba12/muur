import { beforeEach, describe, expect, it, vi } from "vitest";
import { testEnv } from "@studio/test/fixtures";

vi.mock("server-only", () => ({}));
vi.mock("@studio/lib/env", () => ({ getStudioEnv: () => env }));
vi.mock("react", async (original) => ({
	...(await original<typeof import("react")>()),
	cache: <T>(fn: T) => fn,
}));
let env = { ...testEnv };

const { recordSettlement, recordRefund, fulfilOrder, cancelOrder, PAYMENT_CONFIRMATION_CLAIM_KEY } =
	await import("./operations");
const { readOrder } = await import("@studio/lib/services/order");

/** Minimal in-memory Saleor: one XOF order, Saleor's per-reference de-duplication. */
function fakeSaleor(initial: { status?: string; total?: number; channelId?: string } = {}) {
	const total = initial.total ?? 32_000;
	type Tx = {
		id: string;
		createdAt: string;
		charged: number;
		refunded: number;
		metadata: { key: string; value: string }[];
		events: { type: string; psp: string; amount: number }[];
	};
	const state = {
		status: initial.status ?? "UNCONFIRMED",
		transactions: [] as Tx[],
		granted: [] as { reason: string; amount: number }[],
		privateMeta: {} as Record<string, string>,
		events: [] as { type: string; emailType?: string }[],
		calls: [] as string[],
		failNext: null as string | null,
		/** Apply the mutation, then lose Saleor's answer (timeout after commit). */
		loseAnswerOf: null as string | null,
		/** Fail every call with this name (Saleor unreachable). */
		down: null as string | null,
		publicMeta: {} as Record<string, string>,
	};
	const charged = () => state.transactions.reduce((s, t) => s + t.charged, 0);
	const grantedTotal = () => state.granted.reduce((s, g) => s + g.amount, 0);
	const chargeStatus = () => {
		const due = total - grantedTotal();
		const c = charged();
		return c === due ? "FULL" : c <= 0 ? "NONE" : c < due ? "PARTIAL" : "OVERCHARGED";
	};
	const money = (amount: number) => ({ amount, currency: "XOF" });
	const orderNode = (withMoney: boolean) => ({
		id: "O1",
		number: "41",
		created: "2026-12-03T10:00:00Z",
		status: state.status,
		chargeStatus: chargeStatus(),
		channel: {
			id: initial.channelId ?? "C1",
			slug: "boutique",
			currencyCode: "XOF",
			orderSettings: { automaticallyConfirmAllNewOrders: true },
		},
		paymentClaim: state.privateMeta[PAYMENT_CONFIRMATION_CLAIM_KEY] ?? null,
		events: state.events,
		fulfillments: [],
		lines: [
			{
				id: "L1",
				productName: "Hoodie",
				quantity: 2,
				quantityFulfilled: 0,
				quantityToFulfill: 2,
				allocations: [{ quantity: 2, warehouse: { id: "W1" } }],
				variant: { stocks: [] },
			},
		],
		...(withMoney
			? {
					total: { gross: money(total) },
					totalCharged: money(charged()),
					totalBalance: money(charged() - (total - grantedTotal())),
					totalGrantedRefund: money(grantedTotal()),
					grantedRefunds: state.granted.map((g) => ({ reason: g.reason, amount: money(g.amount) })),
					transactions: state.transactions.map((t) => ({
						id: t.id,
						name: "t",
						createdAt: t.createdAt,
						chargedAmount: money(t.charged),
						refundedAmount: money(t.refunded),
						metadata: t.metadata,
						events: [],
					})),
				}
			: {}),
	});
	const handlers: Record<string, (v: Record<string, any>) => unknown> = {
		DashboardChannel: () => ({
			channel: {
				id: "C1",
				slug: "boutique",
				currencyCode: "XOF",
				warehouses: [{ id: "W1", name: "Dakar" }],
				settlement: {
					"murideen.settlement.wave.enabled": "true",
					"murideen.settlement.wave.phone": "221770000001",
					"murideen.settlement.wave.holder": "TEST",
					"murideen.settlement.orange_money.enabled": "true",
					"murideen.settlement.orange_money.phone": "221780000002",
					"murideen.settlement.orange_money.holder": "TEST",
				},
			},
		}),
		OrderDetail: (v) => ({ orders: { edges: [{ node: orderNode(v.withMoney) }] } }),
		OrderSettlementLookup: () => ({ orders: { edges: [] } }),
		RefundReasons: () => ({ refundSettings: { reasonReferenceType: null } }),
		StudioOrderConfirm: () => {
			state.status = "UNFULFILLED";
			return { orderConfirm: { errors: [] } };
		},
		StudioOrderCancel: () => {
			state.status = "CANCELED";
			return { orderCancel: { errors: [] } };
		},
		StudioOrderFulfill: (v) => ({ orderFulfill: { errors: [], input: v.input } }),
		StudioSettlementTransactionCreate: (v) => {
			state.transactions.push({
				id: `T${state.transactions.length + 1}`,
				createdAt: `2026-12-03T10:00:0${state.transactions.length}Z`,
				charged: 0,
				refunded: 0,
				metadata: [...v.transaction.metadata],
				events: [],
			});
			return { transactionCreate: { errors: [] } };
		},
		StudioTransactionEventReport: (v) => {
			const tx = state.transactions.find((t) => t.id === v.transactionId)!;
			const existing = tx.events.find((e) => e.psp === v.pspReference && e.type === v.type);
			if (existing && existing.amount !== v.amount)
				return {
					transactionEventReport: { alreadyProcessed: false, errors: [{ code: "INCORRECT_DETAILS" }] },
				};
			if (existing) return { transactionEventReport: { alreadyProcessed: true, errors: [] } };
			tx.events.push({ type: v.type, psp: v.pspReference, amount: v.amount });
			for (const m of v.metadata ?? []) tx.metadata.push(m);
			if (v.type === "CHARGE_SUCCESS") tx.charged += v.amount;
			if (v.type === "REFUND_SUCCESS") {
				tx.charged -= v.amount;
				tx.refunded += v.amount;
			}
			return { transactionEventReport: { alreadyProcessed: false, errors: [] } };
		},
		StudioOrderGrantRefundCreate: (v) => {
			state.granted.push({ reason: v.input.reason, amount: v.input.amount });
			return { orderGrantRefundCreate: { errors: [] } };
		},
		StudioOrderMetadataUpdate: (v) => {
			for (const m of v.input) state.publicMeta[m.key] = m.value;
			return { updateMetadata: { errors: [] } };
		},
		StudioOrderPrivateMetadataUpdate: (v) => {
			for (const m of v.input) state.privateMeta[m.key] = m.value;
			return { updatePrivateMetadata: { errors: [] } };
		},
		StudioOrderPrivateMetadataDelete: (v) => {
			for (const key of v.keys) delete state.privateMeta[key];
			return { deletePrivateMetadata: { errors: [] } };
		},
	};
	const saleor = vi.fn(
		async (document: { toString(): string }, options?: { variables?: Record<string, unknown> }) => {
			const name = /(?:query|mutation) (\w+)/.exec(document.toString())?.[1] ?? "?";
			state.calls.push(name);
			if (state.failNext === name || state.down === name) {
				state.failNext = null;
				return { ok: false, error: { kind: "network", message: "down" } };
			}
			const handler = handlers[name];
			if (!handler) throw new Error(`unexpected ${name}`);
			const data = handler(options?.variables ?? {});
			if (state.loseAnswerOf === name) {
				state.loseAnswerOf = null;
				return { ok: false, error: { kind: "network", message: "timeout" } };
			}
			return { ok: true, data };
		},
	);
	return { state, saleor, chargeStatus };
}

function sessionWith(capabilities: string[], saleor: ReturnType<typeof fakeSaleor>["saleor"]) {
	return {
		identity: { id: "VXNlcjox" },
		can: (c: string) =>
			capabilities.includes(c) ? { allowed: true } : { allowed: false, reason: "missing_role" },
		saleor,
	} as never;
}
const CASHIER = [
	"orders.view",
	"finance.view",
	"orders.confirmPayment",
	"orders.refund",
	"orders.cancel",
	"orders.fulfill",
];
const settlement = (input: Partial<Parameters<typeof recordSettlement>[2]> = {}) => ({
	method: "wave",
	amount: 32_000,
	currency: "XOF",
	reference: "WV-1001",
	verified: true,
	...input,
});

describe("recordSettlement", () => {
	beforeEach(() => {
		env = { ...testEnv };
		vi.spyOn(console, "info").mockImplementation(() => undefined);
	});

	it("records partial then final payments natively, confirming the order first", async () => {
		const saleor = fakeSaleor();
		const session = sessionWith(CASHIER, saleor.saleor);
		expect(await recordSettlement(session, 41, settlement({ amount: 10_000 }))).toMatchObject({
			ok: true,
			message: expect.stringMatching(/Reste à régler/),
		});
		expect(saleor.state.status).toBe("UNFULFILLED"); // confirmed explicitly → "Commande confirmée" e-mail
		expect(saleor.chargeStatus()).toBe("PARTIAL");
		expect(saleor.state.privateMeta[PAYMENT_CONFIRMATION_CLAIM_KEY]).toBeUndefined(); // partial: no claim
		expect(
			await recordSettlement(
				session,
				41,
				settlement({ amount: 22_000, method: "orange_money", reference: "OM-2002" }),
			),
		).toMatchObject({ ok: true, message: expect.stringMatching(/entièrement réglée/) });
		expect(saleor.chargeStatus()).toBe("FULL");
		expect(saleor.state.transactions.map((t) => t.metadata[0]?.value)).toEqual(["wave", "orange_money"]);
		// Full payment: the storefront webhook is told not to send a second e-mail.
		expect(JSON.parse(saleor.state.privateMeta[PAYMENT_CONFIRMATION_CLAIM_KEY]!)).toMatchObject({
			via: "studio_settlement",
		});
		expect(saleor.state.calls.filter((c) => c === "StudioOrderConfirm")).toHaveLength(1);
	});

	it("never records the same reference twice (same order, any method, or replay)", async () => {
		const saleor = fakeSaleor();
		const session = sessionWith(CASHIER, saleor.saleor);
		await recordSettlement(session, 41, settlement({ amount: 10_000 }));
		expect(await recordSettlement(session, 41, settlement({ amount: 10_000 }))).toMatchObject({
			ok: false,
			fieldErrors: { reference: expect.any(String) },
		});
		expect(
			await recordSettlement(
				session,
				41,
				settlement({ amount: 5_000, method: "orange_money", reference: "wv-1001" }),
			),
		).toMatchObject({ ok: false });
		expect(saleor.chargeStatus()).toBe("PARTIAL");
		expect(saleor.state.transactions[0]?.charged).toBe(10_000);
	});

	it("serializes concurrent submissions: two identical requests charge once", async () => {
		const saleor = fakeSaleor();
		const session = sessionWith(CASHIER, saleor.saleor);
		const results = await Promise.all([
			recordSettlement(session, 41, settlement()),
			recordSettlement(session, 41, settlement()),
		]);
		expect(results.filter((r) => r.ok)).toHaveLength(1);
		expect(saleor.state.transactions).toHaveLength(1);
		expect(saleor.state.transactions[0]?.charged).toBe(32_000);
	});

	it("refuses references already used on another order", async () => {
		const saleor = fakeSaleor();
		saleor.saleor.mockImplementationOnce(saleor.saleor.getMockImplementation()!);
		const original = saleor.saleor.getMockImplementation()!;
		saleor.saleor.mockImplementation(async (document, options) =>
			/OrderSettlementLookup/.test(document.toString())
				? { ok: true, data: { orders: { edges: [{ node: { id: "O9", number: "37" } }] } } }
				: original(document, options),
		);
		expect(await recordSettlement(sessionWith(CASHIER, saleor.saleor), 41, settlement())).toMatchObject({
			ok: false,
			message: expect.stringMatching(/n° 37/),
		});
		expect(saleor.state.transactions).toHaveLength(0);
	});

	it("rejects excessive amounts, cancelled orders and preparation staff without touching Saleor's money", async () => {
		const saleor = fakeSaleor();
		expect(
			await recordSettlement(sessionWith(CASHIER, saleor.saleor), 41, settlement({ amount: 40_000 })),
		).toMatchObject({ ok: false, fieldErrors: { amount: expect.any(String) } });
		const cancelled = fakeSaleor({ status: "CANCELED" });
		expect(await recordSettlement(sessionWith(CASHIER, cancelled.saleor), 41, settlement())).toMatchObject({
			ok: false,
			message: expect.stringMatching(/annulée/),
		});
		const prep = fakeSaleor();
		expect(
			await recordSettlement(sessionWith(["orders.view", "orders.fulfill"], prep.saleor), 41, settlement()),
		).toMatchObject({ ok: false });
		for (const fake of [saleor, cancelled, prep])
			expect(fake.state.calls).not.toContain("StudioTransactionEventReport");
	});

	it("releases the e-mail claim when Saleor refuses the payment, keeps it when the outcome is unknown", async () => {
		const refused = fakeSaleor({ status: "UNFULFILLED" });
		const session = sessionWith(CASHIER, refused.saleor);
		await recordSettlement(session, 41, settlement({ amount: 1_000, reference: "WV-A" }));
		const impl = refused.saleor.getMockImplementation()!;
		refused.saleor.mockImplementation(async (document, options) =>
			/StudioTransactionEventReport/.test(document.toString())
				? {
						ok: true,
						data: { transactionEventReport: { alreadyProcessed: false, errors: [{ code: "INVALID" }] } },
					}
				: impl(document, options),
		);
		expect(
			await recordSettlement(session, 41, settlement({ amount: 31_000, reference: "WV-B" })),
		).toMatchObject({ ok: false });
		expect(refused.state.privateMeta[PAYMENT_CONFIRMATION_CLAIM_KEY]).toBeUndefined();

		// Timeout and the payment did not land: Studio checks, releases the claim, says so.
		const lost = fakeSaleor({ status: "UNFULFILLED" });
		lost.state.failNext = "StudioTransactionEventReport";
		expect(await recordSettlement(sessionWith(CASHIER, lost.saleor), 41, settlement())).toMatchObject({
			ok: false,
			message: expect.stringMatching(/n'a pas été enregistré/),
		});
		expect(lost.state.privateMeta[PAYMENT_CONFIRMATION_CLAIM_KEY]).toBeUndefined();
		expect(lost.chargeStatus()).toBe("NONE");

		// Timeout after Saleor applied it: reported as recorded, claim kept (one e-mail).
		const applied = fakeSaleor({ status: "UNFULFILLED" });
		applied.state.loseAnswerOf = "StudioTransactionEventReport";
		expect(await recordSettlement(sessionWith(CASHIER, applied.saleor), 41, settlement())).toMatchObject({
			ok: true,
		});
		expect(applied.chargeStatus()).toBe("FULL");
		expect(applied.state.privateMeta[PAYMENT_CONFIRMATION_CLAIM_KEY]).toBeDefined();

		// Saleor unreachable even for the check: unknown, claim kept, merchant asked to reload…
		const unknown = fakeSaleor({ status: "UNFULFILLED" });
		const session2 = sessionWith(CASHIER, unknown.saleor);
		unknown.state.failNext = "StudioTransactionEventReport";
		const impl2 = unknown.saleor.getMockImplementation()!;
		let reads = 0;
		unknown.saleor.mockImplementation(async (document, options) => {
			if (
				/query OrderDetail/.test(document.toString()) &&
				unknown.state.calls.includes("StudioTransactionEventReport") &&
				reads++ === 0
			) {
				unknown.state.calls.push("OrderDetail");
				return { ok: false, error: { kind: "network", message: "down" } };
			}
			return impl2(document, options);
		});
		expect(await recordSettlement(session2, 41, settlement())).toMatchObject({
			ok: false,
			message: expect.stringMatching(/Rechargez/),
		});
		expect(unknown.state.privateMeta[PAYMENT_CONFIRMATION_CLAIM_KEY]).toBeDefined();
		// …and the next partial settlement removes that stale claim (payment never landed).
		expect(
			await recordSettlement(session2, 41, settlement({ amount: 1_000, reference: "WV-NEXT" })),
		).toMatchObject({ ok: true });
		expect(unknown.state.privateMeta[PAYMENT_CONFIRMATION_CLAIM_KEY]).toBeUndefined();
	});
});

describe("recordRefund", () => {
	beforeEach(() => {
		env = { ...testEnv };
	});
	const refund = (input: Partial<Parameters<typeof recordRefund>[2]> = {}) => ({
		method: "wave",
		amount: 5_000,
		currency: "XOF",
		reference: "RF-1",
		reason: "Article manquant",
		reasonReferenceId: "",
		confirmed: true,
		...input,
	});

	it("grants then records the refund once, keeping the order settled", async () => {
		const saleor = fakeSaleor({ status: "UNFULFILLED" });
		const session = sessionWith(CASHIER, saleor.saleor);
		await recordSettlement(session, 41, settlement());
		expect(await recordRefund(session, 41, refund())).toMatchObject({
			ok: true,
			message: expect.stringMatching(/Aucun article n'a été remis en stock/),
		});
		expect(saleor.state.granted).toEqual([{ reason: "Article manquant [réf. RF-1]", amount: 5_000 }]);
		expect(saleor.state.transactions[0]).toMatchObject({ charged: 27_000, refunded: 5_000 });
		expect(saleor.chargeStatus()).toBe("FULL"); // the granted refund lowered what is due
		expect(await recordRefund(session, 41, refund())).toMatchObject({
			ok: true,
			message: expect.stringMatching(/déjà enregistré/),
		});
		expect(saleor.state.granted).toHaveLength(1);
		expect(await recordRefund(session, 41, refund({ amount: 30_000, reference: "RF-2" }))).toMatchObject({
			ok: false,
			fieldErrors: { amount: expect.any(String) },
		});
	});

	it("stays disabled until the French refund e-mail is installed", async () => {
		env = { ...testEnv, refundsEnabled: false };
		const saleor = fakeSaleor({ status: "UNFULFILLED" });
		expect(await recordRefund(sessionWith(CASHIER, saleor.saleor), 41, refund())).toMatchObject({
			ok: false,
			message: expect.stringMatching(/pas encore activé/),
		});
		expect(saleor.state.calls).toEqual([]);
	});
});

describe("cancel and fulfil", () => {
	it("labels the cancellation e-mail with what was paid, and nothing when unpaid", async () => {
		const unpaid = fakeSaleor({ status: "UNFULFILLED" });
		await cancelOrder(sessionWith(CASHIER, unpaid.saleor), 41);
		expect(unpaid.state.publicMeta).toMatchObject({
			murideen_cancel_paid_label: "",
			murideen_cancel_paid_partial: "",
		});
		const partial = fakeSaleor({ status: "UNFULFILLED" });
		const session = sessionWith(CASHIER, partial.saleor);
		await recordSettlement(session, 41, settlement({ amount: 10_000 }));
		await cancelOrder(session, 41);
		expect(partial.state.publicMeta.murideen_cancel_paid_label).toMatch(/^10\s000\sF\sCFA$/);
		expect(partial.state.publicMeta.murideen_cancel_paid_partial).toBe("true");
	});

	it("cancellation never claims a refund happened", async () => {
		const saleor = fakeSaleor({ status: "UNFULFILLED" });
		const session = sessionWith(CASHIER, saleor.saleor);
		await recordSettlement(session, 41, settlement({ amount: 10_000 }));
		expect(await cancelOrder(session, 41)).toMatchObject({
			ok: true,
			message: expect.stringMatching(/Aucun remboursement n'a été fait/),
		});
		expect(saleor.state.transactions[0]?.refunded).toBe(0);
	});

	it("refuses to fulfil an order that is not fully paid", async () => {
		const saleor = fakeSaleor({ status: "UNFULFILLED" });
		const result = await fulfilOrder(sessionWith(["orders.view", "orders.fulfill"], saleor.saleor), 41, {
			lines: { L1: 1 },
			trackingNumber: "",
			notifyCustomer: true,
			requestId: null,
		});
		expect(result).toMatchObject({ ok: false, message: expect.stringMatching(/entièrement réglée/) });
		expect(saleor.state.calls).not.toContain("StudioOrderFulfill");
	});

	it("replays a repeated fulfilment request instead of shipping twice", async () => {
		const saleor = fakeSaleor({ status: "UNFULFILLED" });
		await recordSettlement(sessionWith(CASHIER, saleor.saleor), 41, settlement());
		const session = sessionWith(["orders.view", "orders.fulfill"], saleor.saleor);
		const input = {
			lines: { L1: 1 },
			trackingNumber: "TRK1",
			notifyCustomer: true,
			requestId: "req-0123456789abcdef",
		};
		expect(await fulfilOrder(session, 41, input)).toMatchObject({ ok: true });
		expect(await fulfilOrder(session, 41, input)).toMatchObject({ ok: true });
		expect(saleor.state.calls.filter((c) => c === "StudioOrderFulfill")).toHaveLength(1);
	});
});

describe("financial data for preparation staff", () => {
	it("is never requested from Saleor", async () => {
		const saleor = fakeSaleor();
		const result = await readOrder(sessionWith(["orders.view", "orders.fulfill"], saleor.saleor), 41);
		expect(result).toMatchObject({ status: "ok", data: { withMoney: false } });
		const call = saleor.saleor.mock.calls.find(([document]) => /query OrderDetail/.test(document.toString()));
		expect(call?.[1]).toMatchObject({ variables: { withMoney: false } });
		expect(JSON.stringify(result)).not.toMatch(/totalCharged|totalBalance|"total"/);
	});

	it("does not find orders of another channel", async () => {
		const saleor = fakeSaleor({ channelId: "C-OTHER" });
		expect(await readOrder(sessionWith(CASHIER, saleor.saleor), 41)).toEqual({ status: "ok", data: null });
	});
});
