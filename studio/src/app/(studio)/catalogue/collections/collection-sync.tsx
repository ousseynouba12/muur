"use client";

import { createContext, useContext, useState, type ReactNode } from "react";
import { RefreshCw, TriangleAlert } from "lucide-react";
import { Button } from "@studio/ui/button";
import { useToast } from "@studio/ui/toast";
import { resyncCollectionAction } from "./actions";

type Sync = {
	failed: boolean;
	/** Call with every action result: a `syncFailed` result shows the retry banner. */
	report: (result: { syncFailed?: boolean }) => void;
	clear: () => void;
};
const SyncContext = createContext<Sync | null>(null);

/**
 * Remembers, for this page, that a change was saved in Saleor but the storefront could not be
 * told (see `notifyStorefront`), and offers the retry until it succeeds.
 */
export function CollectionSyncProvider({ children }: { children: ReactNode }) {
	const [failed, setFailed] = useState(false);
	const value: Sync = {
		failed,
		report: (result) => {
			if (result.syncFailed) setFailed(true);
		},
		clear: () => setFailed(false),
	};
	return <SyncContext.Provider value={value}>{children}</SyncContext.Provider>;
}

const NO_SYNC: Sync = { failed: false, report: () => undefined, clear: () => undefined };

export function useCollectionSync(): Sync {
	return useContext(SyncContext) ?? NO_SYNC;
}

export function CollectionSyncBanner({ number }: { number: number }) {
	const sync = useCollectionSync();
	const toast = useToast();
	const [busy, setBusy] = useState(false);
	if (!sync.failed) return null;
	return (
		<div
			role="alert"
			className="mb-5 flex flex-col gap-3 rounded-md border border-warning/30 bg-warning/5 p-3 text-sm text-foreground sm:flex-row sm:items-center"
		>
			<TriangleAlert className="h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
			<p className="flex-1">
				Le dernier changement est enregistré dans Saleor, mais la boutique n&apos;a pas pu être prévenue : il
				y apparaîtra au plus tard dans une heure.
			</p>
			<Button
				type="button"
				size="sm"
				variant="outline-solid"
				disabled={busy}
				onClick={async () => {
					setBusy(true);
					try {
						const result = await resyncCollectionAction(String(number));
						toast(result.message, result.ok ? "success" : "error");
						if (result.ok) sync.clear();
					} catch {
						toast("La connexion a été interrompue. Réessayez.", "error");
					} finally {
						setBusy(false);
					}
				}}
			>
				<RefreshCw className="h-4 w-4" aria-hidden="true" />
				{busy ? "Envoi…" : "Mettre à jour la boutique"}
			</Button>
		</div>
	);
}
