import Link from "next/link";
import { Gift } from "lucide-react";
import type { StudioOrderFragment } from "@studio/gql/graphql";
import type { StaffSession } from "@studio/lib/auth/session";
import { getStudioEnv } from "@studio/lib/env";
import { formatMoney } from "@studio/lib/format";
import {
	balanceMovementsAfter,
	type BalanceMovement,
	GIFT_CARD_STATUSES,
	codeSendState,
	giftCardStatus,
	maskedCode,
	parseRefundClaim,
	parseRestorations,
	restorationPlan,
	usedOnOrder,
} from "@studio/lib/giftcards/rules";
import { giftCardParam, readOrderGiftCards } from "@studio/lib/giftcards/service";
import { readRefundReasons } from "@studio/lib/services/order";
import { CardSection } from "@studio/ui/card";
import { CodeSendWarning } from "../../cartes-cadeaux/code-send-warning";
import { StatusBadge } from "@studio/ui/status-badge";
import {
	GiftCardRefundDialog,
	ResolveRefundDialog,
	ResolveRestorationButtons,
	RestoreGiftCardsButton,
} from "./gift-card-buttons";

/** Gift card purchase: lines of MURIDEEN's gift card product type (Saleor issues the cards). */
export const isGiftCardPurchase = (order: StudioOrderFragment) =>
	order.lines.length > 0 &&
	order.lines.every((line) => line.variant?.product?.productType?.kind === "GIFT_CARD");

/** Value of gift cards on this order, from Saleor's totals (no gift card permission needed). */
export function giftCardCoverageOf(order: StudioOrderFragment): number {
	if (!order.subtotal || !order.shippingPrice || !order.total) return 0;
	const value = order.subtotal.gross.amount + order.shippingPrice.gross.amount - order.total.gross.amount;
	return value > 0.0005 ? Math.round(value * 100) / 100 : 0;
}

/** Balance changes of a card since an interrupted operation began, for the owner's check. */
function MovementList({
	movements,
	money,
}: {
	movements: BalanceMovement[];
	money: (amount: number) => string;
}) {
	if (movements.length === 0)
		return (
			<p className="text-xs text-muted-foreground">
				Aucun mouvement de solde depuis le début de l&apos;opération.
			</p>
		);
	return (
		<ul className="space-y-1 text-xs tabular-nums text-muted-foreground" data-testid="gift-card-movements">
			{movements.map((movement) => (
				<li key={movement.number}>
					{new Date(movement.at).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "medium" })} ·{" "}
					{movement.type === "USED_IN_ORDER"
						? `utilisée${movement.orderNumber ? ` sur la commande n° ${movement.orderNumber}` : ""}`
						: "ajustement du solde"}{" "}
					· {money(movement.before)} → {money(movement.after)} ({movement.delta > 0 ? "+" : "−"}
					{money(Math.abs(movement.delta))})
				</li>
			))}
		</ul>
	);
}

/**
 * « Carte cadeau » on the order page: cards this order bought (issued once fully paid), cards used
 * to pay it (value distinct from the money received), and the order-linked restoration or refund.
 */
