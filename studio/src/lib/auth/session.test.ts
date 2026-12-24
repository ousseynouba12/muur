import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeJwt, staffUser, testEnv } from "@studio/test/fixtures";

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
vi.mock("@studio/lib/env", () => ({ getStudioEnv: () => testEnv }));
const saleor = vi.fn();
vi.mock("@studio/lib/saleor/client", () => ({ saleor: (...args: unknown[]) => saleor(...args) }));

const { authorize, getStaffSession, requireStaffSession, toPublicStaff } = await import("./session");
const { issueReauthProof } = await import("./reauth-proof");

describe("staff session (data access layer)", () => {
	beforeEach(() => {
		jar.clear();
		saleor.mockReset();
		vi.spyOn(console, "info").mockImplementation(() => undefined);
	});

	it("has no session without an access cookie and redirects protected pages", async () => {
		expect(await getStaffSession()).toBeNull();
		expect(saleor).not.toHaveBeenCalled();
		await expect(requireStaffSession()).rejects.toThrow("REDIRECT:/connexion");
	});

	it("re-checks Saleor on every request and refuses accounts no longer admitted", async () => {
		jar.set("studio_access", "access-token");
		saleor.mockResolvedValue({ ok: true, data: { me: staffUser({ isActive: false }) } });
		expect(await getStaffSession()).toBeNull();
		saleor.mockResolvedValue({ ok: true, data: { me: staffUser({ isStaff: false }) } });
		expect(await getStaffSession()).toBeNull();
		saleor.mockResolvedValue({ ok: false, error: { kind: "unauthenticated", message: "x" } });
		expect(await getStaffSession()).toBeNull();
	});

	it("builds the session, keeps the token out of the public view and authorizes capabilities", async () => {
		jar.set("studio_access", "access-token");
		saleor.mockResolvedValue({ ok: true, data: { me: staffUser() } });
		const session = await getStaffSession();
		expect(session?.capabilities).toContain("orders.fulfill");
		expect(session?.capabilities).not.toContain("orders.confirmPayment");
		expect(JSON.stringify(toPublicStaff(session!))).not.toContain("access-token");
		expect(saleor).toHaveBeenCalledWith(expect.anything(), { token: "access-token" });

		expect((await authorize("orders.fulfill")).ok).toBe(true);
		expect(await authorize("orders.cancel")).toEqual({ ok: false, reason: "missing_role" });
		// Neither MANAGE_CHANNELS nor the owner role.
		expect((await authorize("settlement.manage")).ok).toBe(false);
	});

	it("recent sign-in comes only from a valid proof bound to this user and session", async () => {
		const owner = "VXNlcjox";
		const now = Math.floor(Date.now() / 1000);
		const proof = (overrides: Partial<Parameters<typeof issueReauthProof>[0]> = {}) =>
			issueReauthProof({
				userId: owner,
				refreshToken: "refresh-A",
				authTime: now - 30,
				lifetimeSeconds: 43_200,
				secret: testEnv.sessionSecret,
				...overrides,
			});
		jar.set("studio_access", "access-token");
		jar.set("studio_refresh", "refresh-A");
		saleor.mockResolvedValue({
			ok: true,
			data: { me: staffUser({ id: owner, userPermissions: [{ code: "MANAGE_CHANNELS" }] }) },
		});

		jar.set("studio_reauth", proof());
		expect((await authorize("settlement.manage")).ok).toBe(true);

		// Older than 5 minutes → re-authentication required (viewing stays allowed).
		jar.set("studio_reauth", proof({ authTime: now - 3600 }));
		expect(await authorize("settlement.manage")).toEqual({ ok: false, reason: "reauthentication_required" });
		expect((await authorize("settlement.view")).ok).toBe(true);

		// Tampered, from another session, or for another user → not recent.
		const [payload, signature] = proof().split(".");
		const forged = Buffer.from(
			JSON.stringify({ ...JSON.parse(Buffer.from(payload!, "base64url").toString()), iat: now }),
		).toString("base64url");
		for (const bad of [
			`${forged}.${signature}`,
			proof({ refreshToken: "refresh-B" }),
			proof({ userId: "VXNlcjo5" }),
		]) {
			jar.set("studio_reauth", bad);
			expect(await authorize("settlement.manage")).toEqual({
				ok: false,
				reason: "reauthentication_required",
			});
		}

		// The refresh token's own claims are ignored (the old, unverified mechanism).
		jar.delete("studio_reauth");
		jar.set("studio_refresh", fakeJwt({ iat: now, exp: 9_999_999_999 }));
		expect(await authorize("settlement.manage")).toEqual({ ok: false, reason: "reauthentication_required" });
	});
});
