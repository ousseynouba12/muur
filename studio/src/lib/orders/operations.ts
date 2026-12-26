import "server-only";

import {
	OrderGapReferenceLookupDocument,
	OrderSettlementLookupDocument,
	StudioOrderCancelDocument,
	StudioOrderConfirmDocument,
	StudioOrderFulfillDocument,
	StudioOrderGrantRefundCreateDocument,
	StudioOrderMetadataDeleteDocument,
	StudioOrderMetadataUpdateDocument,
	StudioOrderPrivateMetadataDeleteDocument,
	StudioOrderPrivateMetadataUpdateDocument,
	StudioSettlementTransactionCreateDocument,
	StudioTransactionEventReportDocument,
	type StudioOrderFragment,
} from "@studio/gql/graphql";
import type { StaffSession } from "@studio/lib/auth/session";
import { audit } from "@studio/lib/audit";
import { getStudioEnv } from "@studio/lib/env";
import { formatMoney } from "@studio/lib/format";
import { readOrder, readRefundReasons, type LoadedOrder } from "@studio/lib/services/order";
import { withOrderLock, onceForRequest } from "./lock";
import { DELIVERY_REVIEW_KEY, reviewValue } from "@studio/lib/delivery/hold";
import {
	HELD_MESSAGE,
	orderDeliveryCheck,
	readChannelDeliverySettings,
} from "@studio/lib/delivery/order-check";
import { quoteHold } from "@studio/lib/delivery/quote-operations";
import { parsePartialNotices } from "@/lib/order-notifications/payment-confirmation";
import { fullPaymentEmailRecorded, parseResends } from "./notification-log";
import { markPickupReady, notifyPartialPayment, resendNotification } from "./notifications";
import { RESENDABLE, type NotificationKind } from "./notification-log";
import { refundedInFullFrom } from "./business-status";
import {
	GAP_BLOCK_MESSAGE,
	GAP_RECORD_KEY,
	GAP_UNREADABLE_MESSAGE,
	gapFromOrder,
	gapReferenceKey,
	gapRefundReferenceKey,
	gapRefundState,
	type GapResolution,
} from "@studio/lib/giftcards/discrepancy";
import { compareMoney, parseAmountInput } from "./money";
import {
	cancelEligibility,
	confirmEligibility,
	fulfilmentEligibility,
	METHOD_LABELS,
	orderFinance,
	planFulfilment,
	referenceKey,
	normalizeReference,
	refundReferenceKey,
	settlementContainer,
	SETTLEMENT_METHOD_KEY,
	SETTLEMENT_METHODS,
	validateRefund,
	validateSettlement,
	type FinanceInput,
	type RefundInput,
	type SettlementInput,
	type SettlementMethod,
} from "./settlement";

export type ActionResult =
	| { ok: true; message: string }
	| { ok: false; message: string; fieldErrors?: Record<string, string> };

/** Public-metadata wording of the fulfilment e-mail (written just before each orderFulfill). */
export const FULFIL_PARTIAL_KEY = "murideen_fulfil_partial";
export const FULFIL_FINAL_KEY = "murideen_fulfil_final";
/** Public-metadata wording of the refund e-mail (written just before each refund). */
export const REFUND_TOTAL_KEY = "murideen_refund_total_label";
export const REFUND_FULL_KEY = "murideen_refund_full";

/** Private-metadata key shared with the storefront's ORDER_FULLY_PAID webhook handler. */
export const PAYMENT_CONFIRMATION_CLAIM_KEY = "murideen.notifications.payment_confirmation";
/** Public-metadata labels read by the « Commande annulée » e-mail template. */
export const CANCEL_PAID_LABEL = "murideen_cancel_paid_label";
export const CANCEL_PAID_PARTIAL = "murideen_cancel_paid_partial";

/**
 * A claim Studio wrote before a payment that, according to Saleor, never completed the order
 * (the payment failed or was lost). Left in place it would make the storefront skip the
 * « Paiement confirmé » e-mail if the order were later paid another way.
 */
/** « Paiement confirmé » already sent (partial-payment e-mails and resends share its Saleor event). */
const paymentEmailRecorded = (order: {
	events: readonly { type?: string | null; emailType?: string | null }[];
	partialNotices?: string | null;
	notificationResends?: string | null;
}) =>
	fullPaymentEmailRecorded(
		order.events,
		parsePartialNotices(order.partialNotices),
		parseResends(order.notificationResends),
	);

export function isStaleStudioClaim(order: {
	paymentClaim?: string | null;
	partialNotices?: string | null;
	notificationResends?: string | null;
	chargeStatus: string;
	events: readonly { type?: string | null; emailType?: string | null }[];
}): boolean {
	if (!order.paymentClaim) return false;
	if (order.chargeStatus === "FULL" || order.chargeStatus === "OVERCHARGED") return false;
	// Partial-payment e-mails share the event: only one beyond them is the full-payment e-mail.
	if (paymentEmailRecorded(order)) return false;
	try {
		return (JSON.parse(order.paymentClaim) as { via?: string }).via === "studio_settlement";
	} catch {
		return false;
	}
}

const SALEOR_DOWN: ActionResult = {
	ok: false,
	message: "Le service est momentanément indisponible. Rien n'a été modifié ; réessayez.",
};
const UNCERTAIN: ActionResult = {
	ok: false,
	message: "L'opération n'a pas été confirmée. Rechargez la commande pour vérifier avant de réessayer.",
};
const NOT_FOUND: ActionResult = { ok: false, message: "Commande introuvable dans cette boutique." };

type MutationError = { code: string; message?: string | null; field?: string | null };

function firstError(errors: readonly MutationError[] | null | undefined): MutationError | null {
	return errors?.[0] ?? null;
}

/** Saleor's error message is English and technical: map known codes, never echo raw text. */
function saleorRefusal(error: MutationError, fallback: string): ActionResult {
	const messages: Record<string, string> = {
		CANNOT_FULFILL_UNPAID_ORDER: "Une commande non réglée ne peut pas être expédiée.",
		INSUFFICIENT_STOCK: "Stock insuffisant dans l'entrepôt pour cette expédition.",
		FULFILL_ORDER_LINE: "La quantité dépasse ce qui reste à expédier.",
		CANNOT_CANCEL_ORDER: "Cette commande ne peut pas être annulée dans son état actuel.",
		INCORRECT_DETAILS: "Cette référence a déjà été enregistrée avec un autre montant.",
		AMOUNT_GREATER_THAN_AVAILABLE: "Le montant dépasse ce que ce règlement peut encore rembourser.",
		INCORRECT_CURRENCY: "La devise ne correspond pas à celle de la commande.",
	};
	return { ok: false, message: messages[error.code] ?? fallback };
}

