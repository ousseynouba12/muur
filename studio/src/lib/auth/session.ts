import "server-only";

import { cache } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { StaffMeDocument, type TypedDocumentString } from "@studio/gql/graphql";
import { getStudioEnv } from "@studio/lib/env";
import { saleor, type SaleorResult } from "@studio/lib/saleor/client";
import type { SaleorRequestOptions } from "@studio/lib/saleor/transport";
import { audit } from "@studio/lib/audit";
import { sessionCookieNames } from "./cookies";
import { decodeJwtClaims, nowInSeconds } from "./jwt";
import {
	checkCapability,
	grantedCapabilities,
	resolveRoles,
	type Capability,
	type CapabilityDecision,
	type StudioRole,
} from "./permissions";
import { evaluateStaffAccess, type StaffIdentity } from "./staff";

/**
 * Data access layer for authentication (Next.js guidance: the proxy only does optimistic
 * checks; every page and server action verifies here). The session is re-validated with
 * Saleor (`me`) once per request — a deactivated or downgraded account loses access on the
 * next request, not at token expiry.
 */
export type StaffSession = {
	identity: StaffIdentity;
	roles: ReadonlySet<StudioRole>;
	/** Unix time of the last password sign-in (refresh-token `iat`), or null if unknown. */
	authTime: number | null;
	capabilities: readonly Capability[];
	can: (capability: Capability) => CapabilityDecision;
	/**
	 * Saleor call as this staff member. The token stays inside this closure: it is never a
	 * plain property, so it cannot be serialized into a client component by mistake.
	 */
	saleor: <TResult, TVariables>(
		document: TypedDocumentString<TResult, TVariables>,
		options?: Omit<SaleorRequestOptions<TVariables>, "apiUrl" | "token">,
	) => Promise<SaleorResult<TResult>>;
};

/** Display-safe subset for client components. */
export type PublicStaff = {
	firstName: string;
	lastName: string;
	email: string;
	capabilities: readonly Capability[];
	roles: readonly StudioRole[];
};

export const getStaffSession = cache(async (): Promise<StaffSession | null> => {
	// Request data first: marks every caller as dynamic before anything else can fail.
	const jar = await cookies();
	const env = getStudioEnv();
	const names = sessionCookieNames(env.isProduction);
	const accessToken = jar.get(names.access)?.value;
	if (!accessToken) return null;

	const result = await saleor(StaffMeDocument, { token: accessToken });
	if (!result.ok) {
		if (result.error.kind !== "unauthenticated") {
			console.error("[studio] session check failed:", result.error.kind);
		}
		return null;
	}

	const decision = evaluateStaffAccess(result.data.me, env.channel);
	if (!decision.ok) {
		audit("authz.denied", { userId: result.data.me?.id ?? null, reason: decision.reason });
		return null;
	}

	const identity = decision.identity;
	const roles = resolveRoles(identity, env);
	const authTime = decodeJwtClaims(jar.get(names.refresh)?.value)?.iat ?? null;
	const context = () => ({
		permissions: identity.permissions,
		roles,
		secondsSinceAuth: authTime === null ? null : nowInSeconds() - authTime,
	});

	return {
		identity,
		roles,
		authTime,
		capabilities: grantedCapabilities(context()),
		can: (capability) => checkCapability(context(), capability),
		saleor: (document, options) => saleor(document, { ...options, token: accessToken }),
	};
});

export function toPublicStaff(session: StaffSession): PublicStaff {
	return {
		firstName: session.identity.firstName,
		lastName: session.identity.lastName,
		email: session.identity.email,
		capabilities: session.capabilities,
		roles: [...session.roles],
	};
}

/** Pages/layouts: the signed-in staff session, or a redirect to the sign-in page. */
export async function requireStaffSession(): Promise<StaffSession> {
	const session = await getStaffSession();
	if (!session) redirect("/connexion");
	return session;
}

export type AuthorizationResult =
	| { ok: true; session: StaffSession }
	| { ok: false; reason: "unauthenticated" | Exclude<CapabilityDecision, { allowed: true }>["reason"] };

/**
 * Server actions: call first, before any Saleor mutation. Returns a result instead of
 * throwing so the action can answer with a French message.
 */
export async function authorize(capability: Capability): Promise<AuthorizationResult> {
	const session = await getStaffSession();
	if (!session) return { ok: false, reason: "unauthenticated" };
	const decision = session.can(capability);
	if (!decision.allowed) {
		audit("authz.denied", { userId: session.identity.id, capability, reason: decision.reason });
		return { ok: false, reason: decision.reason };
	}
	return { ok: true, session };
}
