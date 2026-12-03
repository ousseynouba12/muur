import { describe, expect, it } from "vitest";
import { issueReauthProof, sessionIdFor, verifyReauthProof } from "./reauth-proof";

const secret = "s".repeat(40);
const base = {
	userId: "VXNlcjox",
	refreshToken: "refresh-A",
	authTime: 1_000,
	lifetimeSeconds: 3_600,
	secret,
};
const expected = { userId: "VXNlcjox", refreshToken: "refresh-A", now: 1_100, secret };

function reencode(proof: string, change: (payload: Record<string, unknown>) => void): string {
	const [payload, signature] = proof.split(".") as [string, string];
	const decoded = JSON.parse(Buffer.from(payload, "base64url").toString()) as Record<string, unknown>;
	change(decoded);
	return `${Buffer.from(JSON.stringify(decoded)).toString("base64url")}.${signature}`;
}

describe("recent-authentication proof", () => {
	it("verifies a proof for the same user and session", () => {
		expect(verifyReauthProof(issueReauthProof(base), expected)).toEqual({ ok: true, authTime: 1_000 });
	});

	it("rejects tampering with the payload or the signature", () => {
		const proof = issueReauthProof(base);
		expect(
			verifyReauthProof(
				reencode(proof, (p) => (p.iat = 1_099)),
				expected,
			),
		).toEqual({
			ok: false,
			reason: "bad_signature",
		});
		expect(
			verifyReauthProof(
				reencode(proof, (p) => (p.uid = "VXNlcjo5")),
				expected,
			).ok,
		).toBe(false);
		expect(verifyReauthProof(`${proof.split(".")[0]}.AAAA`, expected)).toEqual({
			ok: false,
			reason: "bad_signature",
		});
		expect(verifyReauthProof(issueReauthProof({ ...base, secret: "o".repeat(40) }), expected)).toEqual({
			ok: false,
			reason: "bad_signature",
		});
	});

	it("rejects expired and future-dated proofs", () => {
		expect(verifyReauthProof(issueReauthProof(base), { ...expected, now: 4_600 })).toEqual({
			ok: false,
			reason: "expired",
		});
		expect(verifyReauthProof(issueReauthProof({ ...base, authTime: 5_000 }), expected)).toEqual({
			ok: false,
			reason: "expired",
		});
	});

	it("rejects reuse by another user or in another session", () => {
		const proof = issueReauthProof(base);
		expect(verifyReauthProof(proof, { ...expected, userId: "VXNlcjo5" })).toEqual({
			ok: false,
			reason: "wrong_user",
		});
		expect(verifyReauthProof(proof, { ...expected, refreshToken: "refresh-B" })).toEqual({
			ok: false,
			reason: "wrong_session",
		});
		expect(verifyReauthProof(proof, { ...expected, refreshToken: undefined })).toEqual({
			ok: false,
			reason: "wrong_session",
		});
	});

	it("rejects missing or malformed values", () => {
		expect(verifyReauthProof(undefined, expected)).toEqual({ ok: false, reason: "missing" });
		expect(verifyReauthProof("garbage", expected)).toEqual({ ok: false, reason: "malformed" });
	});

	it("never embeds the refresh token or the secret", () => {
		const proof = issueReauthProof(base);
		const payload = Buffer.from(proof.split(".")[0]!, "base64url").toString();
		expect(payload).not.toContain("refresh-A");
		expect(proof).not.toContain(secret);
		expect(payload).toContain(sessionIdFor("refresh-A"));
	});
});
