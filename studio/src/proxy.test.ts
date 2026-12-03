import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { fakeJwt } from "@studio/test/fixtures";

const refreshAccessToken = vi.fn();
vi.mock("@studio/lib/auth/refresh", () => ({
	refreshAccessToken: (...args: unknown[]) => refreshAccessToken(...args),
}));
vi.mock("@studio/lib/env", () => ({
	getStudioEnv: () => ({
		saleorApiUrl: "http://saleor.test/graphql/",
		channel: "boutique",
		ownerUserIds: new Set(),
		paymentGroupIds: new Set(),
		sessionMaxSeconds: 43_200,
		storefrontUrl: null,
		secureCookies: false,
		sessionSecret: "x".repeat(32),
		isProduction: false,
	}),
}));

const { proxy } = await import("./proxy");

const now = () => Math.floor(Date.now() / 1000);
function request(path: string, cookies: Record<string, string> = {}) {
	const req = new NextRequest(new URL(path, "http://studio.test"));
	for (const [name, value] of Object.entries(cookies)) req.cookies.set(name, value);
	return req;
}

describe("proxy", () => {
	beforeEach(() => {
		refreshAccessToken.mockReset();
		vi.spyOn(console, "info").mockImplementation(() => undefined);
	});

	it("sends visitors without a session to /connexion with a safe return path", async () => {
		const response = await proxy(request("/commandes?page=2"));
		expect(response.status).toBe(307);
		const location = new URL(response.headers.get("location")!);
		expect(location.pathname).toBe("/connexion");
		expect(location.searchParams.get("suivant")).toBe("/commandes?page=2");
	});

	it("lets the sign-in page through and passes valid sessions untouched", async () => {
		expect((await proxy(request("/connexion"))).headers.get("location")).toBeNull();
		const access = fakeJwt({ exp: now() + 600 });
		const response = await proxy(request("/", { studio_access: access }));
		expect(response.headers.get("location")).toBeNull();
		expect(refreshAccessToken).not.toHaveBeenCalled();
	});

	it("refreshes an expired access token and sets a strict httpOnly cookie", async () => {
		const fresh = fakeJwt({ exp: now() + 300 });
		refreshAccessToken.mockResolvedValue({ ok: true, token: fresh });
		const response = await proxy(
			request("/", {
				studio_access: fakeJwt({ exp: now() - 10 }),
				studio_refresh: fakeJwt({ exp: now() + 3600 }),
			}),
		);
		expect(response.headers.get("location")).toBeNull();
		const setCookie = response.headers.get("set-cookie") ?? "";
		expect(setCookie).toContain(`studio_access=${fresh}`);
		expect(setCookie.toLowerCase()).toContain("httponly");
		expect(setCookie.toLowerCase()).toContain("samesite=strict");
		// A refresh renews the access token only — never the recent-authentication proof.
		expect(setCookie).not.toContain("studio_reauth");
	});

	it("clears the session when the refresh token is rejected", async () => {
		refreshAccessToken.mockResolvedValue({ ok: false, reason: "invalid" });
		const response = await proxy(request("/", { studio_refresh: fakeJwt({ exp: now() + 3600 }) }));
		expect(new URL(response.headers.get("location")!).searchParams.get("raison")).toBe("session_expiree");
		const cleared = response.headers.get("set-cookie") ?? "";
		expect(cleared).toMatch(/studio_access=;/);
		expect(cleared).toMatch(/studio_refresh=;/);
		expect(cleared).toMatch(/studio_reauth=;/);
	});
});
