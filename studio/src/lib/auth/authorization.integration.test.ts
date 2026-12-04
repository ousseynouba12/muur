/**
 * Opt-in integration test against a real (local) Saleor. Skipped unless
 * STUDIO_IT_ACCOUNTS points to a JSON file of temporary test staff accounts
 * (never committed):
 *
 *   STUDIO_IT_ACCOUNTS=/path/accounts.json pnpm --filter @murideen/studio test
 *
 * Covers the server layer that pages and actions use: real `tokenCreate`, real `me`,
 * then `authorize()` per capability. It also records Saleor's own limit: the single
 * MANAGE_ORDERS permission lets any holder call payment and cancellation mutations
 * directly. That is checked with a non-existent order id, so no data changes and no
 * e-mail is sent.
 */
import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it, vi } from "vitest";

type Account = { id: string; email: string; password: string };
type Accounts = { accounts: Record<string, Account>; groups: Record<string, { id: string }> };

const file = process.env.STUDIO_IT_ACCOUNTS;
const data: Accounts | null = file ? (JSON.parse(readFileSync(file, "utf8")) as Accounts) : null;

const jar = new Map<string, string>();
vi.mock("next/headers", () => ({
	cookies: async () => ({
		get: (name: string) => (jar.has(name) ? { name, value: jar.get(name) } : undefined),
	}),
}));
vi.mock("next/navigation", () => ({
	redirect: (url: string) => {
		throw new Error(`REDIRECT:${url}`);
	},
}));
vi.mock("react", async (original) => ({
	...(await original<typeof import("react")>()),
	cache: <T>(fn: T) => fn,
}));

const MISSING_ORDER_ID = Buffer.from("Order:00000000-0000-0000-0000-000000000000").toString("base64");

