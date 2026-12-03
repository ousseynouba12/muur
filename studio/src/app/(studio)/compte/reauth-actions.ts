"use server";

import { cookies, headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { getStudioEnv } from "@studio/lib/env";
import { clientIpFromHeaders } from "@studio/lib/auth/client-ip";
import { refreshCookieOptions, sessionCookieNames } from "@studio/lib/auth/cookies";
import { nowInSeconds } from "@studio/lib/auth/jwt";
import { issueReauthProof } from "@studio/lib/auth/reauth-proof";
import { getStaffSession } from "@studio/lib/auth/session";
import { authenticateStaff } from "@studio/lib/auth/sign-in";
import { signInMessages } from "@studio/lib/i18n/fr";

export type ReauthState = { status: "idle" } | { status: "error"; message: string } | { status: "success" };

/**
 * Renews the recent-authentication proof after a real password check (Saleor `tokenCreate`)
 * for the signed-in user. The session tokens are kept; the new Saleor tokens are discarded.
 * The proof stays bound to the current session's refresh token.
 */
export async function reauthenticateAction(_previous: ReauthState, formData: FormData): Promise<ReauthState> {
	const session = await getStaffSession();
	if (!session) return { status: "error", message: "Votre session a expiré. Reconnectez-vous." };

	const result = await authenticateStaff(
		{
			email: session.identity.email,
			password: String(formData.get("password") ?? ""),
			clientIp: clientIpFromHeaders(await headers()),
		},
		{ purpose: "reauth" },
	);
	if (!result.ok) return { status: "error", message: signInMessages[result.reason] };
	if (result.identity.id !== session.identity.id) {
		return { status: "error", message: "Impossible de confirmer votre identité." };
	}

	const env = getStudioEnv();
	const names = sessionCookieNames(env.secureCookies);
	const jar = await cookies();
	const refreshToken = jar.get(names.refresh)?.value;
	if (!refreshToken) return { status: "error", message: "Votre session a expiré. Reconnectez-vous." };

	jar.set(
		names.reauth,
		issueReauthProof({
			userId: session.identity.id,
			refreshToken,
			authTime: nowInSeconds(),
			lifetimeSeconds: env.sessionMaxSeconds,
			secret: env.sessionSecret,
		}),
		refreshCookieOptions(env.sessionMaxSeconds, env.secureCookies),
	);
	revalidatePath("/compte");
	return { status: "success" };
}
