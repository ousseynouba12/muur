"use client";

import { useSyncExternalStore } from "react";
import {
	getFavoritesServerSnapshot,
	getFavoritesSnapshot,
	subscribeFavorites,
	type FavoriteEntry,
} from "./store";

/** Live favourites list (empty during SSR/hydration, then the device's list). */
export function useFavorites(): FavoriteEntry[] {
	return useSyncExternalStore(subscribeFavorites, getFavoritesSnapshot, getFavoritesServerSnapshot);
}

export function useIsFavorite(slug: string): boolean {
	return useFavorites().some((entry) => entry.slug === slug);
}
