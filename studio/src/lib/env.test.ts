import { describe, expect, it } from "vitest";
import { parseStudioEnv, StudioConfigError } from "./env";

const base = { SALEOR_API_URL: "http://localhost:8000/graphql/", STUDIO_CHANNEL: "default-channel" };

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
});
