/**
 * Session cookies. httpOnly (never readable by scripts), SameSite=Strict, Secure and
 * `__Host-` prefixed whenever Studio is served over HTTPS (host-only, path=/, HTTPS-only).
 *
 * - access cookie: Saleor access token, lifetime = token expiry (short).
 * - refresh cookie: Saleor refresh token, lifetime = absolute session length; it is never
 *   re-issued, so a session always ends after STUDIO_SESSION_MAX_HOURS.
 * - reauth cookie: signed recent-authentication proof (reauth-proof.ts), same lifetime.
 */
import { decodeJwtClaims } from "./jwt";

export type SessionCookieNames = { access: string; refresh: string; reauth: string };

/** `secure` comes from `StudioEnv.secureCookies` (see env.ts), never from NODE_ENV alone. */
export function sessionCookieNames(secure: boolean): SessionCookieNames {
	return secure
		? { access: "__Host-studio_access", refresh: "__Host-studio_refresh", reauth: "__Host-studio_reauth" }
		: { access: "studio_access", refresh: "studio_refresh", reauth: "studio_reauth" };
}

export type CookieOptions = {
	httpOnly: true;
	secure: boolean;
	sameSite: "strict";
	path: "/";
	maxAge: number;
};

const MAX_ACCESS_SECONDS = 60 * 60;

function base(secure: boolean, maxAge: number): CookieOptions {
	return { httpOnly: true, secure: secure, sameSite: "strict", path: "/", maxAge: Math.max(0, maxAge) };
}

export function accessCookieOptions(token: string, nowSeconds: number, secure: boolean): CookieOptions {
	const exp = decodeJwtClaims(token)?.exp ?? nowSeconds;
	return base(secure, Math.min(exp - nowSeconds, MAX_ACCESS_SECONDS));
}

export function refreshCookieOptions(sessionMaxSeconds: number, secure: boolean): CookieOptions {
	return base(secure, sessionMaxSeconds);
}

export function expiredCookieOptions(secure: boolean): CookieOptions {
	return base(secure, 0);
}
