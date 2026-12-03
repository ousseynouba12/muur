import path from "node:path";
import type { NextConfig } from "next";

/** Repository root: Studio reuses a short, explicit list of storefront files (brand tokens,
 *  fonts, UI primitives, pure validators) — see eslint.config.mjs `no-restricted-imports`. */
const repositoryRoot = path.join(__dirname, "..");

const securityHeaders = [
	{ key: "X-Frame-Options", value: "DENY" },
	{ key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
	{ key: "X-Content-Type-Options", value: "nosniff" },
	{ key: "Referrer-Policy", value: "same-origin" },
	{ key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
	// Back office: never indexed.
	{ key: "X-Robots-Tag", value: "noindex, nofollow" },
];

const config: NextConfig = {
	reactStrictMode: true,
	poweredByHeader: false,
	turbopack: { root: repositoryRoot },
	outputFileTracingRoot: repositoryRoot,
	async headers() {
		return [{ source: "/:path*", headers: securityHeaders }];
	},
};

export default config;