export async function OrderGiftCards({
	session,
	order,
	currency,
	held,
}: {
	session: StaffSession;
	order: StudioOrderFragment;
	currency: string;
	/** Money received (Wave / Orange Money), finance staff only. */
	held: number | null;
}) {
	const purchase = isGiftCardPurchase(order);
	const coverage = giftCardCoverageOf(order);
	if (!purchase && coverage === 0 && !order.giftCardRestorations) return null;
	const money = (amount: number) => formatMoney(amount, currency);
	const canView = session.can("giftcards.view").allowed;
	const canResendCards = session.can("giftcards.resend").allowed;
	const cards = canView ? await readOrderGiftCards(session, order) : null;
	const loaded = cards?.status === "ok" ? cards.data : null;
	const open = ["UNCONFIRMED", "UNFULFILLED"].includes(order.status);
	const unpaid = open && (order.chargeStatus === "NONE" || order.chargeStatus === "PARTIAL");
	const cancelled = order.status === "CANCELED" || order.status === "EXPIRED";
	const plan =
		loaded && cancelled
			? restorationPlan(order.id, loaded.used, parseRestorations(order.giftCardRestorations))
			: [];
	const toRestore = plan.filter((line) => line.state === "a-recrediter");
	const canResolve = session.can("giftcards.resolve").allowed;
	// « Écart carte cadeau » (value counted that no card paid) is shown and enforced by the order page
	// (`@studio/lib/giftcards/discrepancy`), for every staff member.
	const refundClaim = parseRefundClaim(order.giftCardRefund);
	const refundReview =
		refundClaim && !refundClaim.recorded ? refundClaim.cards.filter((entry) => entry.review) : [];
	const env = getStudioEnv();
	const canRefund =
		purchase &&
		order.status === "FULFILLED" &&
		session.can("giftcards.refund").allowed &&
		env.refundsEnabled &&
		Boolean(loaded?.bought.length) &&
		!refundClaim?.recorded &&
		refundReview.length === 0;
	const reasons = canRefund ? await readRefundReasons(session) : null;
	const balance =
		loaded?.bought.reduce((sum, card) => sum + (card.isActive ? card.currentBalance.amount : 0), 0) ?? 0;

	return (
		<CardSection title="Carte cadeau" icon={Gift}>
			{purchase ? (
				<div className="space-y-3 text-sm" data-testid="order-gift-card-purchase">
					<p className="text-foreground">
						Commande de carte cadeau : la boutique l&apos;émet et l&apos;envoie par e-mail dès que la commande
						est entièrement réglée. Rien à préparer ni à expédier.
					</p>
					{loaded ? (
						loaded.bought.length > 0 ? (
							<ul className="space-y-2">
								{loaded.bought.map((card) => {
									const status = GIFT_CARD_STATUSES[giftCardStatus(card)];
									return (
										<li
											key={card.id}
											className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-accent/30 px-3 py-2"
										>
											<Link
												href={`/cartes-cadeaux/${giftCardParam(card.id)}`}
												className="font-mono font-medium tracking-wider text-hibiscus underline underline-offset-2"
											>
												{maskedCode(card.last4CodeChars)}
											</Link>
											<span className="tabular-nums text-muted-foreground">
												{money(card.initialBalance.amount)} · solde {money(card.currentBalance.amount)}
											</span>
											<StatusBadge tone={status.tone}>{status.label}</StatusBadge>
											{codeSendState(card) === "non-confirme" ? (
												<div className="w-full">
													<CodeSendWarning
														canResend={canResendCards}
														cardHref={`/cartes-cadeaux/${giftCardParam(card.id)}`}
													/>
												</div>
											) : null}
										</li>
									);
								})}
							</ul>
						) : (
							<p className="text-muted-foreground">Pas encore émise : en attente du paiement complet.</p>
						)
					) : canView ? (
						<p className="text-muted-foreground">
							Les cartes émises n&apos;ont pas pu être chargées. Rechargez la page.
						</p>
					) : null}
					{refundClaim?.recorded ? (
						<p className="text-muted-foreground">Carte désactivée et solde non utilisé remboursé.</p>
					) : null}
					{refundReview.length > 0 && loaded ? (
						<div
							className="space-y-2 rounded-md border border-warning/40 bg-warning/10 p-3"
							data-testid="gift-card-refund-review"
						>
							<p className="font-medium text-foreground">Remboursement à vérifier</p>
							<p className="text-foreground">
								Le remboursement a été interrompu et l&apos;historique de la carte ne permet pas
								d&apos;établir avec certitude le montant retiré. Rien n&apos;a été enregistré ni refait.
								{canResolve ? "" : " La propriétaire vérifie l'historique et décide."}
							</p>
							{refundReview.map((entry) => {
								const card = loaded.bought.find((item) => item.id === entry.id);
								if (!card) return null;
								const movements = balanceMovementsAfter(card.events, entry.after ?? 0);
								return (
									<div key={entry.id} className="space-y-2">
										<p className="font-mono text-xs">{maskedCode(card.last4CodeChars)}</p>
										<MovementList movements={movements} money={money} />
										{canResolve ? (
											<ResolveRefundDialog
												orderNumber={order.number}
												cardId={entry.id}
												currency={currency}
												movements={movements.filter(
													(movement) => movement.type === "BALANCE_ADJUSTED" && movement.delta < 0,
												)}
											/>
										) : null}
									</div>
								);
							})}
						</div>
					) : null}
					{canRefund && reasons?.status === "ok" ? (
						<GiftCardRefundDialog
							orderNumber={order.number}
							currency={currency}
							balance={balance}
							reasons={reasons.data}
							resume={
								refundClaim
									? {
											amount: refundClaim.cards.every((entry) => entry.zeroed !== null)
												? refundClaim.cards.reduce((sum, entry) => sum + (entry.zeroed ?? 0), 0)
												: null,
											reference: refundClaim.reference ?? null,
											method: refundClaim.method ?? null,
										}
									: null
							}
						/>
					) : null}
				</div>
			) : null}

			{coverage > 0 ? (
				<div className="space-y-2 text-sm" data-testid="order-gift-card-used">
					<dl className="space-y-1.5">
						<div className="flex justify-between gap-3">
							<dt className="text-muted-foreground">Réglé par carte cadeau</dt>
							<dd className="font-medium tabular-nums">{money(coverage)}</dd>
						</div>
						{held !== null ? (
							<div className="flex justify-between gap-3">
								<dt className="text-muted-foreground">Reçu par Wave / Orange Money</dt>
								<dd className="font-medium tabular-nums">{money(held)}</dd>
							</div>
						) : null}
					</dl>
					{loaded
						? loaded.used.map((card) => (
								<p key={card.id} className="text-xs text-muted-foreground">
									<Link
										href={`/cartes-cadeaux/${giftCardParam(card.id)}`}
										className="font-mono underline underline-offset-2"
									>
										{maskedCode(card.last4CodeChars)}
									</Link>{" "}
									: {money(usedOnOrder(card.events, order.id))} utilisés sur cette commande · solde actuel{" "}
									{money(card.currentBalance.amount)}
								</p>
							))
						: null}
					<p className="text-xs text-muted-foreground">
						La valeur d&apos;une carte cadeau n&apos;est pas un encaissement : seul l&apos;argent reçu par
						Wave ou Orange Money l&apos;est.
					</p>
					{unpaid ? (
						<p
							className="rounded-md border border-warning/40 bg-warning/10 p-3 text-foreground"
							data-testid="gift-card-held"
						>
							Cette commande retient {money(coverage)} de carte cadeau tant qu&apos;elle n&apos;est ni réglée
							ni annulée. Si elle est annulée, recréditez la carte.
						</p>
					) : null}
					{cancelled && loaded ? (
						plan.length > 0 ? (
							<div className="space-y-2" data-testid="gift-card-restoration">
								{plan.map((line) => (
									<div key={line.cardId} className="space-y-2">
										<p className="text-foreground">
											{maskedCode(line.last4)} : {money(line.used)} ·{" "}
											{line.state === "recreditee"
												? "recréditée"
												: line.state === "en-cours"
													? "recrédit en cours"
													: line.state === "a-verifier"
														? "recrédit interrompu, à vérifier par la propriétaire"
														: line.retry
															? "recrédit interrompu, jamais appliqué d'après l'historique de la carte : à recréditer"
															: "à recréditer"}
										</p>
										{line.state === "a-verifier" ? (
											<div
												className="space-y-2 rounded-md border border-warning/40 bg-warning/10 p-3"
												data-testid="gift-card-restoration-review"
											>
												<p className="text-foreground">
													L&apos;historique de la carte ne permet pas de savoir avec certitude si ce recrédit
													a été appliqué : rien n&apos;est refait automatiquement. Mouvements de solde depuis
													le recrédit interrompu :
												</p>
												<MovementList movements={line.movements} money={money} />
												{canResolve ? (
													<ResolveRestorationButtons
														orderNumber={order.number}
														cardId={line.cardId}
														amount={line.used}
														currency={currency}
													/>
												) : (
													<p className="text-xs text-muted-foreground">La propriétaire vérifie et décide.</p>
												)}
											</div>
										) : null}
									</div>
								))}
								{toRestore.length > 0 && session.can("giftcards.restore").allowed ? (
									<RestoreGiftCardsButton
										orderNumber={order.number}
										amount={toRestore.reduce((sum, line) => sum + line.used, 0)}
										currency={currency}
									/>
								) : null}
							</div>
						) : null
					) : null}
				</div>
			) : null}
		</CardSection>
	);
}
