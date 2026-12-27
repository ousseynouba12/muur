import { beforeEach, describe, expect, it, vi } from "vitest";
import { testEnv } from "@studio/test/fixtures";

vi.mock("server-only", () => ({}));
vi.mock("@studio/lib/env", () => ({ getStudioEnv: () => env }));
vi.mock("react", async (original) => ({
	...(await original<typeof import("react")>()),
	cache: <T>(fn: T) => fn,
}));
let env = { ...testEnv };

const {
	recordSettlement,
	recordRefund,
	fulfilOrder,
	cancelOrder,
	acceptDeliveryArea,
	confirmOrder,
	markOrderReadyForPickup,
	resendOrderNotification,
	recordGapPayment,
	acceptGapLoss,
	recordGapRefund,
} = await import("./operations");
const { readOrder } = await import("@studio/lib/services/order");

/** Minimal in-memory Saleor: one XOF order, Saleor's per-reference de-duplication. */
function fakeSaleor(
	initial: {
		status?: string;
		total?: number;
		channelId?: string;
		/** « Livraison »: channel areas, and the order's method and address city. */
		delivery?: { settings: string; methodId: string; city: string };
		/** « Tarif sur devis »: Saleor's delivery fee on the order and the storefront flag. */
		quote?: { fee: number; flag?: string; detached?: boolean };
		/** Customer e-mail (notifications are sent only when the order has one). */
		email?: string;
		/** Pickup order (Saleor click & collect on warehouse W1). */
		pickup?: boolean;
		/** Channel setting « confirm new orders automatically » (default on, as on MURIDEEN's channels). */
		autoConfirm?: boolean;
		/** Gift card on the order: value Saleor counts, and what the card was debited for. */
		giftCard?: { counted: number; debited: number; totalsUnreadable?: boolean };
	} = {},
) {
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
		/** externalNotificationTrigger calls: e-mail type and its extra payload. */
		notifications: [] as { type: string; extra: Record<string, string> }[],
		/** Refuse the next notification trigger (Saleor answers with an error). */
		refuseNotify: false,
		quantityFulfilled: 0,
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
			orderSettings: { automaticallyConfirmAllNewOrders: initial.autoConfirm ?? true },
		},
		partialNotices: state.privateMeta["murideen.notifications.partial_payments"] ?? null,
		pickupReady: state.privateMeta["murideen.pickup.ready"] ?? null,
		notificationResends: state.privateMeta["murideen.notifications.resends"] ?? null,
		userEmail: initial.email ?? null,
		collectionPointName: initial.pickup ? "Atelier" : null,
		metadata: Object.entries(state.publicMeta).map(([key, value]) => ({ key, value })),
		deliveryMethod: initial.pickup
			? { __typename: "Warehouse", id: "W1", name: "Atelier" }
			: initial.delivery
				? { __typename: "ShippingMethod", id: initial.delivery.methodId, name: "Dakar centre" }
				: null,
		shippingAddress: initial.delivery ? { city: initial.delivery.city } : null,
		deliveryReview: state.privateMeta["murideen.delivery.review"] ?? null,
		events: state.events,
		...(initial.giftCard
			? {
					gapSubtotal: { gross: money(total + initial.giftCard.counted) },
					gapShipping: { gross: money(0) },
					gapTotal: initial.giftCard.totalsUnreadable ? null : { gross: money(total) },
					gapCards: [
						{
							id: "G1",
							events: [
								{
									type: "USED_IN_ORDER",
									orderId: "O1",
									balance: {
										oldCurrentBalance: money(initial.giftCard.debited),
										currentBalance: money(0),
									},
								},
							],
						},
					],
				}
			: { gapCards: [] }),
		giftCardDiscrepancy: state.privateMeta["murideen.giftcards.discrepancy"] ?? null,
		fulfillments: [],
		lines: [
			{
				id: "L1",
				productName: "Hoodie",
				quantity: 2,
				quantityFulfilled: state.quantityFulfilled,
				quantityToFulfill: 2 - state.quantityFulfilled,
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
		OrderGapReferenceLookup: (v) => ({
			orders: { edges: v.key in state.publicMeta ? [{ node: { id: "O1", number: "41" } }] : [] },
		}),
		StudioOrderMetadataDelete: (v) => {
			for (const key of v.keys) delete state.publicMeta[key];
			return { deleteMetadata: { errors: [] } };
		},
		// « Livraison » hold: a channel without delivery areas.
		DeliveryOrderCheck: () => ({ channel: { settings: initial.delivery?.settings ?? null } }),
		DeliveryOrderQuote: () => ({
			order: {
				id: "O1",
				number: "41",
				status: state.status,
				created: "2026-12-03T10:00:00Z",
				channel: { slug: "boutique" },
				deliveryMethod:
					initial.delivery && !initial.quote?.detached
						? { __typename: "ShippingMethod", id: initial.delivery.methodId, name: "Zone" }
						: null,
				shippingMethodName: "Zone",
				undiscountedShippingPrice: money(initial.quote?.fee ?? 0),
				shippingPrice: { gross: money(initial.quote?.fee ?? 0) },
				subtotal: { gross: money(total) },
				total: { gross: money(total + (initial.quote?.fee ?? 0)) },
				discounts: [],
				quote: state.privateMeta["murideen.delivery.quote"] ?? null,
				quoteFlag: initial.quote?.flag ?? null,
				snapshotAreaId: null,
			},
		}),
		RefundReasons: () => ({ refundSettings: { reasonReferenceType: null } }),
		StudioOrderConfirm: () => {
			state.status = "UNFULFILLED";
			return { orderConfirm: { errors: [] } };
		},
		StudioOrderCancel: () => {
			state.status = "CANCELED";
			return { orderCancel: { errors: [] } };
		},
		StudioOrderFulfill: (v) => {
			const lines = (v.input.lines ?? []) as { stocks: { quantity: number }[] }[];
			state.quantityFulfilled += lines.reduce(
				(sum, l) => sum + l.stocks.reduce((s, st) => s + st.quantity, 0),
				0,
			);
			state.status = state.quantityFulfilled >= 2 ? "FULFILLED" : "PARTIALLY_FULFILLED";
			return { orderFulfill: { errors: [], input: v.input } };
		},
		StudioOrderNotify: (v) => {
			if (state.refuseNotify) {
				state.refuseNotify = false;
				return { externalNotificationTrigger: { errors: [{ code: "INVALID", message: "no" }] } };
			}
			state.notifications.push({ type: v.type, extra: JSON.parse(v.extra ?? "{}") });
			if (v.type === "order_payment_confirmation")
				state.events.push({ type: "EMAIL_SENT", emailType: "PAYMENT_CONFIRMATION" });
			return { externalNotificationTrigger: { errors: [] } };
		},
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
			// Saleor confirms a fully paid unconfirmed order silently when the channel auto-confirms.
			if (
				v.type === "CHARGE_SUCCESS" &&
				state.status === "UNCONFIRMED" &&
				(initial.autoConfirm ?? true) &&
				(chargeStatus() === "FULL" || chargeStatus() === "OVERCHARGED")
			)
				state.status = "UNFULFILLED";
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

	it("records partial then final payments natively; Saleor confirms the order silently once fully paid", async () => {
		const saleor = fakeSaleor();
		const session = sessionWith(CASHIER, saleor.saleor);
		expect(await recordSettlement(session, 41, settlement({ amount: 10_000 }))).toMatchObject({
			ok: true,
			message: expect.stringMatching(/Reste à régler/),
		});
		// Partially paid: stays unconfirmed (preparation requires full payment anyway).
		expect(saleor.state.status).toBe("UNCONFIRMED");
		expect(saleor.chargeStatus()).toBe("PARTIAL");
		expect(
			await recordSettlement(
				session,
				41,
				settlement({ amount: 22_000, method: "orange_money", reference: "OM-2002" }),
			),
		).toMatchObject({ ok: true, message: expect.stringMatching(/entièrement réglée/) });
		expect(saleor.chargeStatus()).toBe("FULL");
		expect(saleor.state.status).toBe("UNFULFILLED"); // Saleor's automatic confirmation
		expect(saleor.state.transactions.map((t) => t.metadata[0]?.value)).toEqual(["wave", "orange_money"]);
		// No explicit confirmation (no « Commande confirmée » beside the payment e-mail), no claim.
		expect(saleor.state.calls).not.toContain("StudioOrderConfirm");
		expect(saleor.state.privateMeta["murideen.notifications.payment_confirmation"]).toBeUndefined();
	});

	it("a channel without automatic confirmation still confirms explicitly, once, before the first payment", async () => {
		const saleor = fakeSaleor({ autoConfirm: false });
		const session = sessionWith(CASHIER, saleor.saleor);
		expect((await recordSettlement(session, 41, settlement({ amount: 10_000 }))).ok).toBe(true);
		expect(saleor.state.status).toBe("UNFULFILLED");
		expect(
			(await recordSettlement(session, 41, settlement({ amount: 22_000, reference: "WV-2003" }))).ok,
		).toBe(true);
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

	it("a refused, lost or unanswered payment is reported honestly and leaves nothing behind", async () => {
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
		expect(refused.chargeStatus()).toBe("PARTIAL");

		// Timeout and the payment did not land: Studio checks and says so.
		const lost = fakeSaleor({ status: "UNFULFILLED" });
		lost.state.failNext = "StudioTransactionEventReport";
		expect(await recordSettlement(sessionWith(CASHIER, lost.saleor), 41, settlement())).toMatchObject({
			ok: false,
			message: expect.stringMatching(/n'a pas été enregistré/),
		});
		expect(lost.chargeStatus()).toBe("NONE");

		// Timeout after Saleor applied it: reported as recorded.
		const applied = fakeSaleor({ status: "UNFULFILLED" });
		applied.state.loseAnswerOf = "StudioTransactionEventReport";
		expect(await recordSettlement(sessionWith(CASHIER, applied.saleor), 41, settlement())).toMatchObject({
			ok: true,
		});
		expect(applied.chargeStatus()).toBe("FULL");

		// Saleor unreachable even for the check: unknown, the merchant is asked to reload.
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
		expect(
			await recordSettlement(session2, 41, settlement({ amount: 1_000, reference: "WV-NEXT" })),
		).toMatchObject({ ok: true });
		expect(unknown.state.privateMeta["murideen.notifications.payment_confirmation"]).toBeUndefined();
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

describe("« Zone de livraison à vérifier » hold", () => {
	const delivery = {
		settings: JSON.stringify({
			v: 1,
			rev: "r",
			areas: [
				{ id: "a", methodId: btoa("ShippingMethodType:10"), freeMethodId: null, destinations: ["Plateau"] },
			],
			pickup: {},
		}),
		methodId: btoa("ShippingMethod:10"),
		city: "THIÈS",
	};

	it("refuses payment confirmation and shipment until the payments role accepts the area", async () => {
		const saleor = fakeSaleor({ status: "UNFULFILLED", delivery });
		const cashier = sessionWith([...CASHIER, "orders.fulfill", "orders.deliveryReview"], saleor.saleor);
		expect(await recordSettlement(cashier, 41, settlement())).toMatchObject({
			ok: false,
			message: expect.stringMatching(/livraison est à vérifier/),
		});
		expect(saleor.state.transactions).toHaveLength(0);
		const fulfil = { lines: { L1: 1 }, trackingNumber: "", notifyCustomer: false, requestId: null };
		expect((await fulfilOrder(cashier, 41, fulfil)).ok).toBe(false);
		expect(saleor.state.calls).not.toContain("StudioOrderFulfill");

		expect(await acceptDeliveryArea(sessionWith(["orders.view"], saleor.saleor), 41)).toMatchObject({
			ok: false,
		});
		expect((await acceptDeliveryArea(cashier, 41)).ok).toBe(true);
		expect(JSON.parse(saleor.state.privateMeta["murideen.delivery.review"]!)).toMatchObject({
			decision: "accepted",
			by: "VXNlcjox",
		});
		expect((await recordSettlement(cashier, 41, settlement())).ok).toBe(true);
	});

	it("refuses when the delivery map cannot be read (fails closed)", async () => {
		const saleor = fakeSaleor({ status: "UNFULFILLED", delivery });
		saleor.state.down = "DeliveryOrderCheck";
		expect((await recordSettlement(sessionWith(CASHIER, saleor.saleor), 41, settlement())).ok).toBe(false);
	});
});

describe("« Tarif sur devis » hold", () => {
	const settings = JSON.stringify({
		v: 1,
		rev: "r",
		home: "SN",
		areas: [
			{
				id: "q",
				methodId: btoa("ShippingMethodType:40"),
				freeMethodId: null,
				quoteMethodId: btoa("ShippingMethodType:41"),
				pricing: "quote",
				destinations: ["Saint-Louis"],
			},
		],
		pickup: {},
	});
	const request = { settings, methodId: btoa("ShippingMethod:40"), city: "SAINT-LOUIS" };
	const fulfil = { lines: { L1: 1 }, trackingNumber: "", notifyCustomer: false, requestId: null };

	it("refuses payment confirmation, shipment and the plain confirmation while the fee is open", async () => {
		const saleor = fakeSaleor({ status: "UNCONFIRMED", delivery: request, quote: { fee: 0, flag: "1" } });
		const cashier = sessionWith([...CASHIER, "orders.confirm"], saleor.saleor);
		expect(await recordSettlement(cashier, 41, settlement())).toMatchObject({
			ok: false,
			message: expect.stringMatching(/Livraison à chiffrer/),
		});
		expect((await fulfilOrder(cashier, 41, fulfil)).ok).toBe(false);
		expect((await confirmOrder(cashier, 41)).ok).toBe(false);
		expect(saleor.state.calls).not.toContain("StudioOrderConfirm");
		expect(saleor.state.transactions).toHaveLength(0);
	});

	it("still holds a request Saleor detached from its method (area turned off, fee set)", async () => {
		const pending = fakeSaleor({
			status: "UNCONFIRMED",
			delivery: request,
			quote: { fee: 0, flag: "1", detached: true },
		});
		expect((await recordSettlement(sessionWith(CASHIER, pending.saleor), 41, settlement())).ok).toBe(false);
		// A fee without Studio's record: set outside Studio → held too.
		const outside = fakeSaleor({
			status: "UNCONFIRMED",
			delivery: request,
			quote: { fee: 5000, detached: true, flag: "1" },
		});
		expect(await recordSettlement(sessionWith(CASHIER, outside.saleor), 41, settlement())).toMatchObject({
			ok: false,
			message: expect.stringMatching(/n'ont pas été fixés par Studio/),
		});
	});

	it("allows settlement once the fee is confirmed (Studio record matches Saleor's fee)", async () => {
		const saleor = fakeSaleor({
			status: "UNFULFILLED",
			total: 9000,
			delivery: request,
			quote: { fee: 5000, detached: true, flag: "1" },
		});
		const at = "2026-12-24T10:00:00Z";
		saleor.state.privateMeta["murideen.delivery.quote"] = JSON.stringify({
			v: 1,
			areaId: "q",
			op: null,
			priced: { amount: 5000, by: "u", at },
			history: [{ amount: 5000, by: "u", at }],
			agreed: { amount: 5000, by: "u", at },
			confirming: null,
			confirmed: { amount: 5000, total: 14000, by: "u", at },
			waived: null,
		});
		// The fake's order total is 9 000 (its money fields ignore the fee): the hold lets it through.
		const result = await recordSettlement(
			sessionWith(CASHIER, saleor.saleor),
			41,
			settlement({ amount: 9_000 }),
		);
		expect(result).toMatchObject({ ok: true });
	});

	it("leaves ordinary orders alone (fixed area, no flag)", async () => {
		const saleor = fakeSaleor({ status: "UNFULFILLED" });
		expect((await recordSettlement(sessionWith(CASHIER, saleor.saleor), 41, settlement())).ok).toBe(true);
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

describe("customer notifications", () => {
	const fulfil = (lines: Record<string, number>, notifyCustomer = true) => ({
		lines,
		trackingNumber: "",
		notifyCustomer,
		requestId: null,
	});

	it("sends one « Paiement reçu » per partial payment with Saleor's figures, none for the completing one", async () => {
		const saleor = fakeSaleor({ status: "UNFULFILLED", email: "client@example.com" });
		const session = sessionWith(CASHIER, saleor.saleor);
		expect(
			(await recordSettlement(session, 41, settlement({ amount: 10_000, reference: "WV-2001" }))).ok,
		).toBe(true);
		expect(
			(await recordSettlement(session, 41, settlement({ amount: 12_000, reference: "WV-2002" }))).ok,
		).toBe(true);
		expect(saleor.state.notifications.map((n) => n.type)).toEqual([
			"order_payment_confirmation",
			"order_payment_confirmation",
		]);
		expect(saleor.state.notifications[1]!.extra).toMatchObject({ partial: "1" });
		expect(saleor.state.notifications[1]!.extra.received_label).toMatch(/^22\s000\sF\sCFA$/);
		expect(saleor.state.notifications[1]!.extra.balance_label).toMatch(/^10\s000\sF\sCFA$/);
		expect(saleor.state.notifications[1]!.extra.payment_label).toMatch(/^12\s000\sF\sCFA$/);
		// The completing payment: Saleor sends « Paiement confirmé » itself, nothing from Studio.
		expect(
			(await recordSettlement(session, 41, settlement({ amount: 10_000, reference: "WV-2003" }))).ok,
		).toBe(true);
		expect(saleor.state.notifications).toHaveLength(2);
		// A replayed reference records nothing and e-mails nothing.
		await recordSettlement(session, 41, settlement({ amount: 10_000, reference: "WV-2001" }));
		expect(saleor.state.notifications).toHaveLength(2);
	});

	it("keeps the payment when the e-mail is refused, and does not count it as sent", async () => {
		const saleor = fakeSaleor({ status: "UNFULFILLED", email: "client@example.com" });
		saleor.state.refuseNotify = true;
		const result = await recordSettlement(
			sessionWith(CASHIER, saleor.saleor),
			41,
			settlement({ amount: 5_000, reference: "WV-2009" }),
		);
		expect(result).toMatchObject({ ok: true, message: expect.stringMatching(/n'a pas pu être envoyé/) });
		expect(saleor.state.transactions[0]!.charged).toBe(5_000);
		expect(JSON.parse(saleor.state.privateMeta["murideen.notifications.partial_payments"] ?? "[]")).toEqual(
			[],
		);
	});

	it("words each fulfilment: partial, then final", async () => {
		const saleor = fakeSaleor({ status: "UNFULFILLED", email: "client@example.com" });
		const session = sessionWith(CASHIER, saleor.saleor);
		await recordSettlement(session, 41, settlement());
		expect((await fulfilOrder(session, 41, fulfil({ L1: 1 }))).ok).toBe(true);
		expect(saleor.state.publicMeta).toMatchObject({
			murideen_fulfil_partial: "1",
			murideen_fulfil_final: "",
		});
		expect((await fulfilOrder(session, 41, fulfil({ L1: 1 }))).ok).toBe(true);
		expect(saleor.state.publicMeta).toMatchObject({
			murideen_fulfil_partial: "",
			murideen_fulfil_final: "1",
		});
	});

	it("marks a paid pickup order ready without fulfilling it, once", async () => {
		const saleor = fakeSaleor({ status: "UNFULFILLED", email: "client@example.com", pickup: true });
		const cashier = sessionWith(CASHIER, saleor.saleor);
		expect((await markOrderReadyForPickup(cashier, 41, null)).ok).toBe(false); // not paid yet
		await recordSettlement(cashier, 41, settlement());
		const preparer = sessionWith(["orders.view", "orders.fulfill"], saleor.saleor);
		expect((await markOrderReadyForPickup(preparer, 41, null)).ok).toBe(true);
		expect(saleor.state.calls).not.toContain("StudioOrderFulfill");
		expect(saleor.state.status).toBe("UNFULFILLED");
		expect(saleor.state.publicMeta.murideen_pickup_ready).toBe("1");
		expect(JSON.parse(saleor.state.privateMeta["murideen.pickup.ready"]!)).toMatchObject({
			by: "VXNlcjox",
			email: "sent",
		});
		const ready = saleor.state.notifications.filter((n) => n.type === "order_fulfillment_update");
		expect(ready).toHaveLength(1);
		expect(ready[0]!.extra).toMatchObject({ pickup_ready: "1" });
		// Repeating never sends a second e-mail.
		expect(await markOrderReadyForPickup(preparer, 41, null)).toMatchObject({
			ok: true,
			message: expect.stringMatching(/Déjà/),
		});
		expect(saleor.state.notifications.filter((n) => n.type === "order_fulfillment_update")).toHaveLength(1);
		// Staff who cannot prepare orders cannot do it.
		expect((await markOrderReadyForPickup(sessionWith(["orders.view"], saleor.saleor), 41, null)).ok).toBe(
			false,
		);
		// The real handover is Saleor's fulfilment, worded as a partial then complete pickup.
		expect((await fulfilOrder(preparer, 41, fulfil({ L1: 1 }))).ok).toBe(true);
		expect(saleor.state.status).toBe("PARTIALLY_FULFILLED");
		expect(saleor.state.publicMeta.murideen_fulfil_partial).toBe("1");
	});

	it("refuses « Prête au retrait » for delivery orders", async () => {
		const saleor = fakeSaleor({ status: "UNFULFILLED", email: "client@example.com" });
		const session = sessionWith(CASHIER, saleor.saleor);
		await recordSettlement(session, 41, settlement());
		expect((await markOrderReadyForPickup(session, 41, null)).ok).toBe(false);
		expect(saleor.state.notifications.filter((n) => n.type === "order_fulfillment_update")).toHaveLength(0);
	});
});

describe("resend a customer e-mail", () => {
	it("resends only the e-mail, with the stored figures, once per two minutes, for allowed staff", async () => {
		const saleor = fakeSaleor({ status: "UNFULFILLED", email: "client@example.com" });
		const cashier = sessionWith([...CASHIER, "orders.resendEmail"], saleor.saleor);
		await recordSettlement(cashier, 41, settlement({ amount: 10_000, reference: "WV-3001" }));
		const notices = JSON.parse(saleor.state.privateMeta["murideen.notifications.partial_payments"]!);
		expect(notices[0]).toMatchObject({ outcome: "sent", extra: { partial: "1" } });
		const before = { tx: JSON.stringify(saleor.state.transactions), status: saleor.state.status };
		const calls = saleor.state.calls.length;

		const ref = notices[0].ref as string;
		const result = await resendOrderNotification(cashier, 41, { kind: "partial", ref, requestId: null });
		expect(result.ok).toBe(true);
		const resent = saleor.state.notifications.at(-1)!;
		expect(resent.type).toBe("order_payment_confirmation");
		expect(resent.extra).toEqual(notices[0].extra);
		// Only reads, the claim, the trigger and its outcome: no payment, fulfilment or confirmation.
		const made = saleor.state.calls.slice(calls);
		expect(
			made.filter(
				(c) =>
					![
						"OrderDetail",
						"DashboardChannel",
						"StudioOrderPrivateMetadataUpdate",
						"StudioOrderNotify",
					].includes(c),
			),
		).toEqual([]);
		expect({ tx: JSON.stringify(saleor.state.transactions), status: saleor.state.status }).toEqual(before);

		expect(
			await resendOrderNotification(cashier, 41, { kind: "partial", ref, requestId: null }),
		).toMatchObject({
			ok: false,
			message: expect.stringMatching(/vient d'être renvoyé/),
		});
		// Preparation staff: no resend (except « Prête au retrait »); unknown kinds refused.
		const preparer = sessionWith(["orders.view", "orders.fulfill"], saleor.saleor);
		expect(
			(await resendOrderNotification(preparer, 41, { kind: "received", ref: null, requestId: null })).ok,
		).toBe(false);
		expect(
			(await resendOrderNotification(cashier, 41, { kind: "shipment", ref: null, requestId: null })).ok,
		).toBe(false);
		// A refused trigger is reported and nothing else changes.
		saleor.state.refuseNotify = true;
		const refused = await resendOrderNotification(cashier, 41, {
			kind: "received",
			ref: null,
			requestId: null,
		});
		expect(refused).toMatchObject({ ok: false, message: expect.stringMatching(/refusé/) });
		expect(JSON.parse(saleor.state.privateMeta["murideen.notifications.resends"]!).at(-1).outcome).toBe(
			"refused",
		);
	});
});

describe("« Écart carte cadeau »", () => {
	beforeEach(() => {
		env = { ...testEnv };
	});
	const PREPARER = ["orders.view", "orders.fulfill"];
	const fulfil = (lines: Record<string, number>) => ({
		lines,
		trackingNumber: "",
		notifyCustomer: false,
		requestId: null,
	});
	const paidOrder = async (giftCard: { counted: number; debited: number; totalsUnreadable?: boolean }) => {
		const saleor = fakeSaleor({ status: "UNFULFILLED", email: "client@example.com", pickup: true, giftCard });
		await recordSettlement(sessionWith(CASHIER, saleor.saleor), 41, settlement());
		return saleor;
	};
	const gapPayment = (input: Partial<Parameters<typeof recordGapPayment>[2]> = {}) => ({
		method: "wave",
		amount: "5500",
		reference: "ECART-0001",
		requestId: null,
		...input,
	});

	it("blocks preparation, pickup readiness, its e-mail and handover server-side", async () => {
		const saleor = await paidOrder({ counted: 5500, debited: 0 });
		const preparer = sessionWith(PREPARER, saleor.saleor);
		expect(await fulfilOrder(preparer, 41, fulfil({ L1: 2 }))).toMatchObject({
			ok: false,
			message: expect.stringMatching(/Écart carte cadeau/),
		});
		expect((await markOrderReadyForPickup(preparer, 41, null)).ok).toBe(false);
		const resend = await resendOrderNotification(sessionWith([...PREPARER], saleor.saleor), 41, {
			kind: "pickup_ready",
			ref: null,
			requestId: null,
		});
		expect(resend.ok).toBe(false);
		expect(saleor.state.calls).not.toContain("StudioOrderFulfill");
		expect(saleor.state.notifications).toHaveLength(0);
	});

	it("never treats an insufficient card balance as a gap", async () => {
		// Saleor counted only what the card held, and debited exactly that.
		const saleor = await paidOrder({ counted: 5000, debited: 5000 });
		expect((await fulfilOrder(sessionWith(PREPARER, saleor.saleor), 41, fulfil({ L1: 2 }))).ok).toBe(true);
	});

	it("fails closed when the order's totals cannot be read", async () => {
		const saleor = await paidOrder({ counted: 5500, debited: 5500, totalsUnreadable: true });
		expect(await fulfilOrder(sessionWith(PREPARER, saleor.saleor), 41, fulfil({ L1: 2 }))).toMatchObject({
			ok: false,
			message: expect.stringMatching(/vérifier les cartes/),
		});
	});

	it("records the customer's payment of exactly the gap, once, then unblocks", async () => {
		const saleor = await paidOrder({ counted: 5500, debited: 0 });
		const cashier = sessionWith([...CASHIER, "giftcards.gap.settle"], saleor.saleor);
		// Preparation staff cannot record money.
		expect((await recordGapPayment(sessionWith(PREPARER, saleor.saleor), 41, gapPayment())).ok).toBe(false);
		// Not the exact uncovered amount.
		expect(await recordGapPayment(cashier, 41, gapPayment({ amount: "5000" }))).toMatchObject({
			ok: false,
			fieldErrors: { amount: expect.stringMatching(/exactement/) },
		});
		// A settlement reference cannot be reused for the gap.
		expect((await recordGapPayment(cashier, 41, gapPayment({ reference: "WV-1001" }))).ok).toBe(false);
		expect(await recordGapPayment(cashier, 41, gapPayment())).toMatchObject({ ok: true });
		const record = JSON.parse(saleor.state.privateMeta["murideen.giftcards.discrepancy"]!);
		expect(record).toMatchObject({ kind: "paid", amount: 5500, method: "wave", reference: "ECART-0001" });
		expect(saleor.state.publicMeta["murideen_gap_ref.wave.ECART-0001"]).toBe("41");
		// Nothing recorded as a Saleor payment (the order is not an overpayment to refund).
		expect(saleor.state.transactions.reduce((sum, t) => sum + t.charged, 0)).toBe(32_000);
		// A second submission changes nothing; the reference cannot serve as a settlement later.
		expect((await recordGapPayment(cashier, 41, gapPayment())).ok).toBe(false);
		expect((await recordSettlement(cashier, 41, settlement({ reference: "ECART-0001" }))).ok).toBe(false);
		expect((await fulfilOrder(sessionWith(PREPARER, saleor.saleor), 41, fulfil({ L1: 2 }))).ok).toBe(true);
	});

	it("releases the reference when the record cannot be written", async () => {
		const saleor = await paidOrder({ counted: 5500, debited: 0 });
		saleor.state.failNext = "StudioOrderPrivateMetadataUpdate";
		const cashier = sessionWith([...CASHIER, "giftcards.gap.settle"], saleor.saleor);
		expect((await recordGapPayment(cashier, 41, gapPayment())).ok).toBe(false);
		expect(saleor.state.publicMeta["murideen_gap_ref.wave.ECART-0001"]).toBeUndefined();
		expect((await fulfilOrder(sessionWith(PREPARER, saleor.saleor), 41, fulfil({ L1: 2 }))).ok).toBe(false);
	});

	it("lets only the owner accept the loss, with a reason", async () => {
		const saleor = await paidOrder({ counted: 5500, debited: 0 });
		const cashier = sessionWith([...CASHIER, "giftcards.gap.settle"], saleor.saleor);
		expect(
			(await acceptGapLoss(cashier, 41, { reason: "Geste commercial accordé", requestId: null })).ok,
		).toBe(false);
		const owner = sessionWith([...CASHIER, "giftcards.gap.writeoff"], saleor.saleor);
		expect(await acceptGapLoss(owner, 41, { reason: "court", requestId: null })).toMatchObject({
			ok: false,
			fieldErrors: { reason: expect.any(String) },
		});
		expect((await acceptGapLoss(owner, 41, { reason: "Geste commercial accordé", requestId: null })).ok).toBe(
			true,
		);
		expect(JSON.parse(saleor.state.privateMeta["murideen.giftcards.discrepancy"]!)).toMatchObject({
			kind: "loss",
			amount: 5500,
			by: "VXNlcjox",
		});
		expect((await markOrderReadyForPickup(sessionWith(PREPARER, saleor.saleor), 41, null)).ok).toBe(true);
	});
});

describe("« Écart carte cadeau » refund after a cancellation", () => {
	beforeEach(() => {
		env = { ...testEnv };
	});
	const record = (saleor: ReturnType<typeof fakeSaleor>) =>
		JSON.parse(saleor.state.privateMeta["murideen.giftcards.discrepancy"] ?? "null");
	const refund = (input: Partial<Parameters<typeof recordGapRefund>[2]> = {}) => ({
		method: "orange_money",
		reference: "RB-ECART-01",
		confirmed: true,
		requestId: null,
		...input,
	});
	async function cancelledWithGapPaid() {
		const saleor = fakeSaleor({
			status: "UNFULFILLED",
			email: "client@example.com",
			giftCard: { counted: 5500, debited: 0 },
		});
		const cashier = sessionWith([...CASHIER, "giftcards.gap.settle"], saleor.saleor);
		await recordSettlement(cashier, 41, settlement());
		expect(
			(
				await recordGapPayment(cashier, 41, {
					method: "wave",
					amount: "5500",
					reference: "ECART-0001",
					requestId: null,
				})
			).ok,
		).toBe(true);
		expect((await cancelOrder(cashier, 41)).ok).toBe(true);
		return { saleor, cashier };
	}

	it("records a confirmed external refund once; Studio moves no money", async () => {
		const { saleor, cashier } = await cancelledWithGapPaid();
		// Confirmation that the refund was already made is required (server-side too).
		expect(await recordGapRefund(cashier, 41, refund({ confirmed: false }))).toMatchObject({
			ok: false,
			fieldErrors: { confirmed: expect.any(String) },
		});
		// The gap payment's own reference, or any payment reference, is refused.
		expect((await recordGapRefund(cashier, 41, refund({ reference: "ECART-0001" }))).ok).toBe(false);
		expect((await recordGapRefund(cashier, 41, refund({ reference: "WV-1001" }))).ok).toBe(false);
		expect(record(saleor).refund).toBeUndefined();
		const callsBefore = saleor.state.calls.filter((c) => c === "StudioTransactionEventReport").length;
		expect(await recordGapRefund(cashier, 41, refund())).toMatchObject({ ok: true });
		expect(record(saleor).refund).toMatchObject({
			amount: 5500,
			method: "orange_money",
			reference: "RB-ECART-01",
			by: "VXNlcjox",
		});
		expect(saleor.state.publicMeta["murideen_gap_refund_ref.RB-ECART-01"]).toBe("41");
		// No Saleor refund or transaction is created for it.
		expect(saleor.state.calls.filter((c) => c === "StudioTransactionEventReport")).toHaveLength(callsBefore);
		// A second recording changes nothing.
		const first = record(saleor).refund.at;
		expect(await recordGapRefund(cashier, 41, refund({ reference: "RB-ECART-02" }))).toMatchObject({
			ok: true,
			message: expect.stringMatching(/déjà enregistré/),
		});
		expect(record(saleor).refund).toMatchObject({ at: first, reference: "RB-ECART-01" });
	});

	it("a gap refund reference cannot be reused for a Saleor refund", async () => {
		const { saleor, cashier } = await cancelledWithGapPaid();
		await recordGapRefund(cashier, 41, refund());
		const native = await recordRefund(cashier, 41, {
			method: "wave",
			amount: 32_000,
			currency: "XOF",
			reference: "RB-ECART-01",
			reason: "Annulation",
			reasonReferenceId: "",
			confirmed: true,
		});
		expect(native).toMatchObject({ ok: false, message: expect.stringMatching(/déjà enregistrée/) });
		expect(saleor.state.granted).toHaveLength(0);
	});

	it("preparation staff cannot record it; open orders have nothing to refund", async () => {
		const { saleor } = await cancelledWithGapPaid();
		expect(
			(await recordGapRefund(sessionWith(["orders.view", "orders.fulfill"], saleor.saleor), 41, refund())).ok,
		).toBe(false);
		const open = fakeSaleor({ status: "UNFULFILLED", giftCard: { counted: 5500, debited: 0 } });
		expect((await recordGapRefund(sessionWith(CASHIER, open.saleor), 41, refund())).ok).toBe(false);
	});
});
