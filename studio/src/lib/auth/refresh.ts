/**
 * Access-token refresh, run by the request proxy when the short-lived access token has
 * expired. Not `server-only`-guarded because the proxy imports it; it holds no secrets
 * beyond the refresh token passed in, which never leaves the server.
 */
import { StaffTokenRefreshDocument } from "@studio/gql/graphql";
import { saleorRequest } from "../saleor/transport";

export type RefreshOutcome = { ok: true; token: string } | { ok: false; reason: "invalid" | "unavailable" };

export async function refreshAccessToken(
	refreshToken: string,
	apiUrl: string,
	fetchImpl?: typeof fetch,
): Promise<RefreshOutcome> {
	const result = await saleorRequest(StaffTokenRefreshDocument, {
		apiUrl,
		variables: { refreshToken },
		fetchImpl,
		timeoutMs: 8_000,
	});
	if (!result.ok) {
		return {
			ok: false,
			reason: result.error.kind === "network" || result.error.kind === "http" ? "unavailable" : "invalid",
		};
	}
	const token = result.data.tokenRefresh?.token;
	if (!token || (result.data.tokenRefresh?.errors.length ?? 0) > 0) return { ok: false, reason: "invalid" };
	return { ok: true, token };
}
