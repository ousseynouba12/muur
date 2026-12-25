"use client";

import { useSyncExternalStore } from "react";

/**
 * Selected gift card amount, shared between the amount picker (buy box) and the drawn card
 * (gallery column). The picker publishes its optimistic selection, so the card follows a click
 * at once, before the URL and the server-rendered buy box catch up. Client-only state: the
 * server render shows the card without an amount.
 */
export type GiftCardAmount = { amount: number; currency: string } | null;

let current: GiftCardAmount = null;
const listeners = new Set<() => void>();

export function publishGiftCardAmount(next: GiftCardAmount): void {
	if (current?.amount === next?.amount && current?.currency === next?.currency) return;
	current = next;
	for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
	listeners.add(listener);
	return () => {
		listeners.delete(listener);
	};
}

export function useGiftCardAmount(): GiftCardAmount {
	return useSyncExternalStore(
		subscribe,
		() => current,
		() => null,
	);
}
