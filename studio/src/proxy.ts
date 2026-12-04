import { NextResponse, type NextRequest } from "next/server";
import { getStudioEnv } from "@studio/lib/env";
import { accessCookieOptions, expiredCookieOptions, sessionCookieNames } from "@studio/lib/auth/cookies";
import { isTokenExpired, nowInSeconds } from "@studio/lib/auth/jwt";
import { refreshAccessToken } from "@studio/lib/auth/refresh";
import { audit } from "@studio/lib/audit";

/**
 * Optimistic session handling (Next.js 16 proxy): keeps the short-lived access token fresh
 * and sends visitors without a session to /connexion. A refresh renews the access token
 * only — never the recent-authentication proof. It never authorizes anything — every
 * page and server action re-checks with Saleor through `@studio/lib/auth/session`.
 */
const REFRESH_SKEW_SECONDS = 60;

function isSignInPath(pathname: string): boolean {
	return pathname === "/connexion" || pathname.startsWith("/connexion/");
}

function toSignIn(request: NextRequest, reason?: string): NextResponse {
	const url = request.nextUrl.clone();
	const next = `${request.nextUrl.pathname}${request.nextUrl.search}`;
	url.pathname = "/connexion";
	url.search = "";
	if (next !== "/") url.searchParams.set("suivant", next);
	if (reason) url.searchParams.set("raison", reason);
	return NextResponse.redirect(url);
}

export async function proxy(request: NextRequest): Promise<NextResponse> {
	const env = getStudioEnv();
	const names = sessionCookieNames(env.secureCookies);
	const now = nowInSeconds();
	const access = request.cookies.get(names.access)?.value;
	const refresh = request.cookies.get(names.refresh)?.value;
	const onSignIn = isSignInPath(request.nextUrl.pathname);

	if (access && !isTokenExpired(access, now, REFRESH_SKEW_SECONDS)) return NextResponse.next();

	if (refresh && !isTokenExpired(refresh, now)) {
		const outcome = await refreshAccessToken(refresh, env.saleorApiUrl);
		if (outcome.ok) {
			// Visible to this request's render and to the browser for the next ones.
			request.cookies.set(names.access, outcome.token);
			const response = NextResponse.next({ request: { headers: request.headers } });
			response.cookies.set(
				names.access,
				outcome.token,
				accessCookieOptions(outcome.token, now, env.secureCookies),
			);
			return response;
		}
		if (outcome.reason === "invalid") {
			audit("auth.session.refresh_failed", { reason: "invalid" });
			const response = onSignIn ? NextResponse.next() : toSignIn(request, "session_expiree");
			for (const name of [names.access, names.refresh, names.reauth]) {
				response.cookies.set(name, "", expiredCookieOptions(env.secureCookies));
			}
			return response;
		}
		// Saleor unreachable: let the request through; the page's session check decides.
		return NextResponse.next();
	}

	if (onSignIn) return NextResponse.next();
	return toSignIn(request, refresh ? "session_expiree" : undefined);
}

export const config = {
	// Public brand assets (payment logos) need no session: the image optimizer fetches them without cookies.
	matcher: ["/((?!_next/static|_next/image|brand/|favicon.ico|icon.png|apple-icon.png|robots.txt).*)"],
};
