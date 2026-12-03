"use server";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { getStudioEnv } from "@studio/lib/env";
import { accessCookieOptions, refreshCookieOptions, sessionCookieNames } from "@studio/lib/auth/cookies";
import { clientIpFromHeaders } from "@studio/lib/auth/client-ip";
import { nowInSeconds } from "@studio/lib/auth/jwt";
import { issueReauthProof } from "@studio/lib/auth/reauth-proof";
import { safeNextPath } from "@studio/lib/auth/redirect";
import { authenticateStaff } from "@studio/lib/auth/sign-in";
import { signInMessages } from "@studio/lib/i18n/fr";

export type SignInState = { status: "idle" } | { status: "error"; message: string; email: string };

export async function signInAction(_previous: SignInState, formData: FormData): Promise<SignInState> {
	const email = String(formData.get("email") ?? "").slice(0, 320);
	const password = String(formData.get("password") ?? "");
	const next = safeNextPath(formData.get("suivant"));

	const result = await authenticateStaff({
		email,
		password,
		clientIp: clientIpFromHeaders(await headers()),
	});
	if (!result.ok) {
		return { status: "error", message: signInMessages[result.reason], email };
	}

	const env = getStudioEnv();
	const names = sessionCookieNames(env.secureCookies);
	const jar = await cookies();
	const now = nowInSeconds();
	jar.set(names.access, result.accessToken, accessCookieOptions(result.accessToken, now, env.secureCookies));
	jar.set(names.refresh, result.refreshToken, refreshCookieOptions(env.sessionMaxSeconds, env.secureCookies));
	// The password was just verified: proof of recent authentication, bound to this session.
	jar.set(
		names.reauth,
		issueReauthProof({
			userId: result.identity.id,
			refreshToken: result.refreshToken,
			authTime: now,
			lifetimeSeconds: env.sessionMaxSeconds,
			secret: env.sessionSecret,
		}),
		refreshCookieOptions(env.sessionMaxSeconds, env.secureCookies),
	);
	redirect(next);
}