function financeInput(order: StudioOrderFragment): FinanceInput | null {
	if (!order.total || !order.totalCharged || !order.totalBalance || !order.totalGrantedRefund) return null;
	return {
		status: order.status,
		chargeStatus: order.chargeStatus,
		total: order.total.gross,
		totalCharged: order.totalCharged,
		totalBalance: order.totalBalance,
		totalGrantedRefund: order.totalGrantedRefund,
		transactions: (order.transactions ?? []).map((t) => ({
			id: t.id,
			name: t.name,
			createdAt: t.createdAt,
			chargedAmount: t.chargedAmount,
			refundedAmount: t.refundedAmount,
			metadata: t.metadata,
		})),
	};
}

async function load(
	session: StaffSession,
	number: number,
	withMoney: boolean,
): Promise<LoadedOrder | ActionResult> {
	const result = await readOrder(session, number, { withMoney });
	if (result.status === "forbidden")
		return { ok: false, message: "Votre compte n'a pas accès à cette commande." };
	if (result.status !== "ok") return SALEOR_DOWN;
	return result.data ?? NOT_FOUND;
}
const isResult = (value: LoadedOrder | ActionResult): value is ActionResult => "ok" in value;

function rejected(session: StaffSession, action: string, number: number, message: string): ActionResult {
	audit("orders.action.rejected", { userId: session.identity.id, action, orderNumber: number });
	return { ok: false, message };
}

/** Holds the order lock while re-reading it: every check below uses the fresh state. */
async function onFreshOrder(
	session: StaffSession,
	number: number,
	withMoney: boolean,
	run: (loaded: LoadedOrder) => Promise<ActionResult>,
): Promise<ActionResult> {
	const first = await load(session, number, withMoney);
	if (isResult(first)) return first;
	return withOrderLock(first.order.id, async () => {
		const fresh = await load(session, number, withMoney);
		return isResult(fresh) ? fresh : run(fresh);
	});
}

/**
 * « Zone de livraison à vérifier »: payment confirmation and shipment wait while an order's
 * delivery area does not cover its address (src/lib/delivery/hold.ts). Unreadable → refused.
 */
async function deliveryHold(
	session: StaffSession,
	loaded: LoadedOrder,
	action: string,
): Promise<ActionResult | null> {
	const settings = await readChannelDeliverySettings(session, loaded.order.channel.slug);
	if (settings === undefined) return SALEOR_DOWN;
	const check = orderDeliveryCheck(settings, loaded);
	if (check.status === "held") {
		audit("orders.delivery.held", { userId: session.identity.id, action, orderNumber: loaded.order.number });
		return { ok: false, message: HELD_MESSAGE };
	}
	// « Tarif sur devis »: nothing is paid or shipped before the delivery fee is final.
	return quoteHold(session, loaded.order.id, loaded.order.number, action);
}

/** The payments role accepts an order whose delivery area did not match (audited, private metadata). */
export function acceptDeliveryArea(session: StaffSession, number: number): Promise<ActionResult> {
	if (!session.can("orders.deliveryReview").allowed)
		return Promise.resolve(
			rejected(session, "delivery-review", number, "Votre compte ne peut pas prendre cette décision."),
		);
	return onFreshOrder(session, number, false, async (loaded) => {
		const settings = await readChannelDeliverySettings(session, loaded.order.channel.slug);
		if (settings === undefined) return SALEOR_DOWN;
		const check = orderDeliveryCheck(settings, loaded);
		if (check.status !== "held")
			return { ok: true, message: "Rien à vérifier : la livraison de cette commande est valide." };
		const written = await session.saleor(StudioOrderPrivateMetadataUpdateDocument, {
			variables: {
				id: loaded.order.id,
				input: [{ key: DELIVERY_REVIEW_KEY, value: reviewValue(session.identity.id) }],
			},
		});
		if (!written.ok || (written.data.updatePrivateMetadata?.errors.length ?? 0) > 0) return SALEOR_DOWN;
		audit("orders.delivery.accepted", { userId: session.identity.id, orderNumber: number, kind: check.kind });
		return {
			ok: true,
			message:
				check.kind === "free"
					? `Livraison offerte acceptée pour la commande n° ${loaded.order.number}. Les montants de la commande ne changent pas.`
					: `Zone de livraison acceptée pour la commande n° ${loaded.order.number}. Les frais de la commande ne changent pas.`,
		};
	});
}

// ---------------------------------------------------------------------------
// Confirm, cancel, fulfil
// ---------------------------------------------------------------------------

export function confirmOrder(session: StaffSession, number: number): Promise<ActionResult> {
	return onFreshOrder(session, number, false, async (loaded) => {
		const { order } = loaded;
		const eligibility = confirmEligibility(order);
		if (!eligibility.ok) return rejected(session, "confirm", number, eligibility.reason);
		// A delivery request is confirmed with its fee (« Confirmer les frais »), never this way:
		// the « Commande confirmée » e-mail would go out without the final amount.
		const quote = await quoteHold(session, order.id, order.number, "confirm");
		if (quote) return quote;
		const result = await session.saleor(StudioOrderConfirmDocument, { variables: { id: order.id } });
		if (!result.ok) return UNCERTAIN;
		const error = firstError(result.data.orderConfirm?.errors);
		if (error) return saleorRefusal(error, "La confirmation a été refusée.");
		audit("orders.confirmed", { userId: session.identity.id, orderNumber: number });
		return {
			ok: true,
			message: `Commande n° ${order.number} confirmée. Le client reçoit l'e-mail « Commande confirmée ».`,
		};
	});
}

