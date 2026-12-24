import "server-only";

import {
	StudioOrderMetadataUpdateDocument,
	StudioOrderNotifyDocument,
	StudioOrderPrivateMetadataUpdateDocument,
	type StudioOrderFragment,
} from "@studio/gql/graphql";
import { audit } from "@studio/lib/audit";
import type { StaffSession } from "@studio/lib/auth/session";
import { readChannelDeliverySettings } from "@studio/lib/delivery/order-check";
import { formatMoney } from "@studio/lib/format";
import { readOrder, type LoadedOrder } from "@studio/lib/services/order";
import {
	LABELS,
	canResend,
	parseResends,
	recentResend,
	type NotificationKind,
	type NotificationLogInput,
	type PartialNoticeInput,
	type ResendInput,
} from "./notification-log";
import {
	PARTIAL_PAYMENT_NOTICES_KEY,
	parsePartialNotices,
	type PartialPaymentNotice,
} from "@/lib/order-notifications/payment-confirmation";

/**
 * Customer e-mails that Saleor has no native event for, sent by Saleor's own « User emails »
 * plugin from an existing template (`externalNotificationTrigger`, the mechanism the storefront
 * already uses for « Paiement confirmé »). Each e-mail carries its own details in `extraPayload`
 * (amounts, pickup texts), captured when Studio asks: no shared order markers.
 *
 * - « Paiement reçu » after a partial payment → template `order_payment_confirmation`.
 * - « Prête au retrait » → template `order_fulfillment_update` (Saleor's tracking-update e-mail,
 *   not otherwise used by MURIDEEN). No Saleor fulfilment is created: the items stay reserved and
 *   the stock is untouched until the real handover.
 *
 * Delivery is Saleor's: its Celery task sends over SMTP and is not retried by Saleor on an SMTP
 * error. Studio never repeats a payment or a stock movement to resend an e-mail.
 */

export const PICKUP_READY_KEY = "murideen.pickup.ready";
/** Public order flag (staff-written) used by the orders list filter « Prêtes au retrait ». */
export const PICKUP_READY_FLAG = "murideen_pickup_ready";

type NotifyResult = "sent" | "refused" | "unknown";

/** Ask Saleor to send one e-mail. `unknown` = no answer (it may or may not have been queued). */
export async function notifyOrder(
	session: StaffSession,
	order: { id: string; channelSlug: string },
	type:
		| "order_payment_confirmation"
		| "order_fulfillment_update"
		| "order_confirmation"
		| "order_confirmed"
		| "order_canceled",
	extra: Record<string, string>,
): Promise<NotifyResult> {
	const result = await session.saleor(StudioOrderNotifyDocument, {
		variables: { channel: order.channelSlug, orderId: order.id, type, extra: JSON.stringify(extra) },
	});
	if (!result.ok) return result.error.kind === "forbidden" ? "refused" : "unknown";
	return (result.data.externalNotificationTrigger?.errors.length ?? 0) > 0 ? "refused" : "sent";
}

async function writePrivate(session: StaffSession, orderId: string, key: string, value: string) {
	const written = await session.saleor(StudioOrderPrivateMetadataUpdateDocument, {
		variables: { id: orderId, input: [{ key, value }] },
	});
	return written.ok && (written.data.updatePrivateMetadata?.errors.length ?? 0) === 0;
}

/* ------------------------------------------------------------------ partial payment */

/**
 * After a recorded partial payment (called under the order lock, after Saleor confirmed it):
 * one « Paiement reçu » e-mail per payment reference, with Saleor's figures read afresh. Never
 * for the payment that completes the order (Saleor sends « Paiement confirmé » itself).
 * Returns a sentence to append to Studio's message when the e-mail could not be sent.
 */
