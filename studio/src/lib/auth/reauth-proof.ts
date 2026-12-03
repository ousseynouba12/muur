/**
 * Recent-authentication proof: a server-signed statement "this user typed their password at
 * time T, in this session". Required by sensitive capabilities such as settlement changes.
 *
 * Format: `<base64url(JSON payload)>.<base64url(HMAC-SHA256(payload))>`, signed with
 * STUDIO_SESSION_SECRET (server-only). The proof is:
 * - tamper-evident: any change to the payload or signature is rejected;
 * - bound to the user: `uid` must equal the Saleor `me` id;
 * - bound to the session: `sid` is a hash of the session's refresh token, so a proof copied
 *   from another session (or kept after signing in again) is rejected;
 * - time-limited: `exp` is checked here, and how recent `iat` is, by the capability check.
 *
 * It is issued only after a password check (sign-in or re-authentication), never by an
 * access-token refresh. The proof value and the secret are never logged.
 */
import { createHash, createHmac, timingSafeEqual } from "node:crypto";

const VERSION = 1;
const AUDIENCE = "studio-reauth";

type Payload = { v: number; aud: string; uid: string; sid: string; iat: number; exp: number };

export type ProofRejection =
	| "missing"
	| "malformed"
	| "bad_signature"
	| "expired"
	| "wrong_user"
	| "wrong_session";

export type ProofVerification = { ok: true; authTime: number } | { ok: false; reason: ProofRejection };

/** Session identifier derived from the refresh token (the token itself is never stored). */
export function sessionIdFor(refreshToken: string): string {
	return createHash("sha256").update(refreshToken).digest("base64url");
}

function sign(encodedPayload: string, secret: string): string {
	return createHmac("sha256", secret).update(`${AUDIENCE}.${encodedPayload}`).digest("base64url");
}

export function issueReauthProof(input: {
	userId: string;
	refreshToken: string;
	authTime: number;
	lifetimeSeconds: number;
	secret: string;
}): string {
	const payload: Payload = {
		v: VERSION,
		aud: AUDIENCE,
		uid: input.userId,
		sid: sessionIdFor(input.refreshToken),
		iat: input.authTime,
		exp: input.authTime + input.lifetimeSeconds,
	};
	const encoded = Buffer.from(JSON.stringify(payload)).toString("base64url");
	return `${encoded}.${sign(encoded, input.secret)}`;
}

export function verifyReauthProof(
	proof: string | null | undefined,
	expected: { userId: string; refreshToken: string | null | undefined; now: number; secret: string },
): ProofVerification {
	if (!proof) return { ok: false, reason: "missing" };
	const parts = proof.split(".");
	if (parts.length !== 2 || !parts[0] || !parts[1]) return { ok: false, reason: "malformed" };
	const [encoded, signature] = parts as [string, string];

	const expectedSignature = Buffer.from(sign(encoded, expected.secret));
	const givenSignature = Buffer.from(signature);
	if (
		expectedSignature.length !== givenSignature.length ||
		!timingSafeEqual(expectedSignature, givenSignature)
	) {
		return { ok: false, reason: "bad_signature" };
	}

	let payload: Payload;
	try {
		payload = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as Payload;
	} catch {
		return { ok: false, reason: "malformed" };
	}
	if (
		payload.v !== VERSION ||
		payload.aud !== AUDIENCE ||
		typeof payload.iat !== "number" ||
		typeof payload.exp !== "number" ||
		typeof payload.uid !== "string" ||
		typeof payload.sid !== "string"
	) {
		return { ok: false, reason: "malformed" };
	}
	if (payload.exp <= expected.now || payload.iat > expected.now + 60) return { ok: false, reason: "expired" };
	if (payload.uid !== expected.userId) return { ok: false, reason: "wrong_user" };
	if (!expected.refreshToken || payload.sid !== sessionIdFor(expected.refreshToken)) {
		return { ok: false, reason: "wrong_session" };
	}
	return { ok: true, authTime: payload.iat };
}