export function cancelOrder(session: StaffSession, number: number): Promise<ActionResult> {
	return onFreshOrder(session, number, true, async ({ order }) => {
		const eligibility = cancelEligibility({ status: order.status, fulfillments: order.fulfillments });
		if (!eligibility.ok) return rejected(session, "cancel", number, eligibility.reason);
		// The « Commande annulée » e-mail must say whether money was received and is still to be
		// refunded; Saleor's e-mail payload has no payment state, so Studio writes French labels.
		const finance = financeInput(order);
		const held = finance ? orderFinance(finance).held : 0;
		const labels = (paid: boolean) => [
			{ key: CANCEL_PAID_LABEL, value: paid ? formatMoney(held, order.channel.currencyCode) : "" },
			{ key: CANCEL_PAID_PARTIAL, value: paid && order.chargeStatus === "PARTIAL" ? "true" : "" },
		];
		const labelled = await session.saleor(StudioOrderMetadataUpdateDocument, {
			variables: { id: order.id, input: labels(held > 0) },
		});
		if (!labelled.ok || (labelled.data.updateMetadata?.errors.length ?? 0) > 0) return SALEOR_DOWN;
		const result = await session.saleor(StudioOrderCancelDocument, { variables: { id: order.id } });
		if (!result.ok) return UNCERTAIN;
		const error = firstError(result.data.orderCancel?.errors);
		if (error) {
			// Not cancelled: never leave payment labels behind for a later cancellation.
			await session.saleor(StudioOrderMetadataUpdateDocument, {
				variables: { id: order.id, input: labels(false) },
			});
			return saleorRefusal(error, "L'annulation a été refusée.");
		}
		audit("orders.canceled", { userId: session.identity.id, orderNumber: number });
		return {
			ok: true,
			message:
				held > 0
					? `Commande annulée et stock libéré. Aucun remboursement n'a été fait : ${formatMoney(held, order.channel.currencyCode)} reste à rembourser au client.`
					: "Commande annulée et stock libéré.",
		};
	});
}

export type FulfilInput = {
	lines: Record<string, number>;
	trackingNumber: string;
	notifyCustomer: boolean;
	requestId: string | null;
};

/**
 * « Écart carte cadeau »: gift card value counted on the order that no card was debited for.
 * Preparation, shipment, pickup readiness and handover wait until it is settled (fail closed).
 */
function gapHold(session: StaffSession, loaded: LoadedOrder, action: string): ActionResult | null {
	const gap = gapFromOrder(loaded.order);
	if (gap.state === "unreadable") return { ok: false, message: GAP_UNREADABLE_MESSAGE };
	if (gap.state !== "open") return null;
	audit("giftcards.gap.blocked", { userId: session.identity.id, action, orderNumber: loaded.order.number });
	return { ok: false, message: GAP_BLOCK_MESSAGE };
}

export function fulfilOrder(
	session: StaffSession,
	number: number,
	input: FulfilInput,
): Promise<ActionResult> {
	return onceForRequest(input.requestId, () =>
		onFreshOrder(session, number, false, async (loaded) => {
			const { order, channel } = loaded;
			// A gift card is issued by Saleor itself once the order is fully paid: nothing to ship.
			if (order.lines.some((line) => line.variant?.product?.productType?.kind === "GIFT_CARD"))
				return rejected(
					session,
					"fulfil",
					number,
					"Une carte cadeau est émise automatiquement après le paiement : rien à expédier.",
				);
			const held = await deliveryHold(session, loaded, "fulfil");
			if (held) return held;
			const gapHeld = gapHold(session, loaded, "fulfil");
			if (gapHeld) return gapHeld;
			// Re-read under the lock: a refund recorded since the page was opened blocks shipping.
			const eligibility = fulfilmentEligibility({
				status: order.status,
				chargeStatus: order.chargeStatus,
				refundedInFull: refundedInFullFrom(order.preparationCharged, order.preparationRefunded),
			});
			if (!eligibility.ok) return rejected(session, "fulfil", number, eligibility.reason);
			const tracking = input.trackingNumber.trim();
			if (tracking.length > 100 || /[<>]/.test(tracking)) {
				return {
					ok: false,
					message: "Numéro de suivi invalide.",
					fieldErrors: { trackingNumber: "100 caractères au plus." },
				};
			}
			const plan = planFulfilment(
				order.lines.map((line) => ({
					id: line.id,
					quantityToFulfill: line.quantityToFulfill,
					allocations: line.allocations ?? [],
					stocks: line.variant?.stocks ?? [],
				})),
				input.lines,
				new Set(channel.warehouses.map((warehouse) => warehouse.id)),
			);
			if (!plan.ok) return rejected(session, "fulfil", number, plan.message);
			// Wording of the e-mail Saleor sends for this fulfilment (read by Saleor in the same
			// orderFulfill call, under this order's lock): partial, final after an earlier one, or all.
			if (input.notifyCustomer) {
				const thisTime = plan.plan.reduce(
					(sum, line) => sum + line.stocks.reduce((s, st) => s + st.quantity, 0),
					0,
				);
				const remainingAfter = order.lines.reduce((sum, line) => sum + line.quantityToFulfill, 0) - thisTime;
				const before = order.lines.reduce((sum, line) => sum + line.quantityFulfilled, 0);
				const marked = await session.saleor(StudioOrderMetadataUpdateDocument, {
					variables: {
						id: order.id,
						input: [
							{ key: FULFIL_PARTIAL_KEY, value: remainingAfter > 0 ? "1" : "" },
							{ key: FULFIL_FINAL_KEY, value: remainingAfter <= 0 && before > 0 ? "1" : "" },
						],
					},
				});
				if (!marked.ok || (marked.data.updateMetadata?.errors.length ?? 0) > 0) return SALEOR_DOWN;
			}
			const result = await session.saleor(StudioOrderFulfillDocument, {
				variables: {
					id: order.id,
					input: {
						lines: plan.plan,
						notifyCustomer: input.notifyCustomer,
						allowStockToBeExceeded: false,
						trackingNumber: tracking || undefined,
					},
				},
			});
			if (!result.ok) return UNCERTAIN;
			const error = firstError(result.data.orderFulfill?.errors);
			if (error) return saleorRefusal(error, "L'expédition a été refusée.");
			const shipped = plan.plan.reduce(
				(sum, line) => sum + line.stocks.reduce((s, stock) => s + stock.quantity, 0),
				0,
			);
			audit("orders.fulfilled", {
				userId: session.identity.id,
				orderNumber: number,
				items: shipped,
				notified: input.notifyCustomer,
			});
			return {
				ok: true,
				message: `${shipped} article${shipped > 1 ? "s" : ""} expédié${shipped > 1 ? "s" : ""}.${input.notifyCustomer ? " Le client est prévenu par e-mail." : ""}`,
			};
		}),
	);
}

// ---------------------------------------------------------------------------
// Settlement
// ---------------------------------------------------------------------------