export async function notifyPartialPayment(
	session: StaffSession,
	number: number,
	payment: { reference: string; amount: number; method: string },
): Promise<string> {
	const fresh = await readOrder(session, number, { withMoney: true });
	if (fresh.status !== "ok" || !fresh.data) return " L'e-mail « Paiement reçu » n'a pas pu être préparé.";
	const { order } = fresh.data;
	if (order.chargeStatus !== "PARTIAL") return "";
	if (!order.userEmail || !order.total || !order.totalCharged || !order.totalBalance) return "";
	const notices = parsePartialNotices(order.partialNotices);
	if (notices.some((notice) => notice.ref === payment.reference)) return "";

	const currency = order.total.gross.currency;
	const received = order.totalCharged.amount;
	const balance = Math.max(0, -order.totalBalance.amount);
	// This payment's figures, kept with the notice so a resend shows exactly the same amounts.
	const extra = {
		partial: "1",
		payment_label: formatMoney(payment.amount, currency),
		method_label: payment.method,
		received_label: formatMoney(received, currency),
		total_label: formatMoney(order.total.gross.amount, currency),
		balance_label: formatMoney(balance, currency),
	};
	// Claim first (staff-only private metadata): a replay finds it and sends nothing.
	const claim: PartialPaymentNotice & { outcome: string; extra: Record<string, string> } = {
		ref: payment.reference,
		at: new Date().toISOString(),
		amount: payment.amount,
		outcome: "pending",
		extra,
	};
	if (
		!(await writePrivate(session, order.id, PARTIAL_PAYMENT_NOTICES_KEY, JSON.stringify([...notices, claim])))
	)
		return " L'e-mail « Paiement reçu » n'a pas pu être envoyé.";

	const outcome = await notifyOrder(
		session,
		{ id: order.id, channelSlug: order.channel.slug },
		"order_payment_confirmation",
		extra,
	);
	if (outcome === "refused") {
		// Nothing was queued: release the claim (the payment itself stays recorded).
		await writePrivate(session, order.id, PARTIAL_PAYMENT_NOTICES_KEY, JSON.stringify(notices));
		audit("orders.notification.failed", {
			userId: session.identity.id,
			orderNumber: number,
			type: "partial_payment",
		});
		return " L'e-mail « Paiement reçu » n'a pas pu être envoyé.";
	}
	// Record Saleor's answer on the notice (« accepté » / « sans réponse »).
	await writePrivate(
		session,
		order.id,
		PARTIAL_PAYMENT_NOTICES_KEY,
		JSON.stringify([...notices, { ...claim, outcome }]),
	);
	audit("orders.notification.sent", {
		userId: session.identity.id,
		orderNumber: number,
		type: "partial_payment",
		uncertain: outcome === "unknown",
	});
	return outcome === "unknown" ? " L'envoi de l'e-mail « Paiement reçu » n'a pas été confirmé." : "";
}

/* ------------------------------------------------------------------ pickup readiness */

export type PickupReadyRecord = {
	by: string;
	at: string;
	/** `sent`: Saleor accepted the e-mail; `unknown`: no answer; `failed`: refused. */
	email: "sent" | "unknown" | "failed";
	emailAt?: string;
	/** The pickup texts the e-mail carried (resent unchanged). */
	extra?: Record<string, string>;
};

export function parsePickupReady(raw: string | null | undefined): PickupReadyRecord | null {
	if (!raw) return null;
	try {
		const value = JSON.parse(raw) as Partial<PickupReadyRecord>;
		return typeof value.by === "string" && typeof value.at === "string"
			? {
					by: value.by,
					at: value.at,
					email: value.email ?? "failed",
					emailAt: value.emailAt,
					extra: value.extra && typeof value.extra === "object" ? value.extra : undefined,
				}
			: null;
	} catch {
		return null;
	}
}

export type PickupReadyEligibility = { ok: true } | { ok: false; reason: string };

/** « Prête au retrait »: a pickup order, paid in full, with items still to hand over. */
export function pickupReadyEligibility(
	order: Pick<StudioOrderFragment, "status" | "chargeStatus" | "deliveryMethod" | "lines">,
	refundedInFull: boolean,
): PickupReadyEligibility {
	if (order.deliveryMethod?.__typename !== "Warehouse")
		return { ok: false, reason: "Cette commande n'est pas un retrait." };
	if (order.status !== "UNFULFILLED" && order.status !== "PARTIALLY_FULFILLED")
		return {
			ok: false,
			reason: "La commande doit être confirmée et ne pas être entièrement retirée ni annulée.",
		};
	if (!["FULL", "OVERCHARGED"].includes(order.chargeStatus) || refundedInFull)
		return { ok: false, reason: "La commande doit être entièrement réglée avant d'être annoncée prête." };
	if (!order.lines.some((line) => line.quantityToFulfill > 0))
		return { ok: false, reason: "Tous les articles ont déjà été remis." };
	return { ok: true };
}

