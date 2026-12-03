import { describe, expect, it } from "vitest";
import { fakeJwt } from "@studio/test/fixtures";
import { accessCookieOptions, refreshCookieOptions, sessionCookieNames } from "./cookies";
import { decodeJwtClaims, isTokenExpired } from "./jwt";

describe("jwt helpers", () => {
	it("reads exp/iat and treats malformed tokens as expired", () => {
		const token = fakeJwt({ exp: 2000, iat: 1000, type: "access" });
		expect(decodeJwtClaims(token)).toEqual({ exp: 2000, iat: 1000, type: "access" });
		expect(isTokenExpired(token, 1500)).toBe(false);
		expect(isTokenExpired(token, 1950, 60)).toBe(true);
		expect(isTokenExpired("not-a-jwt", 0)).toBe(true);
		expect(isTokenExpired(fakeJwt({ iat: 1 }), 0)).toBe(true);
	});
});

describe("session cookies", () => {
	it("are httpOnly, strict and __Host- prefixed + secure in production", () => {
		expect(sessionCookieNames(true)).toEqual({
			access: "__Host-studio_access",
			refresh: "__Host-studio_refresh",
			reauth: "__Host-studio_reauth",
		});
		const options = refreshCookieOptions(3600, true);
		expect(options).toMatchObject({
			httpOnly: true,
			secure: true,
			sameSite: "strict",
			path: "/",
			maxAge: 3600,
		});
		expect(refreshCookieOptions(3600, false).secure).toBe(false);
	});

	it("bounds the access cookie by the token expiry", () => {
		expect(accessCookieOptions(fakeJwt({ exp: 1300 }), 1000, false).maxAge).toBe(300);
		expect(accessCookieOptions(fakeJwt({ exp: 99_999 }), 1000, false).maxAge).toBe(3600);
		expect(accessCookieOptions("garbage", 1000, false).maxAge).toBe(0);
	});
});
