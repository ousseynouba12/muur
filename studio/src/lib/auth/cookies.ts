/**
 * Session cookies. httpOnly (never readable by scripts), SameSite=Strict, Secure and
 * `__Host-` prefixed in production (host-only, path=/, HTTPS-only).
 *
 * - access cookie: Saleor access token, lifetime = token expiry (short).
 * - refresh cookie: Saleor refresh token, lifetime = absolute session length; it is never
 *   re-issued, so a session always ends after STUDIO_SESSION_MAX_HOURS.
 */
import { decodeJwtClaims } from "./jwt";

export type SessionCookieNames = { access: string; refresh: string };

export function sessionCookieNames(isProduction: boolean): SessionCookieNames {
	return isProduction
		? { access: "__Host-studio_access", refresh: "__Host-studio_refresh" }
		: { access: "studio_access", refresh: "studio_refresh" };
}

export type CookieOptions = {
	httpOnly: true;
	secure: boolean;
	sameSite: "strict";
	path: "/";
	maxAge: number;
};

const MAX_ACCESS_SECONDS = 60 * 60;

function base(isProduction: boolean, maxAge: number): CookieOptions {
	return { httpOnly: true, secure: isProduction, sameSite: "strict", path: "/", maxAge: Math.max(0, maxAge) };
}

export function accessCookieOptions(token: string, nowSeconds: number, isProduction: boolean): CookieOptions {
	const exp = decodeJwtClaims(token)?.exp ?? nowSeconds;
	return base(isProduction, Math.min(exp - nowSeconds, MAX_ACCESS_SECONDS));
}

export function refreshCookieOptions(sessionMaxSeconds: number, isProduction: boolean): CookieOptions {
	return base(isProduction, sessionMaxSeconds);
}

export function expiredCookieOptions(isProduction: boolean): CookieOptions {
	return base(isProduction, 0);
}
