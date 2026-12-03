import Link from "next/link";
import { Lock } from "lucide-react";
import { studioButtonClassName } from "./button";
import { Card } from "./card";
import { EmptyState } from "./empty-state";

/** Shown by guarded pages when the staff member lacks the required access. */
export function AccessDenied() {
	return (
		<Card>
			<EmptyState
				icon={Lock}
				title="Accès refusé"
				description="Votre compte n’a pas les droits nécessaires pour cette section. Contactez la gérance si vous pensez que c’est une erreur."
				action={
					<Link href="/" className={studioButtonClassName({ variant: "outline-solid", size: "sm" })}>
						Retour à la vue d’ensemble
					</Link>
				}
			/>
		</Card>
	);
}
