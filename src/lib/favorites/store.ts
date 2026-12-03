/**
 * MURIDEEN favourites — device-local persistence (initial version).
 *
 * Saleor has no wishlist API, so favourites live in `localStorage` on this device
 * only (the UI says so; nothing pretends to sync). The store keeps product **slugs**
 * only — names, prices, images and availability are always re-read from Saleor
 * when the favourites page renders, so nothing stale is ever shown as current.
 *
 * Extension point: implement {@link FavoritesBackend} against a server endpoint
 * (e.g. customer metadata for signed-in shoppers) and swap `backend` below; the
 * hooks/components stay unchanged.
 */

export type FavoriteEntry = { slug: string; addedAt: number };

export interface FavoritesBackend {
	read(): FavoriteEntry[];
	write(entries: FavoriteEntry[]): void;
	/** Subscribe to external changes (other tabs). Returns unsubscribe. */
	subscribe(onChange: () => void): () => void;
}

export const FAVORITES_STORAGE_KEY = "murideen:favorites:v1";
export const FAVORITES_MAX = 100;

function isEntry(value: unknown): value is FavoriteEntry {
	return (
		typeof value === "object" &&
		value !== null &&
		typeof (value as FavoriteEntry).slug === "string" &&
		typeof (value as FavoriteEntry).addedAt === "number"
	);
}

export function parseFavorites(raw: string | null): FavoriteEntry[] {
	if (!raw) return [];
	try {
		const parsed: unknown = JSON.parse(raw);
		return Array.isArray(parsed) ? parsed.filter(isEntry).slice(0, FAVORITES_MAX) : [];
	} catch {
		return [];
	}
}

const localStorageBackend: FavoritesBackend = {
	read() {
		if (typeof window === "undefined") return [];
		try {
			return parseFavorites(window.localStorage.getItem(FAVORITES_STORAGE_KEY));
		} catch {
			return []; // storage disabled (private mode / policy)
		}
	},
	write(entries) {
		try {
			window.localStorage.setItem(FAVORITES_STORAGE_KEY, JSON.stringify(entries));
		} catch {
			// Quota or disabled storage — favourites stay in memory for this session.
		}
	},
	subscribe(onChange) {
		const handler = (event: StorageEvent) => {
			if (event.key === FAVORITES_STORAGE_KEY) onChange();
		};
		window.addEventListener("storage", handler);
		return () => window.removeEventListener("storage", handler);
	},
};

const backend: FavoritesBackend = localStorageBackend;

/* --- Tiny external store (useSyncExternalStore-compatible) --- */

const EMPTY: FavoriteEntry[] = [];
let snapshot: FavoriteEntry[] | null = null;
const listeners = new Set<() => void>();

function emit() {
	snapshot = null;
	listeners.forEach((listener) => listener());
}

export function getFavoritesSnapshot(): FavoriteEntry[] {
	if (snapshot === null) snapshot = backend.read();
	return snapshot;
}

export function getFavoritesServerSnapshot(): FavoriteEntry[] {
	return EMPTY;
}

let unsubscribeBackend: (() => void) | null = null;

export function subscribeFavorites(listener: () => void): () => void {
	listeners.add(listener);
	if (!unsubscribeBackend) unsubscribeBackend = backend.subscribe(emit);
	return () => {
		listeners.delete(listener);
		if (listeners.size === 0 && unsubscribeBackend) {
			unsubscribeBackend();
			unsubscribeBackend = null;
		}
	};
}

/** Pure toggle — newest first, de-duplicated, capped. Exported for tests. */
export function toggleEntry(entries: readonly FavoriteEntry[], slug: string, now: number): FavoriteEntry[] {
	if (entries.some((entry) => entry.slug === slug)) {
		return entries.filter((entry) => entry.slug !== slug);
	}
	return [{ slug, addedAt: now }, ...entries].slice(0, FAVORITES_MAX);
}

export function toggleFavorite(slug: string): boolean {
	const next = toggleEntry(getFavoritesSnapshot(), slug, Date.now());
	backend.write(next);
	emit();
	return next.some((entry) => entry.slug === slug);
}

export function removeFavorite(slug: string) {
	backend.write(getFavoritesSnapshot().filter((entry) => entry.slug !== slug));
	emit();
}
