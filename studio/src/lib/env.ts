/**
 * Studio server configuration. Every value is server-only (no NEXT_PUBLIC_*), so none of it
 * reaches the browser bundle. Not marked `server-only` because the request proxy imports it.
 */
export type StudioEnv = {
	saleorApiUrl: string;
	channel: string;
	ownerUserIds: ReadonlySet<string>;
	paymentGroupIds: ReadonlySet<string>;
	sessionMaxSeconds: number;
	/** Public storefront URL for "Voir ma boutique" (optional; the link is hidden when unset). */
	storefrontUrl: string | null;
	/**
	 * Cookies are `Secure` + `__Host-` unless Studio is served over plain http on a loopback
	 * host (local production builds). Decided by STUDIO_PUBLIC_URL, not by NODE_ENV: browsers
	 * such as Safari drop `Secure` cookies on http://localhost, which signed users out on
	 * every navigation.
	 */
	secureCookies: boolean;
	/** HMAC key for the recent-authentication proof (server-only, ≥ 32 characters). */
	sessionSecret: string;
	/**
	 * Low-stock threshold: a variant is "stock bas" when Saleor's available quantity is at or
	 * below it (confirmed default 3).
	 */
	/**
	 * Refund recording is enabled only once the channel's User emails plugin has the French
	 * "Remboursement enregistré" template: recording a refund makes Saleor send its refund
	 * e-mail, and the plugin's built-in default is in English (STUDIO_REFUNDS_ENABLED=true).
	 */
	refundsEnabled: boolean;
	/**
	 * Emergency switch for « Statistiques » (STUDIO_STATISTICS_ENABLED=false): when off, the
	 * statistics pages read nothing from Saleor and say the feature is turned off. On by default
	 * (development); the initial production deployment sets it to false (docs/murideen/PRODUCTION.md § 13).
	 */
	statisticsEnabled: boolean;
	/** Business timezone for period boundaries (month of collected payments). */
	timeZone: string;
	isProduction: boolean;
};

const LOOPBACK_HOSTS = ["localhost", "127.0.0.1", "[::1]"];
const isLoopback = (hostname: string) => LOOPBACK_HOSTS.includes(hostname) || hostname.endsWith(".localhost");

export class StudioConfigError extends Error {
	constructor(message: string) {
		super(`[studio] ${message}`);
		this.name = "StudioConfigError";
	}
}

const DEFAULT_SESSION_HOURS = 12;
const MAX_SESSION_HOURS = 24;

function parseIdList(value: string | undefined): ReadonlySet<string> {
	return new Set(
		(value ?? "")
			.split(",")
			.map((entry) => entry.trim())
			.filter((entry) => /^[A-Za-z0-9+/=_-]{4,200}$/.test(entry)),
	);
}

export function parseStudioEnv(source: Record<string, string | undefined>): StudioEnv {
	const isProduction = source.NODE_ENV === "production";

	const rawUrl = source.SALEOR_API_URL?.trim();
	if (!rawUrl) throw new StudioConfigError("SALEOR_API_URL is required.");
	let url: URL;
	try {
		url = new URL(rawUrl);
	} catch {
		throw new StudioConfigError("SALEOR_API_URL is not a valid URL.");
	}
	if (url.protocol !== "https:" && url.protocol !== "http:") {
		throw new StudioConfigError("SALEOR_API_URL must use http(s).");
	}
	// Plain http only for a loopback Saleor (local production builds): it never crosses a network.
	if (isProduction && url.protocol !== "https:" && !isLoopback(url.hostname)) {
		throw new StudioConfigError("SALEOR_API_URL must use https in production.");
	}

	const channel = source.STUDIO_CHANNEL?.trim() ?? "";
	if (!/^[a-z0-9-]{1,100}$/.test(channel)) {
		throw new StudioConfigError("STUDIO_CHANNEL must be a Saleor channel slug.");
	}

	const hours = Number(source.STUDIO_SESSION_MAX_HOURS ?? DEFAULT_SESSION_HOURS);
	const sessionHours =
		Number.isFinite(hours) && hours >= 1 ? Math.min(hours, MAX_SESSION_HOURS) : DEFAULT_SESSION_HOURS;

	let storefrontUrl: string | null = null;
	const rawStorefront = source.STUDIO_STOREFRONT_URL?.trim();
	if (rawStorefront) {
		try {
			const parsed = new URL(rawStorefront);
			if (parsed.protocol === "https:" || parsed.protocol === "http:") storefrontUrl = parsed.toString();
		} catch {
			throw new StudioConfigError("STUDIO_STOREFRONT_URL is not a valid URL.");
		}
	}

	let secureCookies = isProduction;
	const rawPublic = source.STUDIO_PUBLIC_URL?.trim();
	if (rawPublic) {
		let publicUrl: URL;
		try {
			publicUrl = new URL(rawPublic);
		} catch {
			throw new StudioConfigError("STUDIO_PUBLIC_URL is not a valid URL.");
		}
		if (publicUrl.protocol === "https:") {
			secureCookies = true;
		} else if (publicUrl.protocol === "http:" && isLoopback(publicUrl.hostname)) {
			secureCookies = false;
		} else {
			throw new StudioConfigError("STUDIO_PUBLIC_URL must be https (plain http only on localhost).");
		}
	}

	const sessionSecret = source.STUDIO_SESSION_SECRET ?? "";
	if (sessionSecret.length < 32) {
		throw new StudioConfigError("STUDIO_SESSION_SECRET must be set (at least 32 random characters).");
	}

	const refundsFlag = source.STUDIO_REFUNDS_ENABLED?.trim().toLowerCase() ?? "false";
	if (refundsFlag !== "true" && refundsFlag !== "false" && refundsFlag !== "") {
		throw new StudioConfigError("STUDIO_REFUNDS_ENABLED must be true or false.");
	}

	const statisticsFlag = source.STUDIO_STATISTICS_ENABLED?.trim().toLowerCase() ?? "true";
	if (statisticsFlag !== "true" && statisticsFlag !== "false" && statisticsFlag !== "") {
		throw new StudioConfigError("STUDIO_STATISTICS_ENABLED must be true or false.");
	}

	return {
		refundsEnabled: refundsFlag === "true",
		statisticsEnabled: statisticsFlag !== "false",
		timeZone: "Africa/Dakar",
		saleorApiUrl: url.toString(),
		storefrontUrl,
		secureCookies,
		sessionSecret,
		channel,
		ownerUserIds: parseIdList(source.STUDIO_OWNER_USER_IDS),
		paymentGroupIds: parseIdList(source.STUDIO_PAYMENT_GROUP_IDS),
		sessionMaxSeconds: Math.round(sessionHours * 3600),
		isProduction,
	};
}

let cached: StudioEnv | null = null;

export function getStudioEnv(): StudioEnv {
	cached ??= parseStudioEnv(process.env);
	return cached;
}
