import { describe, expect, it } from "vitest";
import { StaffMeDocument } from "@studio/gql/graphql";
import { graphqlFetch } from "@studio/test/fixtures";
import { saleorRequest } from "./transport";

const apiUrl = "http://saleor.test/graphql/";

describe("saleorRequest", () => {
	it("sends the token and client IP, never caches", async () => {
		const { impl, calls } = graphqlFetch({ data: { me: null } });
		const result = await saleorRequest(StaffMeDocument, {
			apiUrl,
			token: "tok",
			clientIp: "203.0.113.7",
			fetchImpl: impl,
		});
		expect(result).toEqual({ ok: true, data: { me: null } });
		const headers = calls[0]!.init.headers as Record<string, string>;
		expect(headers.Authorization).toBe("Bearer tok");
		expect(headers["X-Forwarded-For"]).toBe("203.0.113.7");
		expect(calls[0]!.init.cache).toBe("no-store");
	});

	it("classifies auth and permission errors without echoing the token", async () => {
		const expired = await saleorRequest(StaffMeDocument, {
			apiUrl,
			token: "secret-token",
			fetchImpl: graphqlFetch({
				errors: [
					{ message: "Signature has expired", extensions: { exception: { code: "ExpiredSignatureError" } } },
				],
			}).impl,
		});
		expect(expired).toEqual({
			ok: false,
			error: { kind: "unauthenticated", message: "Session invalid or expired." },
		});
		expect(JSON.stringify(expired)).not.toContain("secret-token");
		const denied = await saleorRequest(StaffMeDocument, {
			apiUrl,
			fetchImpl: graphqlFetch({
				errors: [{ message: "x", extensions: { exception: { code: "PermissionDenied" } } }],
			}).impl,
		});
		expect(denied.ok === false && denied.error.kind).toBe("forbidden");
	});

	it("reports network failures", async () => {
		const failing = (async () => {
			throw new TypeError("fetch failed");
		}) as typeof fetch;
		const result = await saleorRequest(StaffMeDocument, { apiUrl, fetchImpl: failing });
		expect(result).toEqual({ ok: false, error: { kind: "network", message: "Saleor unreachable." } });
	});
});