function enabledMethods(loaded: LoadedOrder): SettlementMethod[] {
	const settings = loaded.channel.settlement;
	return [settings.wave.enabled ? "wave" : null, settings.orangeMoney.enabled ? "orange_money" : null].filter(
		(m): m is SettlementMethod => m !== null,
	);
}

async function referenceUsedElsewhere(
	session: StaffSession,
	loaded: LoadedOrder,
	key: string,
): Promise<{ number: string } | null | "error"> {
	const result = await session.saleor(OrderSettlementLookupDocument, {
		variables: { channelId: loaded.channel.id, key },
	});
	if (!result.ok) return "error";
	const other = (result.data.orders?.edges ?? [])
		.map(({ node }) => node)
		.find((node) => node.id !== loaded.order.id);
	return other ? { number: other.number } : null;
}

/** An order of the store channel whose gap payment used this reference (public metadata index). */
async function gapReferenceUse(
	session: StaffSession,
	loaded: LoadedOrder,
	key: string,
): Promise<{ number: string } | null | "error"> {
	const result = await session.saleor(OrderGapReferenceLookupDocument, {
		variables: { channelId: loaded.channel.id, key },
	});
	if (!result.ok) return "error";
	const other = (result.data.orders?.edges ?? [])[0]?.node;
	return other ? { number: other.number } : null;
}

/** The order's settlement transaction for a method, created once (race-safe: oldest wins). */
async function ensureContainer(
	session: StaffSession,
	number: number,
	loaded: LoadedOrder,
	method: SettlementMethod,
) {
	const finance = financeInput(loaded.order);
	const existing = finance ? settlementContainer(finance.transactions, method) : null;
	if (existing) return existing;
	const created = await session.saleor(StudioSettlementTransactionCreateDocument, {
		variables: {
			orderId: loaded.order.id,
			transaction: {
				name: `Règlement manuel ${METHOD_LABELS[method]}`,
				message: "Règlements vérifiés par le commerçant (MURIDEEN Studio)",
				availableActions: [],
				metadata: [{ key: SETTLEMENT_METHOD_KEY, value: method }],
				paymentMethodDetails: { other: { name: METHOD_LABELS[method] } },
			},
		},
	});
	if (!created.ok || (created.data.transactionCreate?.errors.length ?? 0) > 0) return null;
	// Re-read: if a concurrent request created one too, both use the oldest.
	const again = await load(session, number, true);
	if (isResult(again)) return null;
	const refreshed = financeInput(again.order);
	return refreshed ? settlementContainer(refreshed.transactions, method) : null;
}

