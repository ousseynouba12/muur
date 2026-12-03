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
	isProduction: boolean;
};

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
	const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
	if (isProduction && url.protocol !== "https:" && !loopback) {
		throw new StudioConfigError("SALEOR_API_URL must use https in production.");
	}

	const channel = source.STUDIO_CHANNEL?.trim() ?? "";
	if (!/^[a-z0-9-]{1,100}$/.test(channel)) {
		throw new StudioConfigError("STUDIO_CHANNEL must be a Saleor channel slug.");
	}

	const hours = Number(source.STUDIO_SESSION_MAX_HOURS ?? DEFAULT_SESSION_HOURS);
	const sessionHours =
		Number.isFinite(hours) && hours >= 1 ? Math.min(hours, MAX_SESSION_HOURS) : DEFAULT_SESSION_HOURS;

	return {
		saleorApiUrl: url.toString(),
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
