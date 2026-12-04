import "server-only";

import {
	OrderSettlementLookupDocument,
	StudioOrderCancelDocument,
	StudioOrderConfirmDocument,
	StudioOrderFulfillDocument,
	StudioOrderGrantRefundCreateDocument,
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
import { refundedInFullFrom } from "./business-status";
import {
	cancelEligibility,
	confirmEligibility,
	fulfilmentEligibility,
	METHOD_LABELS,
	orderFinance,
	planFulfilment,
	referenceKey,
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
export function isStaleStudioClaim(order: {
	paymentClaim?: string | null;
	chargeStatus: string;
	events: readonly { type?: string | null; emailType?: string | null }[];
}): boolean {
	if (!order.paymentClaim) return false;
	if (order.chargeStatus === "FULL" || order.chargeStatus === "OVERCHARGED") return false;
	if (order.events.some((e) => e.type === "EMAIL_SENT" && e.emailType === "PAYMENT_CONFIRMATION"))
		return false;
	try {
		return (JSON.parse(order.paymentClaim) as { via?: string }).via === "studio_settlement";
	} catch {
		return false;
	}
}

const SALEOR_DOWN: ActionResult = {
	ok: false,
	message: "Saleor n'a pas pu répondre. Rien n'a été modifié ; réessayez.",
};
const UNCERTAIN: ActionResult = {
	ok: false,
	message: "Saleor n'a pas confirmé l'opération. Rechargez la commande pour vérifier avant de réessayer.",
};
const NOT_FOUND: ActionResult = { ok: false, message: "Commande introuvable dans cette boutique." };

type MutationError = { code: string; message?: string | null; field?: string | null };

function firstError(errors: readonly MutationError[] | null | undefined): MutationError | null {
	return errors?.[0] ?? null;
}

/** Saleor's error message is English and technical: map known codes, never echo raw text. */
function saleorRefusal(error: MutationError, fallback: string): ActionResult {
	const messages: Record<string, string> = {
		CANNOT_FULFILL_UNPAID_ORDER: "Saleor refuse d'expédier une commande non réglée.",
		INSUFFICIENT_STOCK: "Stock insuffisant dans l'entrepôt pour cette expédition.",
		FULFILL_ORDER_LINE: "La quantité dépasse ce qui reste à expédier.",
		CANNOT_CANCEL_ORDER: "Saleor refuse d'annuler cette commande dans son état actuel.",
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

// ---------------------------------------------------------------------------
// Confirm, cancel, fulfil
// ---------------------------------------------------------------------------

export function confirmOrder(session: StaffSession, number: number): Promise<ActionResult> {
	return onFreshOrder(session, number, false, async ({ order }) => {
		const eligibility = confirmEligibility(order);
		if (!eligibility.ok) return rejected(session, "confirm", number, eligibility.reason);
		const result = await session.saleor(StudioOrderConfirmDocument, { variables: { id: order.id } });
		if (!result.ok) return UNCERTAIN;
		const error = firstError(result.data.orderConfirm?.errors);
		if (error) return saleorRefusal(error, "Saleor a refusé la confirmation.");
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
			return saleorRefusal(error, "Saleor a refusé l'annulation.");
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

export function fulfilOrder(
	session: StaffSession,
	number: number,
	input: FulfilInput,
): Promise<ActionResult> {
	return onceForRequest(input.requestId, () =>
		onFreshOrder(session, number, false, async ({ order, channel }) => {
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
			if (error) return saleorRefusal(error, "Saleor a refusé l'expédition.");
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
					"Saleor a refusé la confirmation de la commande ; le règlement n'a pas été enregistré.",
				);
			audit("orders.confirmed", { userId: session.identity.id, orderNumber: number, via: "settlement" });
		}

		const container = await ensureContainer(session, number, loaded, method);
		if (!container) return SALEOR_DOWN;

		// Full payment: Saleor sends "Paiement confirmé" itself (transaction flow) and also fires
		// ORDER_FULLY_PAID. Claim the storefront's notification key first so its webhook does
		// not send a second e-mail.
		const alreadySent = order.events.some(
			(e) => e.type === "EMAIL_SENT" && e.emailType === "PAYMENT_CONFIRMATION",
		);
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
					message: "Le règlement n'a pas été enregistré : Saleor n'a pas répondu. Vous pouvez réessayer.",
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
			return {
				ok: true,
				message: `${formatMoney(amount, finance.total.currency)} enregistré par ${METHOD_LABELS[method]}.`,
			};
		}
		const payload = report.data.transactionEventReport;
		const error = firstError(payload?.errors);
		if (error || !payload) {
			await releaseClaim();
			return error ? saleorRefusal(error, "Saleor a refusé l'enregistrement du règlement.") : SALEOR_DOWN;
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
		return {
			ok: true,
			message: completesPayment
				? `${formatted} enregistré par ${METHOD_LABELS[method]}. La commande est entièrement réglée ; le client reçoit « Paiement confirmé ».`
				: `${formatted} enregistré par ${METHOD_LABELS[method]}. Reste à régler : ${formatMoney(orderFinance(finance).outstanding - amount, finance.total.currency)}.`,
		};
	});
}

// ---------------------------------------------------------------------------
// Refund
// ---------------------------------------------------------------------------

export function recordRefund(
	session: StaffSession,
	number: number,
	input: RefundInput,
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
		if (elsewhere === "error") return SALEOR_DOWN;
		if (elsewhere) {
			return {
				ok: false,
				message: `Cette référence de remboursement est déjà enregistrée sur la commande n° ${elsewhere.number}.`,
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
			if (error) return saleorRefusal(error, "Saleor a refusé le remboursement.");
		}

		// 2. Labels for the French e-mail Saleor sends when the refund is recorded.
		await session.saleor(StudioOrderMetadataUpdateDocument, {
			variables: {
				id: order.id,
				input: [
					{ key: "murideen_refund_label", value: formatMoney(amount, finance.total.currency) },
					{ key: "murideen_refund_method_label", value: METHOD_LABELS[method] },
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
		if (error) return saleorRefusal(error, "Saleor a refusé l'enregistrement du remboursement.");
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
