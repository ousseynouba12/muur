import type { Metadata } from "next";
import { guardPage } from "@studio/lib/auth/guard";
import { toPublicStaff } from "@studio/lib/auth/session";
import { capabilityLabels } from "@studio/lib/i18n/fr";
import { CardSection } from "@studio/ui/card";
import { PageHeader } from "@studio/ui/page-header";
import { StatusBadge } from "@studio/ui/status-badge";
import { signOutAction, signOutEverywhereAction } from "../actions";
import { nowInSeconds } from "@studio/lib/auth/jwt";
import { RECENT_AUTH_SECONDS } from "@studio/lib/auth/permissions";
import { AccountActions } from "./account-actions";
import { ReauthForm } from "./reauth-form";

export const metadata: Metadata = { title: "Mon compte" };

const ROLE_LABELS = { owner: "Propriétaire", payments: "Règlements" } as const;

export default async function AccountPage() {
	const { session } = await guardPage(["studio.access"]);
	const staff = toPublicStaff(session);
	const name = [staff.firstName, staff.lastName].filter(Boolean).join(" ");
	const secondsAgo = session.authTime === null ? null : nowInSeconds() - session.authTime;
	const recentlyVerified = secondsAgo !== null && secondsAgo <= RECENT_AUTH_SECONDS;
	const minutesAgo = secondsAgo === null ? 0 : Math.max(0, Math.floor(secondsAgo / 60));

	return (
		<>
			<PageHeader title="Mon compte" description="Votre identité et vos accès au Studio." />
			<div className="grid gap-6 lg:grid-cols-2">
				<CardSection title="Identité">
					<dl className="space-y-3 text-sm">
						<div>
							<dt className="text-muted-foreground">Nom</dt>
							<dd className="mt-0.5 text-foreground">{name || "—"}</dd>
						</div>
						<div>
							<dt className="text-muted-foreground">Adresse e-mail</dt>
							<dd className="mt-0.5 break-all text-foreground">{staff.email}</dd>
						</div>
						<div>
							<dt className="text-muted-foreground">Rôles Studio</dt>
							<dd className="mt-1.5 flex flex-wrap gap-2">
								{staff.roles.length > 0 ? (
									staff.roles.map((role) => (
										<StatusBadge key={role} tone="pending">
											{ROLE_LABELS[role]}
										</StatusBadge>
									))
								) : (
									<StatusBadge tone="neutral">Équipe</StatusBadge>
								)}
							</dd>
						</div>
					</dl>
					<p className="mt-4 text-xs text-muted-foreground">
						Le mot de passe et les droits se gèrent dans l&apos;outil d&apos;administration de la boutique.
					</p>
				</CardSection>

				<CardSection title="Vos accès">
					<ul className="space-y-1.5 text-sm text-foreground">
						{staff.capabilities.map((capability) => (
							<li key={capability}>{capabilityLabels[capability]}</li>
						))}
					</ul>
				</CardSection>
			</div>

			<CardSection
				title="Vérification d'identité"
				className="mt-6"
				description="Les opérations sensibles, comme la modification des numéros de règlement, exigent d'avoir saisi votre mot de passe il y a moins de 5 minutes."
			>
				<p className="mb-4 text-sm">
					{recentlyVerified ? (
						<StatusBadge tone="success">{`Identité confirmée il y a ${minutesAgo} min`}</StatusBadge>
					) : (
						<StatusBadge tone="neutral">Aucune confirmation récente</StatusBadge>
					)}
				</p>
				<ReauthForm />
			</CardSection>

			<CardSection
				title="Sessions"
				className="mt-6"
				description="Déconnectez cet appareil, ou tous les appareils connectés à votre compte."
			>
				<AccountActions signOutAction={signOutAction} signOutEverywhereAction={signOutEverywhereAction} />
			</CardSection>
		</>
	);
}
