import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Gift, History, ShieldCheck } from "lucide-react";
import { guardPage } from "@studio/lib/auth/guard";
import { maskEmail } from "@studio/lib/audit";
import { formatDateTime, formatMoney } from "@studio/lib/format";
import { originalRecipient } from "@studio/lib/giftcards/operations";
import { GIFT_CARD_STATUSES, giftCardHistory, maskedCode } from "@studio/lib/giftcards/rules";
import { giftCardIdFromParam, readGiftCard } from "@studio/lib/giftcards/service";
import { AccessDenied } from "@studio/ui/access-denied";
import { CardSection } from "@studio/ui/card";
import { ErrorState } from "@studio/ui/error-state";
import { PageHeader } from "@studio/ui/page-header";
import { StatusBadge } from "@studio/ui/status-badge";
import {
	ResendElsewhereButton,
	ResendGiftCardButton,
	RevealCodeButton,
	ToggleGiftCardButton,
} from "../gift-card-actions";
import { CodeSendWarning } from "../code-send-warning";

export const metadata: Metadata = { title: "Carte cadeau" };

const grants = (decision: { allowed: boolean; reason?: string }) =>
	decision.allowed || decision.reason === "reauthentication_required";

export default async function CarteCadeauPage({ params }: { params: Promise<{ numero: string }> }) {
	const { numero } = await params;
	const { allowed, session } = await guardPage(["giftcards.view"]);
	const back = (
		<Link
			href="/cartes-cadeaux"
			className="mb-3 inline-flex items-center gap-1 rounded-sm text-sm text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
		>
			<ArrowLeft className="h-4 w-4" aria-hidden="true" /> Cartes cadeaux
		</Link>
	);
	if (!allowed) {
		return (
			<>
				{back}
				<AccessDenied />
			</>
		);
	}
	const id = giftCardIdFromParam(numero);
	if (!id) notFound();
	const result = await readGiftCard(session, id);
	if (result.status !== "ok") {
		return (
			<>
				{back}
				{result.status === "forbidden" ? (
					<AccessDenied />
				) : (
					<ErrorState title="Carte cadeau indisponible" description={result.message} />
				)}
			</>
		);
	}
	const card = result.data;
	if (!card) notFound();
	const currency = card.currentBalance.currency;
	const money = (amount: number) => formatMoney(amount, currency);
	const status = GIFT_CARD_STATUSES[card.status];
	const recipient = originalRecipient(card);
	const history = giftCardHistory(card.events, money, maskEmail);
	const used = Math.max(0, card.initialBalance.amount - card.currentBalance.amount);
	const canResend = session.can("giftcards.resend").allowed;
	const isOwner = grants(session.can("giftcards.toggle"));
	const canReveal = grants(session.can("giftcards.revealCode"));
	const canSendElsewhere = grants(session.can("giftcards.resendOther"));

	return (
		<>
			{back}
			<PageHeader
				title={`Carte cadeau ${maskedCode(card.last4CodeChars)}`}
				description={
					card.origin.kind === "purchase"
						? `Achetée sur la boutique${card.origin.orderNumber ? ` (commande n° ${card.origin.orderNumber})` : ""} le ${formatDateTime(card.created)}.`
						: `Créée dans le Studio le ${formatDateTime(card.created)}.`
				}
				actions={<StatusBadge tone={status.tone}>{status.label}</StatusBadge>}
			/>
			{card.codeSend === "non-confirme" ? (
				<div className="mb-6">
					<CodeSendWarning canResend={canResend} />
				</div>
			) : null}

			<div className="grid gap-6 lg:grid-cols-3">
				<div className="space-y-6 lg:col-span-2">
					<CardSection title="Solde" icon={Gift}>
						<dl className="grid grid-cols-1 gap-4 sm:grid-cols-3">
							<div>
								<dt className="text-xs uppercase tracking-wide text-muted-foreground">Valeur initiale</dt>
								<dd className="mt-1 text-lg font-medium tabular-nums">{money(card.initialBalance.amount)}</dd>
							</div>
							<div>
								<dt className="text-xs uppercase tracking-wide text-muted-foreground">Déjà utilisé</dt>
								<dd className="mt-1 text-lg font-medium tabular-nums">{money(used)}</dd>
							</div>
							<div>
								<dt className="text-xs uppercase tracking-wide text-muted-foreground">Solde restant</dt>
								<dd className="mt-1 text-2xl font-semibold tabular-nums" data-testid="gift-card-balance">
									{money(card.currentBalance.amount)}
								</dd>
							</div>
						</dl>
						<p className="mt-4 text-xs text-muted-foreground">
							Pas de date d&apos;expiration. Le solde se déduit des commandes au moment où elles sont passées,
							même si elles ne sont pas encore réglées.
						</p>
					</CardSection>

					<CardSection title="Historique" icon={History}>
						{history.length === 0 ? (
							<p className="text-sm text-muted-foreground">Aucun événement enregistré.</p>
						) : (
							<ol className="space-y-3" data-testid="gift-card-history">
								{history.map((entry, index) => (
									<li key={`${entry.at}-${index}`} className="border-l-2 border-border pl-3">
										<p className="text-sm font-medium text-foreground">{entry.title}</p>
										{entry.detail ? <p className="text-sm text-muted-foreground">{entry.detail}</p> : null}
										<p className="text-xs text-muted-foreground">
											{entry.at ? formatDateTime(entry.at) : ""}
										</p>
									</li>
								))}
							</ol>
						)}
					</CardSection>
				</div>

				<div className="space-y-6">
					<CardSection title="Code" icon={ShieldCheck}>
						{canReveal ? (
							<RevealCodeButton card={numero} masked={maskedCode(card.last4CodeChars)} />
						) : (
							<code className="rounded bg-accent/40 px-2 py-1 font-mono text-base tracking-widest">
								{maskedCode(card.last4CodeChars)}
							</code>
						)}
						<p className="mt-3 text-xs text-muted-foreground">
							Seuls les 4 derniers caractères sont affichés. Le code complet figure dans l&apos;e-mail reçu
							par la destinataire
							{canReveal ? " ; son affichage ici est enregistré dans le journal du Studio" : ""}.
						</p>
					</CardSection>

					<CardSection title="Destinataire">
						<p className="text-sm [overflow-wrap:anywhere]">
							{recipient ? maskEmail(recipient) : "Inconnue"}
						</p>
						{card.origin.kind === "purchase" && card.origin.orderNumber ? (
							<p className="mt-2 text-sm">
								<Link
									href={`/commandes/${card.origin.orderNumber}`}
									className="font-medium text-hibiscus underline underline-offset-2"
								>
									Voir la commande n° {card.origin.orderNumber}
								</Link>
							</p>
						) : null}
						<div className="mt-4 flex flex-wrap gap-2">
							{canResend && card.isActive ? (
								<ResendGiftCardButton card={numero} recipient={recipient} />
							) : null}
							{canSendElsewhere && card.isActive ? <ResendElsewhereButton card={numero} /> : null}
						</div>
						{canResend ? (
							<p className="mt-3 text-xs text-muted-foreground">
								L&apos;e-mail contient le code et le solde actuel. Un nouvel envoi n&apos;est possible que
								deux minutes après le précédent.
							</p>
						) : null}
					</CardSection>

					{isOwner ? (
						<CardSection title="Utilisation">
							<p className="mb-3 text-sm text-muted-foreground">
								{card.isActive
									? "Désactiver empêche toute nouvelle utilisation, y compris sur un panier en cours. Le solde est conservé."
									: "La carte est désactivée : elle ne peut pas être utilisée."}
							</p>
							<ToggleGiftCardButton card={numero} active={card.isActive} />
						</CardSection>
					) : null}
				</div>
			</div>
		</>
	);
}
