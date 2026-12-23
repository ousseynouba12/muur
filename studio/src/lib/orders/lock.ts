import "server-only";

/**
 * Per-order serialization of Studio mutations (this server process). Saleor de-duplicates
 * settlement references atomically; this lock additionally prevents two different
 * submissions on the same order from interleaving their read-check-write steps here.
 * It does not coordinate several Studio instances (documented limitation).
 */
const queues = new Map<string, Promise<unknown>>();

export async function withOrderLock<T>(orderId: string, run: () => Promise<T>): Promise<T> {
	return withLock(orderId, run);
}

/** Same serialization for any Saleor object (products use their id; ids never collide). */
export async function withLock<T>(key: string, run: () => Promise<T>): Promise<T> {
	const previous = queues.get(key) ?? Promise.resolve();
	const current = previous.catch(() => undefined).then(run);
	queues.set(key, current);
	try {
		return await current;
	} finally {
		if (queues.get(key) === current) queues.delete(key);
	}
}

/**
 * Replay protection for form submissions: the same request id returns the first result. A
 * second submission arriving while the first is still running waits for it (it never starts
 * the operation twice); a submission that threw can be retried with the same id.
 */
const seen = new Map<string, { at: number; result: Promise<unknown> }>();
const TTL_MS = 30 * 60 * 1000;

export async function onceForRequest<T>(requestId: string | null, run: () => Promise<T>): Promise<T> {
	if (!requestId || !/^[A-Za-z0-9-]{16,64}$/.test(requestId)) return run();
	const now = Date.now();
	for (const [key, entry] of seen) if (now - entry.at > TTL_MS) seen.delete(key);
	const hit = seen.get(requestId);
	if (hit) return hit.result as Promise<T>;
	const result = run();
	seen.set(requestId, { at: now, result });
	if (seen.size > 5000) seen.delete(seen.keys().next().value as string);
	try {
		return await result;
	} catch (error) {
		seen.delete(requestId);
		throw error;
	}
}
