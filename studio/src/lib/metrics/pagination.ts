/** Cursor pagination with a hard page limit: never silently truncates (pure). */
export type Page<T> = { items: T[]; hasNextPage: boolean; endCursor: string | null };
export type PagedResult<T> =
	| { ok: true; items: T[] }
	| { ok: false; reason: "too_large" }
	| { ok: false; reason: "error"; error: unknown };

export async function collectPages<T>(
	fetchPage: (after: string | null) => Promise<Page<T> | { error: unknown }>,
	maxPages: number,
): Promise<PagedResult<T>> {
	const items: T[] = [];
	let after: string | null = null;
	for (let page = 0; page < maxPages; page++) {
		const result = await fetchPage(after);
		if ("error" in result) return { ok: false, reason: "error", error: result.error };
		items.push(...result.items);
		if (!result.hasNextPage || !result.endCursor) return { ok: true, items };
		after = result.endCursor;
	}
	return { ok: false, reason: "too_large" };
}
