import { Mail } from "lucide-react";
import { CardSection } from "@studio/ui/card";
import { StatusBadge } from "@studio/ui/status-badge";
import { formatDateTime } from "@studio/lib/format";
import type { NotificationRow, NotificationStatus } from "@studio/lib/orders/notification-log";
import { ResendButton } from "./resend-button";

const STATUS: Record<
	NotificationStatus,
	{ label: string; tone: "success" | "info" | "warning" | "danger" | "neutral" }
> = {
	envoye: { label: "Envoyé", tone: "success" },
	accepte: { label: "Pris en charge", tone: "info" },
	attente: { label: "En attente", tone: "neutral" },
	"non-confirme": { label: "Non confirmé", tone: "warning" },
	incertain: { label: "Incertain", tone: "warning" },
	refuse: { label: "Refusé", tone: "danger" },
	"sans-adresse": { label: "Pas d'adresse e-mail", tone: "neutral" },
};

/**
 * « Notifications de la cliente »: each customer e-mail this order should have produced, with what
 * Saleor reported. « Envoyé » means handed to the mail server — not proof that the customer
 * received or read it.
 */
export function NotificationsCard({
	orderNumber,
	rows,
	canResend,
}: {
	orderNumber: string;
	rows: NotificationRow[];
	canResend: (row: NotificationRow) => boolean;
}) {
	return (
		<CardSection title="Notifications de la cliente" icon={Mail}>
			{rows.length === 0 ? (
				<p className="text-sm text-muted-foreground">Aucun e-mail pour le moment.</p>
			) : (
				<ul className="-my-2 divide-y divide-border" data-testid="notifications">
					{rows.map((row, index) => {
						const status = STATUS[row.status];
						const at = formatDateTime(row.at);
						const sent = row.sentAt ? formatDateTime(row.sentAt) : null;
						return (
							<li key={`${row.kind}-${row.ref ?? ""}-${index}`} className="py-2.5">
								<div className="flex items-start justify-between gap-2">
									<p className="min-w-0 text-sm font-medium text-foreground">{row.label}</p>
									<StatusBadge tone={status.tone} className="shrink-0">
										{status.label}
									</StatusBadge>
								</div>
								<div className="mt-0.5 flex items-center justify-between gap-2">
									<p className="min-w-0 text-xs text-muted-foreground">
										{at}
										{row.detail ? ` · ${row.detail}` : ""}
										{sent && sent !== at ? ` · envoyé ${sent}` : ""}
									</p>
									{row.resend && canResend(row) ? (
										<ResendButton
											orderNumber={orderNumber}
											kind={row.kind}
											refKey={row.ref}
											label={row.label.replace(" (renvoi)", "")}
										/>
									) : null}
								</div>
							</li>
						);
					})}
				</ul>
			)}
			<p className="mt-3 text-xs text-muted-foreground">
				« Envoyé » : remis au service d&apos;envoi des e-mails, sans garantie de réception par la cliente. «
				Pris en charge » : l&apos;envoi a été demandé, mais sa remise n&apos;est pas suivie pour cet e-mail. «
				Non confirmé » : aucune remise enregistrée dix minutes après. « Incertain » : la demande d&apos;envoi
				est restée sans réponse. « Refusé » : l&apos;envoi n&apos;a pas eu lieu.
			</p>
		</CardSection>
	);
}