describe.skipIf(!data)("authorization against a real Saleor (opt-in)", () => {
	let modules: {
		authenticateStaff: typeof import("./sign-in").authenticateStaff;
		authorize: typeof import("./session").authorize;
		saleorRequest: typeof import("@studio/lib/saleor/transport").saleorRequest;
		TypedDocumentString: typeof import("@studio/gql/graphql").TypedDocumentString;
		issueReauthProof: typeof import("./reauth-proof").issueReauthProof;
	};
	const apiUrl = process.env.SALEOR_API_URL ?? "http://localhost:8000/graphql/";

	beforeAll(async () => {
		vi.spyOn(console, "info").mockImplementation(() => undefined);
		process.env.SALEOR_API_URL = apiUrl;
		process.env.STUDIO_CHANNEL = process.env.STUDIO_CHANNEL ?? "default-channel";
		process.env.STUDIO_OWNER_USER_IDS = data!.accounts.owner!.id;
		process.env.STUDIO_PAYMENT_GROUP_IDS = data!.groups.payments!.id;
		process.env.STUDIO_SESSION_SECRET = process.env.STUDIO_SESSION_SECRET ?? "integration-".repeat(4);
		modules = {
			authenticateStaff: (await import("./sign-in")).authenticateStaff,
			authorize: (await import("./session")).authorize,
			saleorRequest: (await import("@studio/lib/saleor/transport")).saleorRequest,
			TypedDocumentString: (await import("@studio/gql/graphql")).TypedDocumentString,
			issueReauthProof: (await import("./reauth-proof")).issueReauthProof,
		};
	});

	async function signInAs(key: string): Promise<string> {
		const account = data!.accounts[key]!;
		const result = await modules.authenticateStaff({
			email: account.email,
			password: account.password,
			clientIp: null,
		});
		if (!result.ok) throw new Error(`sign-in failed for ${key}: ${result.reason}`);
		jar.clear();
		jar.set("studio_access", result.accessToken);
		jar.set("studio_refresh", result.refreshToken);
		// As the sign-in action does: proof of the password just verified, bound to this session.
		jar.set(
			"studio_reauth",
			modules.issueReauthProof({
				userId: result.identity.id,
				refreshToken: result.refreshToken,
				authTime: Math.floor(Date.now() / 1000),
				lifetimeSeconds: 3600,
				secret: process.env.STUDIO_SESSION_SECRET!,
			}),
		);
		return result.accessToken;
	}

	it("owner: settlement (recent sign-in), payments and modules", async () => {
		await signInAs("owner");
		for (const capability of [
			"settlement.manage",
			"orders.confirmPayment",
			"orders.cancel",
			"catalogue.manage",
		] as const) {
			expect((await modules.authorize(capability)).ok, capability).toBe(true);
		}
	});

	it("payments role (MANAGE_ORDERS + HANDLE_PAYMENTS): record money and cancel, never settlement", async () => {
		await signInAs("payments");
		expect((await modules.authorize("orders.confirmPayment")).ok).toBe(true);
		expect((await modules.authorize("orders.refund")).ok).toBe(true);
		expect((await modules.authorize("orders.cancel")).ok).toBe(true);
		expect(await modules.authorize("settlement.manage")).toEqual({ ok: false, reason: "missing_role" });
		expect(await modules.authorize("catalogue.manage")).toEqual({ ok: false, reason: "missing_permission" });
	});

	it("preparation: confirm and fulfil only, no money", async () => {
		await signInAs("preparation");
		expect((await modules.authorize("orders.fulfill")).ok).toBe(true);
		expect((await modules.authorize("orders.confirm")).ok).toBe(true);
		expect(await modules.authorize("orders.confirmPayment")).toEqual({
			ok: false,
			reason: "missing_permission",
		});
		expect(await modules.authorize("orders.refund")).toEqual({ ok: false, reason: "missing_permission" });
		expect(await modules.authorize("finance.view")).toEqual({ ok: false, reason: "missing_role" });
		expect(await modules.authorize("orders.cancel")).toEqual({ ok: false, reason: "missing_role" });
		expect(await modules.authorize("settlement.manage")).toEqual({ ok: false, reason: "missing_role" });
	});

	it("documents Saleor's limit: MANAGE_ORDERS alone passes Saleor's permission check for payment and cancellation", async () => {
		const markAsPaid = new modules.TypedDocumentString<unknown, { id: string }>(
			"mutation ItMarkAsPaid($id: ID!) { orderMarkAsPaid(id: $id) { errors { code } } }",
		);
		const cancel = new modules.TypedDocumentString<unknown, { id: string }>(
			"mutation ItCancel($id: ID!) { orderCancel(id: $id) { errors { code } } }",
		);

		const preparationToken = await signInAs("preparation");
		for (const document of [markAsPaid, cancel]) {
			const result = await modules.saleorRequest(document, {
				apiUrl,
				token: preparationToken,
				variables: { id: MISSING_ORDER_ID },
			});
			// Not "forbidden": Saleor accepted the permission and failed only on the missing order.
			expect(result.ok === false ? result.error.kind : "ok").not.toBe("forbidden");
		}

		// Studio's settlement path (transactionEventReport) needs HANDLE_PAYMENTS in Saleor too:
		// a MANAGE_ORDERS-only token is refused by Saleor itself.
		const report = new modules.TypedDocumentString<unknown, { id: string }>(
			'mutation ItReport($id: ID!) { transactionEventReport(id: $id, type: CHARGE_SUCCESS, pspReference: "IT", amount: 1) { errors { code } } }',
		);
		const refused = await modules.saleorRequest(report, {
			apiUrl,
			token: preparationToken,
			variables: {
				id: Buffer.from("TransactionItem:00000000-0000-0000-0000-000000000000").toString("base64"),
			},
		});
		expect(refused.ok === false && refused.error.kind).toBe("forbidden");

		const noPermissionToken = await signInAs("noperm");
		const denied = await modules.saleorRequest(markAsPaid, {
			apiUrl,
			token: noPermissionToken,
			variables: { id: MISSING_ORDER_ID },
		});
		expect(denied.ok === false && denied.error.kind).toBe("forbidden");
	});
});
