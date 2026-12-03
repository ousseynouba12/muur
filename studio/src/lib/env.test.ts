import { describe, expect, it } from "vitest";
import { parseStudioEnv, StudioConfigError } from "./env";

const base = {
	SALEOR_API_URL: "http://localhost:8000/graphql/",
	STUDIO_CHANNEL: "default-channel",
	STUDIO_SESSION_SECRET: "x".repeat(32),
};

describe("parseStudioEnv", () => {
	it("parses a valid configuration with defaults", () => {
		const env = parseStudioEnv({ ...base, STUDIO_OWNER_USER_IDS: " VXNlcjox , ,bad id " });
		expect(env.channel).toBe("default-channel");
		expect([...env.ownerUserIds]).toEqual(["VXNlcjox"]);
		expect(env.sessionMaxSeconds).toBe(12 * 3600);
		expect(env.isProduction).toBe(false);
	});

	it("requires https in production and a valid channel slug", () => {
		expect(() =>
			parseStudioEnv({ ...base, SALEOR_API_URL: "http://saleor.internal/graphql/", NODE_ENV: "production" }),
		).toThrow(StudioConfigError);
		// Loopback Saleor (local production build) is allowed over http.
		expect(parseStudioEnv({ ...base, NODE_ENV: "production" }).isProduction).toBe(true);
		expect(() => parseStudioEnv({ ...base, STUDIO_CHANNEL: "Bad Slug" })).toThrow(StudioConfigError);
		expect(() => parseStudioEnv({ STUDIO_CHANNEL: "x" })).toThrow(/SALEOR_API_URL/);
	});

	it("caps the session length", () => {
		expect(parseStudioEnv({ ...base, STUDIO_SESSION_MAX_HOURS: "100" }).sessionMaxSeconds).toBe(24 * 3600);
		expect(parseStudioEnv({ ...base, STUDIO_SESSION_MAX_HOURS: "nope" }).sessionMaxSeconds).toBe(12 * 3600);
	});

	it("decides cookie security from the public URL, not NODE_ENV", () => {
		// Local production build served over http://localhost: no Secure cookies (Safari drops them).
		expect(
			parseStudioEnv({ ...base, NODE_ENV: "production", STUDIO_PUBLIC_URL: "http://localhost:3001" })
				.secureCookies,
		).toBe(false);
		expect(parseStudioEnv({ ...base, STUDIO_PUBLIC_URL: "https://studio.example" }).secureCookies).toBe(true);
		// No public URL: production stays secure by default.
		expect(parseStudioEnv({ ...base, NODE_ENV: "production" }).secureCookies).toBe(true);
		// Plain http is refused on any non-loopback host.
		expect(() => parseStudioEnv({ ...base, STUDIO_PUBLIC_URL: "http://studio.example" })).toThrow(
			StudioConfigError,
		);
	});

	it("requires a session secret of at least 32 characters", () => {
		expect(() => parseStudioEnv({ ...base, STUDIO_SESSION_SECRET: "short" })).toThrow(
			/STUDIO_SESSION_SECRET/,
		);
		expect(() => parseStudioEnv({ ...base, STUDIO_SESSION_SECRET: undefined })).toThrow(
			/STUDIO_SESSION_SECRET/,
		);
	});
});
