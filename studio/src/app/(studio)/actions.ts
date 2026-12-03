"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { StaffTokensDeactivateAllDocument } from "@studio/gql/graphql";
import { getStudioEnv } from "@studio/lib/env";
import { expiredCookieOptions, sessionCookieNames } from "@studio/lib/auth/cookies";
import { getStaffSession } from "@studio/lib/auth/session";
import { audit } from "@studio/lib/audit";

async function clearSessionCookies(): Promise<void> {
	const env = getStudioEnv();
	const names = sessionCookieNames(env.isProduction);
	const jar = await cookies();
	jar.set(names.access, "", expiredCookieOptions(env.isProduction));
	jar.set(names.refresh, "", expiredCookieOptions(env.isProduction));
}

/** Ends the session on this device (Saleor JWTs stay valid until they expire). */
export async function signOutAction(): Promise<void> {
	const session = await getStaffSession();
	audit("auth.sign_out", { userId: session?.identity.id ?? null });
	await clearSessionCookies();
	redirect("/connexion?raison=deconnexion");
}

/** Revokes every token of this staff member in Saleor (all devices), then signs out here. */
export async function signOutEverywhereAction(): Promise<void> {
	const session = await getStaffSession();
	if (session) {
		const result = await session.saleor(StaffTokensDeactivateAllDocument);
		const ok = result.ok && (result.data.tokensDeactivateAll?.errors.length ?? 0) === 0;
		audit("auth.sign_out_everywhere", { userId: session.identity.id, outcome: ok ? "revoked" : "failed" });
	}
	await clearSessionCookies();
	redirect("/connexion?raison=deconnexion_partout");
}
