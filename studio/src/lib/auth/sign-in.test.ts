import { beforeEach, describe, expect, it, vi } from "vitest";
import { graphqlFetch, staffUser, testEnv } from "@studio/test/fixtures";
import { LoginRateLimiter } from "./rate-limit";
import { authenticateStaff } from "./sign-in";

const input = { email: "equipe@example.com", password: "mot-de-passe", clientIp: "203.0.113.7" };

function tokenCreate(payload: Record<string, unknown>) {
	return graphqlFetch({
		data: { tokenCreate: { token: null, refreshToken: null, user: null, errors: [], ...payload } },
	});
}

describe("authenticateStaff", () => {
	let limiter: LoginRateLimiter;
	beforeEach(() => {
		limiter = new LoginRateLimiter(3, 600, 900);
		vi.spyOn(console, "info").mockImplementation(() => undefined);
	});
	const deps = (fetchImpl: typeof fetch) => ({ env: testEnv, limiter, now: () => 1000, fetchImpl });

	it("returns tokens for an active staff member with channel access", async () => {
		const { impl, calls } = tokenCreate({ token: "access", refreshToken: "refresh", user: staffUser() });
		const result = await authenticateStaff(input, deps(impl));
		expect(result.ok).toBe(true);
		expect(result.ok && result.identity.permissions.has("MANAGE_ORDERS")).toBe(true);
		expect((calls[0]!.init.headers as Record<string, string>)["X-Forwarded-For"]).toBe("203.0.113.7");
	});

	it("refuses customers and inactive or out-of-channel staff without returning tokens", async () => {
		for (const [user, reason] of [
			[staffUser({ isStaff: false }), "not_staff"],
			[staffUser({ isActive: false }), "inactive"],
			[staffUser({ restrictedAccessToChannels: true, accessibleChannels: [] }), "no_channel_access"],
		] as const) {
			const result = await authenticateStaff(
				input,
				deps(tokenCreate({ token: "access", refreshToken: "refresh", user }).impl),
			);
			expect(result).toEqual({ ok: false, reason });
		}
	});

	it("maps Saleor errors and rate-limits repeated failures", async () => {
		const invalid = tokenCreate({ errors: [{ code: "INVALID_CREDENTIALS", field: "email" }] }).impl;
		expect(await authenticateStaff(input, deps(invalid))).toEqual({
			ok: false,
			reason: "invalid_credentials",
		});
		expect(
			await authenticateStaff(
				input,
				deps(tokenCreate({ errors: [{ code: "INACTIVE", field: "email" }] }).impl),
			),
		).toEqual({ ok: false, reason: "inactive" });
		expect(
			await authenticateStaff(
				input,
				deps(tokenCreate({ errors: [{ code: "LOGIN_ATTEMPT_DELAYED", field: null }] }).impl),
			),
		).toEqual({ ok: false, reason: "throttled" });
		await authenticateStaff(input, deps(invalid)); // third failure → blocked
		const { impl, calls } = tokenCreate({ token: "access", refreshToken: "refresh", user: staffUser() });
		const blocked = await authenticateStaff(input, deps(impl));
		expect(blocked).toMatchObject({ ok: false, reason: "rate_limited" });
		expect(calls).toHaveLength(0); // Saleor not even called
	});

	it("validates input before calling Saleor", async () => {
		const { impl, calls } = tokenCreate({});
		expect(await authenticateStaff({ ...input, email: "pas-un-email" }, deps(impl))).toEqual({
			ok: false,
			reason: "invalid_input",
		});
		expect(calls).toHaveLength(0);
	});

	it("never logs the password or tokens", async () => {
		const spy = vi.spyOn(console, "info").mockImplementation(() => undefined);
		await authenticateStaff(
			input,
			deps(tokenCreate({ token: "access-xyz", refreshToken: "refresh-xyz", user: staffUser() }).impl),
		);
		const logged = spy.mock.calls.flat().join(" ");
		expect(logged).not.toContain("mot-de-passe");
		expect(logged).not.toContain("access-xyz");
		expect(logged).not.toContain("equipe@example.com");
	});
});