/**
 * Record « Prête au retrait » (who, when) and send the customer one e-mail with the pickup
 * address, hours and instructions. Repeating it never sends a second e-mail once Saleor accepted
 * one; after a refusal or no answer it can be repeated to send it (a duplicate is possible only
 * when Saleor queued the first one without answering).
 */
export async function markPickupReady(
	session: StaffSession,
	loaded: LoadedOrder,
	refundedInFull: boolean,
): Promise<{ ok: boolean; message: string }> {
	const { order } = loaded;
	const eligible = pickupReadyEligibility(order, refundedInFull);
	if (!eligible.ok) return { ok: false, message: eligible.reason };
	const existing = parsePickupReady(order.pickupReady);
	if (existing?.email === "sent")
		return { ok: true, message: "Déjà annoncée prête au retrait : aucun nouvel e-mail n'a été envoyé." };

	const now = new Date().toISOString();
	const record: PickupReadyRecord = existing ?? { by: session.identity.id, at: now, email: "failed" };
	if (!existing) {
		if (!(await writePrivate(session, order.id, PICKUP_READY_KEY, JSON.stringify(record))))
			return {
				ok: false,
				message: "Le service est momentanément indisponible. Rien n'a été modifié ; réessayez.",
			};
		const flagged = await session.saleor(StudioOrderMetadataUpdateDocument, {
			variables: { id: order.id, input: [{ key: PICKUP_READY_FLAG, value: "1" }] },
		});
		if (!flagged.ok || (flagged.data.updateMetadata?.errors.length ?? 0) > 0)
			return {
				ok: false,
				message: "Le service est momentanément indisponible. Réessayez « Prête au retrait ».",
			};
		audit("orders.pickup.ready", { userId: session.identity.id, orderNumber: order.number });
	}
	if (!order.userEmail) {
		await writePrivate(session, order.id, PICKUP_READY_KEY, JSON.stringify({ ...record, email: "failed" }));
		return {
			ok: true,
			message: "Commande prête au retrait. Aucune adresse e-mail : prévenez la cliente par téléphone.",
		};
	}
	const settings = await readChannelDeliverySettings(session, order.channel.slug);
	const pickup = settings?.pickup;
	const address = order.shippingAddress;
	// The texts sent, kept with the record so a resend shows exactly the same pickup details.
	const extra = existing?.extra ?? {
		pickup_ready: "1",
		pickup_name: pickup?.name || order.collectionPointName || "",
		street1: address?.streetAddress1 ?? "",
		street2: address?.streetAddress2 ?? "",
		city: address?.city ?? "",
		hours: pickup?.hours ?? "",
		instructions: pickup?.instructions ?? "",
	};
	const outcome = await notifyOrder(
		session,
		{ id: order.id, channelSlug: order.channel.slug },
		"order_fulfillment_update",
		extra,
	);
	const email: PickupReadyRecord["email"] =
		outcome === "sent" ? "sent" : outcome === "unknown" ? "unknown" : "failed";
	await writePrivate(
		session,
		order.id,
		PICKUP_READY_KEY,
		JSON.stringify({ ...record, email, emailAt: new Date().toISOString(), extra }),
	);
	audit(email === "failed" ? "orders.notification.failed" : "orders.notification.sent", {
		userId: session.identity.id,
		orderNumber: order.number,
		type: "pickup_ready",
		uncertain: email === "unknown",
	});
	if (email === "sent")
		return {
			ok: true,
			message: `Commande n° ${order.number} prête au retrait : la cliente reçoit l'e-mail avec l'adresse et les horaires.`,
		};
	return {
		ok: true,
		message:
			email === "unknown"
				? "Commande prête au retrait, mais l'envoi de l'e-mail n'a pas été confirmé. Vérifiez avec la cliente avant de réessayer : un second e-mail est possible."
				: "Commande prête au retrait, mais l'e-mail n'a pas pu être envoyé : réessayez « Prête au retrait » pour l'envoyer.",
	};
}

/* ------------------------------------------------------------------ resend (« Notifications de la cliente ») */

export const NOTIFICATION_RESENDS_KEY = "murideen.notifications.resends";

const TRIGGER: Record<
	Exclude<NotificationKind, "shipment" | "refund">,
	| "order_confirmation"
	| "order_confirmed"
	| "order_payment_confirmation"
	| "order_fulfillment_update"
	| "order_canceled"
