"use client";

import { useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { RefreshCw } from "lucide-react";
import { useToast } from "@studio/ui/toast";
import { refreshStatisticsAction } from "./actions";

/** « Actualiser »: recalculates the period shown now (refused while another calculation runs or during the cooldown). */
export function RefreshButton() {
	const router = useRouter();
	const params = useSearchParams();
	const toast = useToast();
	const [pending, setPending] = useState(false);
	return (
		<button
			type="button"
			disabled={pending}
			onClick={async () => {
				setPending(true);
				try {
					const result = await refreshStatisticsAction({
						periode: params.get("periode"),
						du: params.get("du"),
						au: params.get("au"),
					});
					toast(result.message, result.ok ? "success" : "info");
					router.refresh();
				} catch {
					toast("L'actualisation a échoué. Les dernières données complètes restent affichées.", "info");
				} finally {
					setPending(false);
				}
			}}
			className="inline-flex items-center gap-1 rounded-sm font-medium text-hibiscus hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
		>
			<RefreshCw
				className={pending ? "h-3.5 w-3.5 animate-spin motion-reduce:animate-none" : "h-3.5 w-3.5"}
				aria-hidden="true"
			/>
			{pending ? "Actualisation…" : "Actualiser"}
		</button>
	);
}

/** « Réessayer »: asks again for the figures, only when the staff member clicks (no automatic retry). */
export function RetryButton() {
	const router = useRouter();
	return (
		<button
			type="button"
			onClick={() => router.refresh()}
			className="inline-flex items-center gap-1 rounded-sm font-medium text-hibiscus hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
			data-testid="stats-retry"
		>
			<RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
			Réessayer
		</button>
	);
}
