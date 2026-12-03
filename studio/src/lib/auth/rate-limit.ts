/**
 * Sign-in attempt limiter (per client IP + e-mail), in front of Saleor's own IP throttling.
 * In-memory: per server instance and reset on restart — a first line of defence only.
 */
export type RateLimitDecision = { allowed: true } | { allowed: false; retryAfterSeconds: number };

type Entry = { failures: number; windowStart: number; blockedUntil: number };

export class LoginRateLimiter {
	private readonly entries = new Map<string, Entry>();

	constructor(
		private readonly maxFailures = 5,
		private readonly windowSeconds = 15 * 60,
		private readonly blockSeconds = 15 * 60,
		private readonly maxEntries = 10_000,
	) {}

	static key(ip: string | null, email: string): string {
		return `${ip ?? "unknown"}|${email.trim().toLowerCase()}`;
	}

	check(key: string, nowSeconds: number): RateLimitDecision {
		const entry = this.entries.get(key);
		if (entry && entry.blockedUntil > nowSeconds) {
			return { allowed: false, retryAfterSeconds: entry.blockedUntil - nowSeconds };
		}
		return { allowed: true };
	}

	recordFailure(key: string, nowSeconds: number): void {
		let entry = this.entries.get(key);
		if (!entry || nowSeconds - entry.windowStart > this.windowSeconds) {
			entry = { failures: 0, windowStart: nowSeconds, blockedUntil: 0 };
		}
		entry.failures += 1;
		if (entry.failures >= this.maxFailures) entry.blockedUntil = nowSeconds + this.blockSeconds;
		this.entries.delete(key);
		this.entries.set(key, entry);
		if (this.entries.size > this.maxEntries) {
			const oldest = this.entries.keys().next().value;
			if (oldest !== undefined) this.entries.delete(oldest);
		}
	}

	recordSuccess(key: string): void {
		this.entries.delete(key);
	}
}