> = {
	received: "order_confirmation",
	confirmed: "order_confirmed",
	partial: "order_payment_confirmation",
	payment: "order_payment_confirmation",
	pickup_ready: "order_fulfillment_update",
	cancelled: "order_canceled",
};

export function notificationLogInput(order: StudioOrderFragment): NotificationLogInput {
	const meta = (key: string) => order.metadata.find((item) => item.key === key)?.value ?? null;
	const ready = parsePickupReady(order.pickupReady);
	return {
		status: order.status,
		chargeStatus: order.chargeStatus,
		created: order.created,
		hasEmail: Boolean(order.userEmail),
		pickup: order.deliveryMethod?.__typename === "Warehouse",
		quoteConfirmed: meta("murideen_delivery_quote_confirmed") === "1",
		events: order.events.map((event) => ({
			type: event.type,
			emailType: event.emailType,
			date: event.date,
			byStaffOrApp: Boolean(event.user || event.app),
		})),
		partialNotices: parsePartialNotices(order.partialNotices) as NotificationLogInput["partialNotices"],
		pickupReady: ready ? { at: ready.at, email: ready.email, emailAt: ready.emailAt } : null,
		resends: parseResends(order.notificationResends),
	};
}

/**
 * Resend one customer e-mail. Only Saleor's « User emails » plugin is asked to send the same
 * template again (externalNotificationTrigger): no payment, refund, fulfilment, confirmation or
 * stock operation is ever repeated. Original figures are kept (stored partial-payment and pickup
 * texts; the order's own payment snapshot for the others). Claimed first in private metadata, so a
 * double submission or a resend within RESEND_GUARD_MS is refused.
 */
export async function resendNotification(
	session: StaffSession,
	loaded: LoadedOrder,
	kind: NotificationKind,
	ref: string | null,
): Promise<{ ok: boolean; message: string }> {
	const { order } = loaded;
	const input = notificationLogInput(order);
	if (kind === "shipment" || kind === "refund" || !canResend(input, kind, ref))
		return { ok: false, message: "Cet e-mail ne peut pas être renvoyé pour cette commande." };
	const resends = parseResends(order.notificationResends);
	const recent = recentResend(resends, kind, ref);
	if (recent)
		return {
			ok: false,
			message:
				"Cet e-mail vient d'être renvoyé : attendez deux minutes et vérifiez son état avant de recommencer.",
		};
	let extra: Record<string, string> = {};
	if (kind === "partial") {
		const notice = (input.partialNotices as PartialNoticeInput[]).find((entry) => entry.ref === ref);
		if (!notice?.extra)
			return { ok: false, message: "Les montants de ce paiement ne sont pas conservés : renvoi impossible." };
		extra = notice.extra;
	}
	if (kind === "pickup_ready") {
		const ready = parsePickupReady(order.pickupReady);
		extra = ready?.extra ?? { pickup_ready: "1", pickup_name: order.collectionPointName ?? "" };
	}
	const entry: ResendInput = {
		kind,
		ref,
		at: new Date().toISOString(),
		by: session.identity.id,
		outcome: "pending",
	};
	if (!(await writePrivate(session, order.id, NOTIFICATION_RESENDS_KEY, JSON.stringify([...resends, entry]))))
		return {
			ok: false,
			message: "Le service est momentanément indisponible. Rien n'a été envoyé : réessayez.",
		};
	const outcome = await notifyOrder(
		session,
		{ id: order.id, channelSlug: order.channel.slug },
		TRIGGER[kind],
		extra,
	);
	const final: ResendInput = { ...entry, outcome };
	await writePrivate(session, order.id, NOTIFICATION_RESENDS_KEY, JSON.stringify([...resends, final]));
	audit(outcome === "refused" ? "orders.notification.failed" : "orders.notification.resent", {
		userId: session.identity.id,
		orderNumber: order.number,
		type: kind,
		uncertain: outcome === "unknown",
	});
	const label = LABELS[kind];
	if (outcome === "sent")
		return {
			ok: true,
			message: `« ${label} » renvoyé : l'envoi est pris en charge. Son état s'affichera dans un instant.`,
		};
	if (outcome === "unknown")
		return {
			ok: true,
			message: `« ${label} » : la demande d'envoi n'a pas reçu de réponse. Vérifiez son état avant de recommencer.`,
		};
	return {
		ok: false,
		message: `L'envoi de « ${label} » a été refusé. Rien n'a été modifié sur la commande.`,
	};
}