export function recordSettlement(
	session: StaffSession,
	number: number,
	input: SettlementInput,
): Promise<ActionResult> {
	return onFreshOrder(session, number, true, async (loaded) => {
		const { order } = loaded;
		const finance = financeInput(order);
		if (!finance) return { ok: false, message: "Votre compte n'a pas accès aux montants de cette commande." };
		const held = await deliveryHold(session, loaded, "settlement");
		if (held) return held;
		const checked = validateSettlement(input, finance, enabledMethods(loaded));
		if (!checked.ok) {
			if (checked.message)
				audit("orders.action.rejected", {
					userId: session.identity.id,
					action: "settlement",
					orderNumber: number,
				});
			return {
				ok: false,
				message: checked.message ?? "Vérifiez les champs signalés.",
				fieldErrors: checked.errors,
			};
		}
		const { method, amount, reference, completesPayment } = checked.value;
		const key = referenceKey(method, reference);
		// A reference identifies one transfer, whatever the method it is entered under.
		const keys = SETTLEMENT_METHODS.map((m) => referenceKey(m, reference));

		// Already on this order (Saleor de-duplicates per transaction, so check every method).
		if (finance.transactions.some((t) => t.metadata.some((m) => keys.includes(m.key)))) {
			audit("orders.settlement.duplicate", { userId: session.identity.id, orderNumber: number });
			return {
				ok: false,
				message: "Ce règlement est déjà enregistré sur cette commande : rien n'a été ajouté.",
				fieldErrors: { reference: "Référence déjà enregistrée." },
			};
		}
		// Already recorded as a gift card gap payment (any order) → refuse.
		for (const method of SETTLEMENT_METHODS) {
			const gapUse = await gapReferenceUse(session, loaded, gapReferenceKey(method, reference));
			if (gapUse === "error") return SALEOR_DOWN;
			if (gapUse) {
				audit("orders.settlement.duplicate", {
					userId: session.identity.id,
					orderNumber: number,
					otherOrder: gapUse.number,
				});
				return {
					ok: false,
					message: `Cette référence est déjà enregistrée comme règlement d'un écart carte cadeau (commande n° ${gapUse.number}).`,
					fieldErrors: { reference: "Référence déjà utilisée." },
				};
			}
		}
		// Already on another order of the store → refuse.
		for (const candidate of keys) {
			const elsewhere = await referenceUsedElsewhere(session, loaded, candidate);
			if (elsewhere === "error") return SALEOR_DOWN;
			if (elsewhere) {
				audit("orders.settlement.duplicate", {
					userId: session.identity.id,
					orderNumber: number,
					otherOrder: elsewhere.number,
				});
				return {
					ok: false,
					message: `Cette référence est déjà enregistrée sur la commande n° ${elsewhere.number}.`,
					fieldErrors: { reference: "Référence déjà utilisée." },
				};
			}
		}

		// Saleor confirms an unconfirmed order by itself when money arrives (channel setting),
		// without the "Commande confirmée" e-mail. Confirm explicitly first so the e-mail goes out.
		if (order.status === "UNCONFIRMED" && order.channel.orderSettings.automaticallyConfirmAllNewOrders) {
			const confirmed = await session.saleor(StudioOrderConfirmDocument, { variables: { id: order.id } });
			if (!confirmed.ok) return UNCERTAIN;
			const error = firstError(confirmed.data.orderConfirm?.errors);
			if (error)
				return saleorRefusal(
					error,
					"La confirmation de la commande a été refusée ; le règlement n'a pas été enregistré.",
				);
			audit("orders.confirmed", { userId: session.identity.id, orderNumber: number, via: "settlement" });
		}

		const container = await ensureContainer(session, number, loaded, method);
		if (!container) return SALEOR_DOWN;

		// Full payment: Saleor sends "Paiement confirmé" itself (transaction flow) and also fires
		// ORDER_FULLY_PAID. Claim the storefront's notification key first so its webhook does
		// not send a second e-mail.
		const alreadySent = paymentEmailRecorded(order);
		// Recovery: a claim left by an earlier attempt whose payment never landed is removed
		// before a partial payment (or replaced before a completing one).
		const stale = isStaleStudioClaim(order);
		if (stale && !completesPayment) {
			const released = await session.saleor(StudioOrderPrivateMetadataDeleteDocument, {
				variables: { id: order.id, keys: [PAYMENT_CONFIRMATION_CLAIM_KEY] },
			});
			if (!released.ok) return SALEOR_DOWN;
		}
		let wroteClaim = false;
		if (completesPayment && (!order.paymentClaim || stale) && !alreadySent) {
			const claim = await session.saleor(StudioOrderPrivateMetadataUpdateDocument, {
				variables: {
					id: order.id,
					input: [
						{
							key: PAYMENT_CONFIRMATION_CLAIM_KEY,
							value: JSON.stringify({ at: new Date().toISOString(), via: "studio_settlement", reference }),
						},
					],
				},
			});
			if (!claim.ok || (claim.data.updatePrivateMetadata?.errors.length ?? 0) > 0) return SALEOR_DOWN;
			wroteClaim = true;
		}
		const releaseClaim = async () => {
			if (!wroteClaim) return;
			await session.saleor(StudioOrderPrivateMetadataDeleteDocument, {
				variables: { id: order.id, keys: [PAYMENT_CONFIRMATION_CLAIM_KEY] },
			});
		};

		const report = await session.saleor(StudioTransactionEventReportDocument, {
			variables: {
				transactionId: container.id,
				type: "CHARGE_SUCCESS",
				pspReference: reference,
				amount,
				message: `Règlement ${METHOD_LABELS[method]} vérifié par le commerçant`,
				metadata: [{ key, value: String(amount) }],
			},
		});
		// Transport failure: the payment may or may not have landed. Ask Saleor.
		if (!report.ok) {
			const after = await load(session, number, true);
			// Still unknown: keep the claim (harmless if the payment landed; removed by the
			// next settlement if it did not) and ask the merchant to reload.
			if (isResult(after)) return UNCERTAIN;
			const landed = (after.order.transactions ?? []).some((t) => t.metadata.some((m) => m.key === key));
			if (!landed) {
				await releaseClaim();
				return {
					ok: false,
					message: "Le règlement n'a pas été enregistré : le service n'a pas répondu. Vous pouvez réessayer.",
				};
			}
			audit("orders.settlement.recorded", {
				userId: session.identity.id,
				orderNumber: number,
				method,
				amount,
				completesPayment,
				confirmedAfterTimeout: true,
			});
			const note = completesPayment
				? ""
				: await notifyPartialPayment(session, number, {
						reference: key,
						amount,
						method: METHOD_LABELS[method],
					});
			return {
				ok: true,
				message: `${formatMoney(amount, finance.total.currency)} enregistré par ${METHOD_LABELS[method]}.${note}`,
			};
		}
		const payload = report.data.transactionEventReport;
		const error = firstError(payload?.errors);
		if (error || !payload) {
			await releaseClaim();
			return error ? saleorRefusal(error, "L'enregistrement du règlement a été refusé.") : SALEOR_DOWN;
		}
		if (payload.alreadyProcessed) {
			audit("orders.settlement.duplicate", { userId: session.identity.id, orderNumber: number, method });
			return { ok: true, message: "Ce règlement était déjà enregistré : rien n'a été ajouté." };
		}
		audit("orders.settlement.recorded", {
			userId: session.identity.id,
			orderNumber: number,
			method,
			amount,
			completesPayment,
		});
		const formatted = formatMoney(amount, finance.total.currency);
		// Partial payment: one « Paiement reçu » e-mail, with Saleor's figures (the payment that
		// completes the order gets Saleor's own « Paiement confirmé » instead — never both).
		const note = completesPayment
			? ""
			: await notifyPartialPayment(session, number, {
					reference: key,
					amount,
					method: METHOD_LABELS[method],
				});
		return {
			ok: true,
			message: completesPayment
				? `${formatted} enregistré par ${METHOD_LABELS[method]}. La commande est entièrement réglée ; le client reçoit « Paiement confirmé ».`
				: `${formatted} enregistré par ${METHOD_LABELS[method]}. Reste à régler : ${formatMoney(orderFinance(finance).outstanding - amount, finance.total.currency)}. La cliente reçoit « Paiement reçu ».${note}`,
		};
	});
}

// ---------------------------------------------------------------------------
// Refund
// ---------------------------------------------------------------------------

/** Gift card purchase: lines of MURIDEEN's gift card product type (Saleor issues the cards). */
const isGiftCardOrder = (order: StudioOrderFragment) =>
	order.lines.length > 0 &&
	order.lines.every((line) => line.variant?.product?.productType?.kind === "GIFT_CARD");

