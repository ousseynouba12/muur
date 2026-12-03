import type { ReactNode } from "react";
import { BrandWordmark } from "@/ui/components/brand";
import { Button } from "@/ui/components/ui/button";
import { requireStaffSession } from "@studio/lib/auth/session";
import { signOutAction } from "./actions";

// Per-request authentication: never prerendered or cached.
export const dynamic = "force-dynamic";

/** Minimal protected frame. The responsive Studio shell and navigation come in phase 2. */
export default async function StudioLayout({ children }: { children: ReactNode }) {
	const session = await requireStaffSession();
	const name = [session.identity.firstName, session.identity.lastName].filter(Boolean).join(" ");

	return (
		<div className="min-h-dvh">
			<header className="flex items-center justify-between gap-4 border-b border-border px-5 py-4 sm:px-8">
				<div className="flex items-center gap-3">
					<BrandWordmark size="sm" withSubtitle={false} />
					<span className="text-xs uppercase tracking-[0.28em] text-muted-foreground">Studio</span>
				</div>
				<div className="flex items-center gap-3">
					<span className="hidden text-sm text-muted-foreground sm:inline">
						{name || session.identity.email}
					</span>
					<form action={signOutAction}>
						<Button type="submit" variant="outline-solid" size="sm">
							Se déconnecter
						</Button>
					</form>
				</div>
			</header>
			<main className="px-5 py-8 sm:px-8">{children}</main>
		</div>
	);
}
