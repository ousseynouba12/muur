import Link from "next/link";
import { AlertTriangle } from "lucide-react";

/**
 * « Envoi non confirmé »: no successful send of the code e-mail is recorded for this card. Saleor
 * records one only after its worker handed the e-mail to the mail server, and nothing on failure,
 * so the message may still have been accepted: staff check with the customer before resending.
 * A resend (Saleor's giftCardResend) sends the same card again: no new card, no balance change.
 */
export function CodeSendWarning({ canResend, cardHref }: { canResend: boolean; cardHref?: string }) {
	return (
		<div
			className="space-y-1 rounded-md border border-warning/40 bg-warning/10 p-3 text-sm"
			data-testid="gift-card-send-unconfirmed"
		>
			<p className="flex items-center gap-1.5 font-medium text-foreground">
				<AlertTriangle className="h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
				Envoi non confirmé
			</p>
			<p className="text-foreground">
				Aucun envoi réussi de l&apos;e-mail contenant le code n&apos;est enregistré pour cette carte. Il a
				peut-être été reçu malgré tout : vérifiez avec la cliente avant de le renvoyer. Le renvoi ne crée pas
				de nouvelle carte et ne modifie pas son solde.
			</p>
			{cardHref ? (
				<Link href={cardHref} className="inline-block font-medium text-hibiscus underline underline-offset-2">
					{canResend ? "Ouvrir la carte pour renvoyer l'e-mail" : "Ouvrir la carte"}
				</Link>
			) : canResend ? null : (
				<p className="text-muted-foreground">Une personne autorisée peut renvoyer l&apos;e-mail.</p>
			)}
		</div>
	);
}
