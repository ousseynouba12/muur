import "server-only";

import { StaffTokenCreateDocument } from "@studio/gql/graphql";
import { getStudioEnv, type StudioEnv } from "@studio/lib/env";
import { saleorRequest } from "@studio/lib/saleor/transport";
import { audit } from "@studio/lib/audit";
import { nowInSeconds } from "./jwt";
import { LoginRateLimiter } from "./rate-limit";
import { evaluateStaffAccess, type StaffAccessRefusal, type StaffIdentity } from "./staff";

export type SignInFailure =
	| "invalid_input"
	| "invalid_credentials"
	| "rate_limited"
	| "throttled"
	| "unavailable"
	| StaffAccessRefusal;

export type SignInResult =
	| { ok: true; accessToken: string; refreshToken: string; identity: StaffIdentity }
	| { ok: false; reason: SignInFailure; retryAfterSeconds?: number };

const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,255}$/;
const sharedLimiter = new LoginRateLimiter();

export type SignInDeps = {
	/** "reauth": password confirmation inside an existing session (different audit events). */
	purpose?: "sign_in" | "reauth";
	env?: StudioEnv;
	limiter?: LoginRateLimiter;
	now?: () => number;
	fetchImpl?: typeof fetch;
};

/**
 * Staff sign-in. Tokens are returned only for an active staff member with access to the
 * store channel; for anyone else nothing is stored and the tokens are discarded.
 */
export async function authenticateStaff(
	input: { email: string; password: string; clientIp: string | null },
	deps: SignInDeps = {},
): Promise<SignInResult> {
	const env = deps.env ?? getStudioEnv();
	const limiter = deps.limiter ?? sharedLimiter;
	const now = (deps.now ?? nowInSeconds)();
	const email = input.email.trim();
	const reauth = deps.purpose === "reauth";
	const failed = reauth ? "auth.reauth.failed" : "auth.sign_in.failed";

	if (!EMAIL.test(email) || input.password.length === 0 || input.password.length > 512) {
		return { ok: false, reason: "invalid_input" };
	}

	const key = LoginRateLimiter.key(input.clientIp, email);
	const gate = limiter.check(key, now);
	if (!gate.allowed) {
		audit("auth.sign_in.rate_limited", { email, ip: input.clientIp });
		return { ok: false, reason: "rate_limited", retryAfterSeconds: gate.retryAfterSeconds };
	}

	const result = await saleorRequest(StaffTokenCreateDocument, {
		apiUrl: env.saleorApiUrl,
		variables: { email, password: input.password },
		clientIp: input.clientIp,
		fetchImpl: deps.fetchImpl,
	});
	if (!result.ok) {
		audit(failed, { email, reason: "unavailable", kind: result.error.kind });
		return { ok: false, reason: "unavailable" };
	}

	const payload = result.data.tokenCreate;
	const codes = payload?.errors.map((error) => error.code) ?? [];
	if (codes.includes("LOGIN_ATTEMPT_DELAYED")) {
		audit(failed, { email, reason: "throttled" });
		return { ok: false, reason: "throttled" };
	}
	if (codes.includes("INACTIVE") || codes.includes("ACCOUNT_NOT_CONFIRMED")) {
		limiter.recordFailure(key, now);
		audit(reauth ? "auth.reauth.failed" : "auth.sign_in.refused", { email, reason: "inactive" });
		return { ok: false, reason: "inactive" };
	}
	if (codes.length > 0 || !payload?.token || !payload.refreshToken || !payload.user) {
		limiter.recordFailure(key, now);
		audit(failed, { email, reason: "invalid_credentials" });
		return { ok: false, reason: "invalid_credentials" };
	}

	const decision = evaluateStaffAccess(payload.user, env.channel);
	if (!decision.ok) {
		// Correct password but not admitted: tokens are dropped, nothing is stored.
		limiter.recordSuccess(key);
		audit(reauth ? "auth.reauth.failed" : "auth.sign_in.refused", {
			email,
			userId: payload.user.id,
			reason: decision.reason,
		});
		return { ok: false, reason: decision.reason };
	}

	limiter.recordSuccess(key);
	audit(reauth ? "auth.reauth.succeeded" : "auth.sign_in.succeeded", { userId: decision.identity.id });
	return {
		ok: true,
		accessToken: payload.token,
		refreshToken: payload.refreshToken,
		identity: decision.identity,
	};
}
