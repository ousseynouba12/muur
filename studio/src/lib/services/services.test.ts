import { beforeEach, describe, expect, it, vi } from "vitest";
import { testEnv } from "@studio/test/fixtures";

vi.mock("@studio/lib/env", () => ({ getStudioEnv: () => testEnv }));
vi.mock("react", async (original) => ({
	...(await original<typeof import("react")>()),
	cache: <T>(fn: T) => fn,
}));

const { readMonthlyCollections, readOutstanding, readRecentOrders, readToPrepare } = await import("./orders");
const { readStockAlerts } = await import("./stock");

const CHANNEL = {
	channel: {
		id: "Q2hhbm5lbDox",
		slug: "boutique",
		currencyCode: "XOF",
		warehouses: [{ id: "w1", name: "Dakar" }],
	},
};

type Responder = (query: string, variables: Record<string, unknown>) => unknown;
function fakeSession(capabilities: string[], respond: Responder) {
	const saleor = vi.fn(
		async (document: { toString(): string }, options?: { variables?: Record<string, unknown> }) => {
			const query = document.toString();
			if (query.includes("query DashboardChannel")) return { ok: true, data: CHANNEL };
			return respond(query, options?.variables ?? {});
		},
	);
	return {
		saleor,
		session: {
			identity: { id: "VXNlcjox" },
			can: (capability: string) =>
				capabilities.includes(capability) ? { allowed: true } : { allowed: false, reason: "missing_role" },
		} as never as Parameters<typeof readOutstanding>[0] & { saleor: typeof saleor },
	};
}
const withSaleor = (session: ReturnType<typeof fakeSession>) =>
	Object.assign(session.session, { saleor: session.saleor });
const page = (nodes: unknown[], hasNextPage = false, endCursor: string | null = null) => ({
	totalCount: nodes.length,
	pageInfo: { hasNextPage, endCursor },
	edges: nodes.map((node) => ({ node })),
});

describe("dashboard services", () => {
	beforeEach(() => vi.clearAllMocks());

	it("refuses financial figures and stock to a preparation-only role, without calling Saleor", async () => {
		const fake = fakeSession(["orders.view"], () => {
			throw new Error("should not be called");
		});
		const session = withSaleor(fake);
		expect(await readMonthlyCollections(session)).toEqual({ status: "forbidden" });
		expect(await readOutstanding(session)).toEqual({ status: "forbidden" });
		expect(await readStockAlerts(session)).toEqual({ status: "forbidden" });
		expect(fake.saleor).not.toHaveBeenCalled();
	});

	it("reports Saleor failures as unavailable — never as zero", async () => {
		const session = withSaleor(
			fakeSession(["finance.view", "orders.view", "inventory.manage"], () => ({
				ok: false,
				error: { kind: "network", message: "down" },
			})),
		);
		for (const result of [
			await readMonthlyCollections(session),
			await readOutstanding(session),
			await readToPrepare(session),
			await readStockAlerts(session),
		]) {
			expect(result.status).toBe("unavailable");
			expect(JSON.stringify(result)).not.toMatch(/"net"|"amount"|"total"/);
		}
	});

	it("reports an unknown channel instead of computing on nothing", async () => {
		const fake = fakeSession(["finance.view"], () => ({ ok: true, data: {} }));
		fake.saleor.mockImplementationOnce(async () => ({ ok: true, data: { channel: null } }));
		expect(await readOutstanding(withSaleor(fake))).toMatchObject({ status: "unavailable" });
	});

	it("follows pagination for collections and filters by this month's payment dates", async () => {
		const calls: Record<string, unknown>[] = [];
		const session = withSaleor(
			fakeSession(["finance.view"], (_query, variables) => {
				calls.push(variables);
				const charge = (amount: number, createdAt: string) => ({
					id: `o${amount}`,
					payments: [],
					transactions: [
						{
							id: "t",
							events: [
								{ type: "CHARGE_SUCCESS", pspReference: "", createdAt, amount: { amount, currency: "XOF" } },
							],
						},
					],
				});
				return variables.after
					? { ok: true, data: { orders: page([charge(2_000, "2026-12-03T10:00:00Z")]) } }
					: {
							ok: true,
							data: {
								orders: page(
									[charge(5_000, "2026-12-02T10:00:00Z"), charge(9_000, "2026-11-28T10:00:00Z")],
									true,
									"c1",
								),
							},
						};
			}),
		);
		const result = await readMonthlyCollections(session, new Date("2026-12-10T12:00:00Z"));
		expect(result).toMatchObject({
			status: "ok",
			data: { net: 7_000, received: 7_000, currency: "XOF", monthLabel: "décembre 2026" },
		});
		expect(calls[0]).toMatchObject({ channelId: "Q2hhbm5lbDox", since: "2026-12-01T00:00:00.000Z" });
		expect(calls[1]).toMatchObject({ after: "c1" });
	});

	it("reports 'too large' rather than truncating", async () => {
		const session = withSaleor(
			fakeSession(["finance.view"], () => ({ ok: true, data: { orders: page([], true, "next") } })),
		);
		const result = await readOutstanding(session);
		expect(result.status).toBe("unavailable");
		expect(result.status === "unavailable" && result.message).toMatch(/Trop de données/);
	});

	it("withholds order amounts from staff without the finance capability", async () => {
		const node = {
			id: "o1",
			number: "42",
			created: "2026-12-02T10:00:00Z",
			status: "UNFULFILLED",
			chargeStatus: "FULL",
			total: { gross: { amount: 15_000, currency: "XOF" } },
			totalCharged: { amount: 15_000 },
			totalRefunded: { amount: 0 },
			totalBalance: { amount: 0 },
			billingAddress: { firstName: "Awa", lastName: "Diop" },
		};
		const respond = () => ({ ok: true, data: { orders: { edges: [{ node }] } } });
		const preparer = await readRecentOrders(withSaleor(fakeSession(["orders.view"], respond)));
		expect(preparer).toMatchObject({
			status: "ok",
			data: [{ number: "42", customerName: "Awa Diop", total: null, money: null }],
		});
		const cashier = await readRecentOrders(withSaleor(fakeSession(["orders.view", "finance.view"], respond)));
		expect(cashier).toMatchObject({ status: "ok", data: [{ total: { amount: 15_000, currency: "XOF" } }] });
	});
});