export function recordRefund(
	session: StaffSession,
	number: number,
	input: RefundInput,
	/** Set only by « Rembourser la carte cadeau »: the card is deactivated and this balance zeroed. */
	options: { giftCardRefund?: number } = {},
): Promise<ActionResult> {
	if (!getStudioEnv().refundsEnabled) {
		return Promise.resolve({
			ok: false,
			message: "L'enregistrement des remboursements n'est pas encore activé (modèle d'e-mail à installer).",
		});
	}
	return onFreshOrder(session, number, true, async (loaded) => {
		const { order } = loaded;
		const finance = financeInput(order);
		if (!finance) return { ok: false, message: "Votre compte n'a pas accès aux montants de cette commande." };
		// A purchased gift card is refunded only once deactivated, for its unused balance.
		if (isGiftCardOrder(order) && options.giftCardRefund === undefined)
			return rejected(
				session,
				"refund",
				number,
				"Pour une carte cadeau, utilisez « Rembourser la carte cadeau » : la carte est d'abord désactivée.",
			);
		if (
			options.giftCardRefund !== undefined &&
			Math.abs((input.amount ?? 0) - options.giftCardRefund) > 0.0005
		)
			return { ok: false, message: "Le montant ne correspond pas au solde non utilisé de la carte." };
		// A retry of a refund already recorded (same reference) is recognised before any other check:
		// once recorded, nothing may remain to refund, and the retry must still say so plainly.
		const early = normalizeReference(input.reference);
		if (
			early &&
			finance.transactions.some((t) => t.metadata.some((m) => m.key === refundReferenceKey(early)))
		) {
			audit("orders.refund.duplicate", { userId: session.identity.id, orderNumber: number });
			return { ok: true, message: "Ce remboursement était déjà enregistré : rien n'a été ajouté." };
		}
		const reasons = await readRefundReasons(session);
		if (reasons.status !== "ok") return SALEOR_DOWN;
		const checked = validateRefund(input, finance, {
			reasons: reasons.data.required ? reasons.data.options : null,
		});
		if (!checked.ok)
			return {
				ok: false,
				message: checked.message ?? "Vérifiez les champs signalés.",
				fieldErrors: checked.errors,
			};
		const { method, amount, reference, reason, reasonReferenceId, transaction } = checked.value;
		const key = refundReferenceKey(reference);

		if (finance.transactions.some((t) => t.metadata.some((m) => m.key === key))) {
			audit("orders.refund.duplicate", { userId: session.identity.id, orderNumber: number });
			return { ok: true, message: "Ce remboursement était déjà enregistré : rien n'a été ajouté." };
		}
		const elsewhere = await referenceUsedElsewhere(session, loaded, key);
		const gapRefundUse = await gapReferenceUse(session, loaded, gapRefundReferenceKey(reference));
		if (elsewhere === "error" || gapRefundUse === "error") return SALEOR_DOWN;
		const usedOn = elsewhere ?? gapRefundUse;
		if (usedOn) {
			return {
				ok: false,
				message: `Cette référence de remboursement est déjà enregistrée sur la commande n° ${usedOn.number}.`,
				fieldErrors: { reference: "Référence déjà utilisée." },
			};
		}

		// 1. Granted refund: lowers what the customer owes by this amount, with the reason.
		//    Found again by its reference on a retry, so it is never created twice.
		const tag = `[réf. ${reference}]`;
		const granted = (order.grantedRefunds ?? []).some((g) => g.reason?.includes(tag));
		if (!granted) {
			const grant = await session.saleor(StudioOrderGrantRefundCreateDocument, {
				variables: {
					orderId: order.id,
					input: {
						amount,
						reason: `${reason} ${tag}`,
						transactionId: transaction.id,
						...(reasonReferenceId ? { reasonReference: reasonReferenceId } : {}),
					},
				},
			});
			if (!grant.ok) return UNCERTAIN;
			const error = firstError(grant.data.orderGrantRefundCreate?.errors);
			if (error) return saleorRefusal(error, "Le remboursement a été refusé.");
		}

		// 2. Labels for the French e-mail Saleor sends when the refund is recorded.
		await session.saleor(StudioOrderMetadataUpdateDocument, {
			variables: {
				id: order.id,
				input: [
					{ key: "murideen_refund_label", value: formatMoney(amount, finance.total.currency) },
					{ key: "murideen_refund_method_label", value: METHOD_LABELS[method] },
					// Cumulative after this refund, and « total » when nothing received remains held
					// (Saleor's figures as read under this order's lock).
					{
						key: REFUND_TOTAL_KEY,
						value: formatMoney(orderFinance(finance).refunded + amount, finance.total.currency),
					},
					{ key: REFUND_FULL_KEY, value: orderFinance(finance).held - amount <= 0.0005 ? "1" : "" },
				],
			},
		});

		// 3. The money movement itself (de-duplicated by Saleor per reference).
		const report = await session.saleor(StudioTransactionEventReportDocument, {
			variables: {
				transactionId: transaction.id,
				type: "REFUND_SUCCESS",
				pspReference: reference,
				amount,
				message: `Remboursement ${METHOD_LABELS[method]} effectué par le commerçant — ${reason}`,
				metadata: [{ key, value: String(amount) }],
			},
		});
		if (!report.ok) return UNCERTAIN;
		const error = firstError(report.data.transactionEventReport?.errors);
		if (error) return saleorRefusal(error, "L'enregistrement du remboursement a été refusé.");
		if (report.data.transactionEventReport?.alreadyProcessed) {
			return { ok: true, message: "Ce remboursement était déjà enregistré : rien n'a été ajouté." };
		}
		audit("orders.refund.recorded", { userId: session.identity.id, orderNumber: number, method, amount });
		return {
			ok: true,
			message: `Remboursement de ${formatMoney(amount, finance.total.currency)} enregistré. Aucun article n'a été remis en stock.`,
		};
	});
}

// ---------------------------------------------------------------------------
// Pickup readiness (« Prête au retrait »): Studio state + one e-mail, no Saleor fulfilment
// ---------------------------------------------------------------------------

export function markOrderReadyForPickup(
	session: StaffSession,
	number: number,
	requestId: string | null,
): Promise<ActionResult> {
	if (!session.can("orders.fulfill").allowed)
		return Promise.resolve(
			rejected(session, "pickup-ready", number, "Votre compte ne peut pas préparer les commandes."),
		);
	return onceForRequest(requestId, () =>
		onFreshOrder(session, number, false, async (loaded) => {
			const held = await deliveryHold(session, loaded, "pickup-ready");
			if (held) return held;
			const gapHeld = gapHold(session, loaded, "pickup-ready");
			if (gapHeld) return gapHeld;
			const refundedInFull = refundedInFullFrom(
				loaded.order.preparationCharged,
				loaded.order.preparationRefunded,
			);
			const result = await markPickupReady(session, loaded, refundedInFull);
			return result.ok
				? { ok: true, message: result.message }
				: rejected(session, "pickup-ready", number, result.message);
		}),
	);
}

// ---------------------------------------------------------------------------
// Resend a customer e-mail (« Notifications de la cliente »): the e-mail only
// ---------------------------------------------------------------------------

export function resendOrderNotification(
	session: StaffSession,
	number: number,
	input: { kind: string; ref: string | null; requestId: string | null },
): Promise<ActionResult> {
	const kind = input.kind as NotificationKind;
	if (!RESENDABLE.includes(kind))
		return Promise.resolve({ ok: false, message: "Cet e-mail ne peut pas être renvoyé." });
	const allowed =
		session.can("orders.resendEmail").allowed ||
		(kind === "pickup_ready" && session.can("orders.fulfill").allowed);
	if (!allowed)
		return Promise.resolve(
			rejected(session, "resend-email", number, "Votre compte ne peut pas renvoyer cet e-mail."),
		);
	return onceForRequest(input.requestId, () =>
		onFreshOrder(session, number, false, async (loaded) => {
			// Telling the customer to come and collect is pickup readiness: blocked like it.
			if (kind === "pickup_ready") {
				const gapHeld = gapHold(session, loaded, "resend-pickup-ready");
				if (gapHeld) return gapHeld;
			}
			return resendNotification(session, loaded, kind, input.ref);
		}),
	);
}

