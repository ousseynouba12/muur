import { describe, expect, it } from "vitest";
import { graphqlFetch } from "@studio/test/fixtures";
import { refreshAccessToken } from "./refresh";

const apiUrl = "http://saleor.test/graphql/";

describe("refreshAccessToken", () => {
	it("returns the new access token", async () => {
		const { impl } = graphqlFetch({ data: { tokenRefresh: { token: "new", errors: [] } } });
		expect(await refreshAccessToken("refresh", apiUrl, impl)).toEqual({ ok: true, token: "new" });
	});

	it("distinguishes an invalid refresh token from an unavailable Saleor", async () => {
		const invalid = graphqlFetch({
			data: { tokenRefresh: { token: null, errors: [{ code: "JWT_INVALID_TOKEN", field: null }] } },
		});
		expect(await refreshAccessToken("bad", apiUrl, invalid.impl)).toEqual({ ok: false, reason: "invalid" });
		const down = (async () => {
			throw new TypeError("fetch failed");
		}) as typeof fetch;
		expect(await refreshAccessToken("refresh", apiUrl, down)).toEqual({ ok: false, reason: "unavailable" });
	});
});
