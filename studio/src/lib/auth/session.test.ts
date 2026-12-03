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
		jar.set("studio_refresh", fakeJwt({ iat: Math.floor(Date.now() / 1000) - 60, exp: 9_999_999_999 }));
		saleor.mockResolvedValue({ ok: true, data: { me: staffUser() } });
		const session = await getStaffSession();
		expect(session?.capabilities).toContain("orders.fulfill");
		expect(session?.capabilities).not.toContain("orders.confirmPayment");
		expect(JSON.stringify(toPublicStaff(session!))).not.toContain("access-token");
		expect(saleor).toHaveBeenCalledWith(expect.anything(), { token: "access-token" });

		expect((await authorize("orders.fulfill")).ok).toBe(true);
		expect(await authorize("orders.cancel")).toEqual({ ok: false, reason: "missing_role" });
		expect(await authorize("settlement.manage")).toEqual({ ok: false, reason: "missing_role" });
	});

	it("authorizes settlement for a configured owner with a recent sign-in only", async () => {
		jar.set("studio_access", "access-token");
		saleor.mockResolvedValue({ ok: true, data: { me: staffUser({ id: "VXNlcjox" }) } });
		jar.set("studio_refresh", fakeJwt({ iat: Math.floor(Date.now() / 1000) - 30, exp: 9_999_999_999 }));
		expect((await authorize("settlement.manage")).ok).toBe(true);
		jar.set("studio_refresh", fakeJwt({ iat: Math.floor(Date.now() / 1000) - 3600, exp: 9_999_999_999 }));
		expect(await authorize("settlement.manage")).toEqual({ ok: false, reason: "reauthentication_required" });
	});
});