// ---------------------------------------------------------------------------
// « Écart carte cadeau »: settle the uncovered amount (customer payment or accepted loss)
// ---------------------------------------------------------------------------

const GAP_NONE: ActionResult = {
	ok: false,
	message: "Aucun écart carte cadeau à régler sur cette commande : rien n'a été modifié.",
};

const staffName = (session: StaffSession) =>
	[session.identity.firstName, session.identity.lastName].filter(Boolean).join(" ") || null;

/**
 * The customer paid the uncovered amount (Wave / Orange Money, checked by the merchant). Recorded by
 * Studio (order private metadata + audit), not as a Saleor transaction: Saleor already counts this
 * order as fully paid, so a transaction would read as an overpayment to refund.
 */
export function recordGapPayment(
	session: StaffSession,
	number: number,
	input: { method: string; amount: string; reference: string; requestId: string | null },
): Promise<ActionResult> {
	if (!session.can("giftcards.gap.settle").allowed)
		return Promise.resolve(
			rejected(session, "gap-payment", number, "Votre compte ne peut pas enregistrer ce règlement."),
		);
	return onceForRequest(input.requestId, () =>
		onFreshOrder(session, number, true, async (loaded) => {
			const { order } = loaded;
			const gap = gapFromOrder(order);
			if (gap.state === "unreadable") return { ok: false, message: GAP_UNREADABLE_MESSAGE };
			if (gap.state !== "open") return GAP_NONE;
			const currency = order.channel.currencyCode;
			const method = (SETTLEMENT_METHODS as readonly string[]).includes(input.method)
				? (input.method as SettlementMethod)
				: null;
			const reference = normalizeReference(input.reference);
			const amount = parseAmountInput(input.amount, currency);
			const fieldErrors: Record<string, string> = {};
			if (!method) fieldErrors.method = "Choisissez Wave ou Orange Money.";
			if (!reference) fieldErrors.reference = "Référence de transaction invalide.";
			if (amount === null) fieldErrors.amount = "Montant invalide.";
			else if (compareMoney(amount, gap.uncovered, currency) !== 0)
				fieldErrors.amount = `Le montant doit être exactement l'écart : ${formatMoney(gap.uncovered, currency)}.`;
			if (!method || !reference || amount === null || Object.keys(fieldErrors).length > 0)
				return { ok: false, message: "Vérifiez les champs signalés.", fieldErrors };

			// A reference identifies one transfer: never on a settlement or another gap payment.
			const finance = financeInput(order);
			const settlementKeys = SETTLEMENT_METHODS.map((m) => referenceKey(m, reference));
			if (finance?.transactions.some((t) => t.metadata.some((m) => settlementKeys.includes(m.key)))) {
				audit("giftcards.gap.duplicate", { userId: session.identity.id, orderNumber: number });
				return {
					ok: false,
					message: "Cette référence est déjà enregistrée comme règlement de cette commande.",
					fieldErrors: { reference: "Référence déjà utilisée." },
				};
			}
			for (const m of SETTLEMENT_METHODS) {
				const elsewhere = await referenceUsedElsewhere(session, loaded, referenceKey(m, reference));
				const gapUse = await gapReferenceUse(session, loaded, gapReferenceKey(m, reference));
				if (elsewhere === "error" || gapUse === "error") return SALEOR_DOWN;
				const other = elsewhere ?? gapUse;
				if (other) {
					audit("giftcards.gap.duplicate", {
						userId: session.identity.id,
						orderNumber: number,
						otherOrder: other.number,
					});
					return {
						ok: false,
						message: `Cette référence est déjà enregistrée sur la commande n° ${other.number}.`,
						fieldErrors: { reference: "Référence déjà utilisée." },
					};
				}
			}

			// Index first (claims the reference), then the record. A failed record releases the index.
			const indexKey = gapReferenceKey(method, reference);
			const indexed = await session.saleor(StudioOrderMetadataUpdateDocument, {
				variables: { id: order.id, input: [{ key: indexKey, value: String(order.number) }] },
			});
			if (!indexed.ok || (indexed.data.updateMetadata?.errors.length ?? 0) > 0) return SALEOR_DOWN;
			const resolution: GapResolution = {
				kind: "paid",
				amount: gap.uncovered,
				method,
				reference,
				at: new Date().toISOString(),
				by: session.identity.id,
				byName: staffName(session),
			};
			const saved = await session.saleor(StudioOrderPrivateMetadataUpdateDocument, {
				variables: { id: order.id, input: [{ key: GAP_RECORD_KEY, value: JSON.stringify(resolution) }] },
			});
			if (!saved.ok || (saved.data.updatePrivateMetadata?.errors.length ?? 0) > 0) {
				await session.saleor(StudioOrderMetadataDeleteDocument, {
					variables: { id: order.id, keys: [indexKey] },
				});
				return UNCERTAIN;
			}
			audit("giftcards.gap.paid", {
				userId: session.identity.id,
				orderNumber: number,
				method,
				amount: gap.uncovered,
			});
			return {
				ok: true,
				message: `Écart de ${formatMoney(gap.uncovered, currency)} réglé par ${METHOD_LABELS[method]} (référence ${reference}) : la préparation est débloquée.`,
			};
		}),
	);
}

