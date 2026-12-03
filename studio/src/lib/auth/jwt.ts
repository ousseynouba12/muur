/**
 * Reads the *unverified* claims of a Saleor JWT, only to schedule refreshes and cookie
 * lifetimes. Never used for authorization: identity and permissions always come from
 * Saleor (`me`), which verifies the signature.
 */
export type JwtClaims = { exp?: number; iat?: number; type?: string };

export function decodeJwtClaims(token: string | null | undefined): JwtClaims | null {
	if (!token) return null;
	const parts = token.split(".");
	if (parts.length !== 3 || !parts[1]) return null;
	try {
		const json = Buffer.from(parts[1].replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
		const claims = JSON.parse(json) as Record<string, unknown>;
		return {
			exp: typeof claims.exp === "number" ? claims.exp : undefined,
			iat: typeof claims.iat === "number" ? claims.iat : undefined,
			type: typeof claims.type === "string" ? claims.type : undefined,
		};
	} catch {
		return null;
	}
}

/** True when the token is missing, malformed, has no expiry, or expires within `skewSeconds`. */
export function isTokenExpired(
	token: string | null | undefined,
	nowSeconds: number,
	skewSeconds = 0,
): boolean {
	const exp = decodeJwtClaims(token)?.exp;
	return exp === undefined || exp - skewSeconds <= nowSeconds;
}

export const nowInSeconds = (): number => Math.floor(Date.now() / 1000);
