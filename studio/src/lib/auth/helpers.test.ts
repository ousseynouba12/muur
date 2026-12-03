import { describe, expect, it } from "vitest";
import { maskEmail, redactAuditFields } from "@studio/lib/audit";
import { clientIpFromHeaders } from "./client-ip";
import { LoginRateLimiter } from "./rate-limit";
import { safeNextPath } from "./redirect";

describe("safeNextPath", () => {
	it("keeps same-origin paths only", () => {
		expect(safeNextPath("/commandes?statut=a-regler")).toBe("/commandes?statut=a-regler");
		for (const value of [
			"//evil.example",
			"https://evil.example",
			"/\\evil",
			"commandes",
			"/connexion",
			"",
			42,
		]) {
			expect(safeNextPath(value)).toBe("/");
		}
	});
});

describe("clientIpFromHeaders", () => {
	it("uses the first valid forwarded IP, then X-Real-IP", () => {
		expect(clientIpFromHeaders(new Headers({ "x-forwarded-for": "203.0.113.7, 10.0.0.1" }))).toBe(
			"203.0.113.7",
		);
		expect(clientIpFromHeaders(new Headers({ "x-forwarded-for": "junk", "x-real-ip": "2001:db8::1" }))).toBe(
			"2001:db8::1",
		);
		expect(clientIpFromHeaders(new Headers())).toBeNull();
	});
});

describe("LoginRateLimiter", () => {
	it("blocks after repeated failures and resets on success", () => {
		const limiter = new LoginRateLimiter(3, 600, 900);
		const key = LoginRateLimiter.key("203.0.113.7", " Equipe@Example.com ");
		expect(key).toBe("203.0.113.7|equipe@example.com");
		limiter.recordFailure(key, 0);
		limiter.recordFailure(key, 10);
		expect(limiter.check(key, 20).allowed).toBe(true);
		limiter.recordFailure(key, 20);
		expect(limiter.check(key, 30)).toEqual({ allowed: false, retryAfterSeconds: 890 });
		expect(limiter.check(key, 921).allowed).toBe(true);
		limiter.recordSuccess(key);
		expect(limiter.check(key, 30).allowed).toBe(true);
	});
});

describe("audit redaction", () => {
	it("never keeps secrets and masks e-mails", () => {
		expect(
			redactAuditFields({
				accessToken: "abc",
				password: "x",
				Authorization: "Bearer y",
				email: "awa@example.com",
				ok: 1,
			}),
		).toEqual({
			accessToken: "[redacted]",
			password: "[redacted]",
			Authorization: "[redacted]",
			email: "aw***@example.com",
			ok: 1,
		});
		expect(maskEmail("nope")).toBe("***");
	});
});