/** The owner accepts the loss of the uncovered amount (reason required, recent sign-in). */
export function acceptGapLoss(
	session: StaffSession,
	number: number,
	input: { reason: string; requestId: string | null },
): Promise<ActionResult> {
	const allowed = session.can("giftcards.gap.writeoff");
	if (!allowed.allowed)
		return Promise.resolve(
			rejected(
				session,
				"gap-loss",
				number,
				allowed.reason === "reauthentication_required"
					? "Reconnectez-vous pour confirmer cette décision."
					: "Seule la propriétaire peut accepter cette perte.",
			),
		);
	return onceForRequest(input.requestId, () =>
		onFreshOrder(session, number, true, async (loaded) => {
			const { order } = loaded;
			const gap = gapFromOrder(order);
			if (gap.state === "unreadable") return { ok: false, message: GAP_UNREADABLE_MESSAGE };
			if (gap.state !== "open") return GAP_NONE;
			const reason = input.reason.trim().replace(/\s+/g, " ");
			if (reason.length < 10 || reason.length > 300 || /[<>]/.test(reason))
				return {
					ok: false,
					message: "Vérifiez les champs signalés.",
					fieldErrors: { reason: "Indiquez la raison (10 à 300 caractères)." },
				};
			const resolution: GapResolution = {
				kind: "loss",
				amount: gap.uncovered,
				reason,
				at: new Date().toISOString(),
				by: session.identity.id,
				byName: staffName(session),
			};
			const saved = await session.saleor(StudioOrderPrivateMetadataUpdateDocument, {
				variables: { id: order.id, input: [{ key: GAP_RECORD_KEY, value: JSON.stringify(resolution) }] },
			});
			if (!saved.ok) return UNCERTAIN;
			if ((saved.data.updatePrivateMetadata?.errors.length ?? 0) > 0) return SALEOR_DOWN;
			audit("giftcards.gap.loss", {
				userId: session.identity.id,
				orderNumber: number,
				amount: gap.uncovered,
			});
			return {
				ok: true,
				message: `Perte de ${formatMoney(gap.uncovered, order.channel.currencyCode)} acceptée : la préparation est débloquée.`,
			};
		}),
	);
}

/**
 * A cancelled order whose gap was paid to the shop: the merchant records that they have already
 * given that money back by Wave / Orange Money. Studio moves no money; it records the merchant's
 * confirmed external refund, once (order private metadata + audit), never as a Saleor refund.
 */
export function recordGapRefund(
	session: StaffSession,
	number: number,
	input: { method: string; reference: string; confirmed: boolean; requestId: string | null },
): Promise<ActionResult> {
	if (!session.can("orders.refund").allowed)
		return Promise.resolve(
			rejected(session, "gap-refund", number, "Votre compte ne peut pas enregistrer de remboursement."),
		);
	return onceForRequest(input.requestId, () =>
		onFreshOrder(session, number, true, async (loaded) => {
			const { order } = loaded;
			const currency = order.channel.currencyCode;
			const state = gapRefundState(order);
			if (state.state === "refunded") {
				audit("giftcards.gap.duplicate", { userId: session.identity.id, orderNumber: number });
				return {
					ok: true,
					message: "Le remboursement de cet écart est déjà enregistré : rien n'a été ajouté.",
				};
			}
			if (state.state !== "due")
				return {
					ok: false,
					message: "Aucun remboursement d'écart carte cadeau à enregistrer sur cette commande.",
				};
			const method = (SETTLEMENT_METHODS as readonly string[]).includes(input.method)
				? (input.method as SettlementMethod)
				: null;
			const reference = normalizeReference(input.reference);
			const fieldErrors: Record<string, string> = {};
			if (!method) fieldErrors.method = "Choisissez Wave ou Orange Money.";
			if (!reference) fieldErrors.reference = "Référence de transaction invalide.";
			else if (reference === state.payment.reference)
				fieldErrors.reference = "C'est la référence du paiement reçu : indiquez celle du remboursement.";
			if (input.confirmed !== true)
				fieldErrors.confirmed = "Confirmez que le remboursement a déjà été effectué.";
			if (!method || !reference || Object.keys(fieldErrors).length > 0)
				return { ok: false, message: "Vérifiez les champs signalés.", fieldErrors };

			// One transfer, one record: never a reference already used for any payment or refund.
			const finance = financeInput(order);
			const ownKeys = [
				...SETTLEMENT_METHODS.map((m) => referenceKey(m, reference)),
				refundReferenceKey(reference),
			];
			if (finance?.transactions.some((t) => t.metadata.some((m) => ownKeys.includes(m.key)))) {
				audit("giftcards.gap.duplicate", { userId: session.identity.id, orderNumber: number });
				return {
					ok: false,
					message: "Cette référence est déjà enregistrée sur cette commande.",
					fieldErrors: { reference: "Référence déjà utilisée." },
				};
			}
			const lookups: Promise<{ number: string } | null | "error">[] = [
				...ownKeys.map((key) => referenceUsedElsewhere(session, loaded, key)),
				...SETTLEMENT_METHODS.map((m) => gapReferenceUse(session, loaded, gapReferenceKey(m, reference))),
				gapReferenceUse(session, loaded, gapRefundReferenceKey(reference)),
			];
			const uses = await Promise.all(lookups);
			if (uses.includes("error")) return SALEOR_DOWN;
			const other = uses.find((use): use is { number: string } => Boolean(use));
			if (other) {
				audit("giftcards.gap.duplicate", {
					userId: session.identity.id,
					orderNumber: number,
					otherOrder: other.number,
				});
				return {
					ok: false,
					message: `Cette référence est déjà enregistrée sur la commande n° ${other.number}.`,
					fieldErrors: { reference: "Référence déjà utilisée." },
				};
			}

			const indexKey = gapRefundReferenceKey(reference);
			const indexed = await session.saleor(StudioOrderMetadataUpdateDocument, {
				variables: { id: order.id, input: [{ key: indexKey, value: String(order.number) }] },
			});
			if (!indexed.ok || (indexed.data.updateMetadata?.errors.length ?? 0) > 0) return SALEOR_DOWN;
			const record: GapResolution = {
				...state.payment,
				refund: {
					amount: state.amount,
					method,
					reference,
					at: new Date().toISOString(),
					by: session.identity.id,
					byName: staffName(session),
				},
			};
			const saved = await session.saleor(StudioOrderPrivateMetadataUpdateDocument, {
				variables: { id: order.id, input: [{ key: GAP_RECORD_KEY, value: JSON.stringify(record) }] },
			});
			if (!saved.ok || (saved.data.updatePrivateMetadata?.errors.length ?? 0) > 0) {
				await session.saleor(StudioOrderMetadataDeleteDocument, {
					variables: { id: order.id, keys: [indexKey] },
				});
				return UNCERTAIN;
			}
			audit("giftcards.gap.refunded", {
				userId: session.identity.id,
				orderNumber: number,
				method,
				amount: state.amount,
			});
			return {
				ok: true,
				message: `Remboursement de l'écart enregistré : ${formatMoney(state.amount, currency)} rendus par ${METHOD_LABELS[method]} (référence ${reference}).`,
			};
		}),
	);
}
