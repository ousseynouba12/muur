"use server";

import { revalidatePath } from "next/cache";
import { authorize } from "@studio/lib/auth/session";
import { audit } from "@studio/lib/audit";
import { refreshStatistics } from "@studio/lib/analytics/service";

/** « Actualiser » the statistics (checked on the server; one calculation at a time, 60-second cooldown). */
export async function refreshStatisticsAction(input: {
	periode?: string | null;
	du?: string | null;
	au?: string | null;
}): Promise<{ ok: boolean; message: string }> {
	const auth = await authorize("stats.view");
	if (!auth.ok) {
		audit("stats.rejected", { action: "refresh", reason: auth.reason });
		return { ok: false, message: "Votre compte n'a pas accès aux statistiques." };
	}
	const result = await refreshStatistics(auth.session, {
		periode: typeof input?.periode === "string" ? input.periode : null,
		du: typeof input?.du === "string" ? input.du : null,
		au: typeof input?.au === "string" ? input.au : null,
	});
	if (result.ok) revalidatePath("/statistiques", "layout");
	return result;
}
