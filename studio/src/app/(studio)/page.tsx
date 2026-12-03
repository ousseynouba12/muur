import { Button } from "@/ui/components/ui/button";
import { requireStaffSession, toPublicStaff } from "@studio/lib/auth/session";
import { capabilityLabels } from "@studio/lib/i18n/fr";
import { signOutEverywhereAction } from "./actions";

/** Phase 1 landing: proves the session and shows the computed access. No business module. */
export default async function StudioHomePage() {
	const staff = toPublicStaff(await requireStaffSession());

	return (
		<div className="mx-auto max-w-2xl">
			<h1 className="font-display text-h2 text-foreground">
				Bonjour{staff.firstName ? `, ${staff.firstName}` : ""}.
			</h1>
			<p className="mt-3 text-muted-foreground">
				Le Studio MURIDEEN est en cours de construction. Votre connexion est active.
			</p>

			<section className="mt-8 rounded-card border border-border bg-card p-6" aria-labelledby="access-title">
				<h2
					id="access-title"
					className="text-sm font-semibold uppercase tracking-[0.18em] text-muted-foreground"
				>
					Vos accès
				</h2>
				<ul className="mt-4 space-y-2 text-sm">
					{staff.capabilities.map((capability) => (
						<li key={capability}>{capabilityLabels[capability]}</li>
					))}
				</ul>
			</section>

			<form action={signOutEverywhereAction} className="mt-8">
				<Button type="submit" variant="ghost" size="sm">
					Se déconnecter de tous les appareils
				</Button>
			</form>
		</div>
	);
}
