import "server-only";

import { audit } from "@studio/lib/audit";
import type { Capability } from "./permissions";
import { requireStaffSession, type StaffSession } from "./session";

export type PageAccess = { session: StaffSession; allowed: boolean };

/**
 * Route guard for Studio pages: redirects visitors without a session, then checks that
 * the staff member holds at least one of the capabilities. A denied page renders the
 * "Accès refusé" state and never loads module data. Viewing never requires a recent
 * sign-in; sensitive mutations check it themselves through `authorize()`.
 */
export async function guardPage(anyOf: readonly Capability[]): Promise<PageAccess> {
	const session = await requireStaffSession();
	const allowed = anyOf.some((capability) => {
		const decision = session.can(capability);
		return decision.allowed || decision.reason === "reauthentication_required";
	});
	if (!allowed) audit("authz.denied", { userId: session.identity.id, capabilities: anyOf.join(",") });
	return { session, allowed };
}
