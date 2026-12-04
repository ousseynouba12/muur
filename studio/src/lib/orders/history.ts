/** Order history (pure): Saleor order events + payment events, in French, newest first. */
import { formatMoney as formatMoneyValue } from "@studio/lib/format";

export type HistoryActor = {
	firstName?: string | null;
	lastName?: string | null;
	email?: string | null;
} | null;
export type OrderEventInput = {
	id: string;
	date?: string | null;
	type?: string | null;
	message?: string | null;
	amount?: number | null;
	transactionReference?: string | null;
	emailType?: string | null;
	quantity?: number | null;
	user?: HistoryActor;
	app?: { name?: string | null } | null;
	lines?: readonly ({ quantity?: number | null; itemName?: string | null } | null)[] | null;
	fulfilledItems?:
		| readonly ({ quantity: number; orderLine?: { productName: string } | null } | null)[]
		| null;
};
export type PaymentEventInput = {
	id: string;
	type?: string | null;
	createdAt: string;
	pspReference: string;
	message: string;
	amount: { amount: number; currency: string };
	createdBy?: ({ __typename?: string; name?: string | null } & NonNullable<HistoryActor>) | null;
	method?: string | null;
};

export type HistoryEntry = {
	id: string;
	at: string;
	title: string;
	detail?: string;
	actor?: string;
	tone: "neutral" | "success" | "warning" | "danger" | "info";
};

const EMAIL_LABELS: Record<string, string> = {
	ORDER_CONFIRMATION: "Commande reçue",
	CONFIRMED: "Commande confirmée",
	PAYMENT_CONFIRMATION: "Paiement confirmé",
	FULFILLMENT_CONFIRMATION: "Commande expédiée",
	ORDER_CANCEL: "Commande annulée",
	ORDER_REFUND: "Remboursement",
	SHIPPING_CONFIRMATION: "Expédition",
	TRACKING_UPDATED: "Suivi mis à jour",
};

export function actorName(
	actor: HistoryActor | undefined,
	app?: { name?: string | null } | null,
): string | undefined {
	const name = [actor?.firstName, actor?.lastName].filter(Boolean).join(" ").trim();
	if (name) return name;
	if (actor?.email) return actor.email;
	if (app?.name) return app.name;
	return undefined;
}

function items(event: OrderEventInput): string | undefined {
	const fromFulfilment = (event.fulfilledItems ?? [])
		.filter((item): item is NonNullable<typeof item> => Boolean(item))
		.map((item) => `${item.quantity} × ${item.orderLine?.productName ?? "article"}`);
	if (fromFulfilment.length) return fromFulfilment.join(", ");
	const fromLines = (event.lines ?? [])
		.filter((line): line is NonNullable<typeof line> => Boolean(line?.itemName))
		.map((line) => `${line.quantity ?? 1} × ${line.itemName}`);
	return fromLines.length ? fromLines.join(", ") : undefined;
}

/** Order events worth showing; payment movements come from the transaction events instead. */
function describeOrderEvent(event: OrderEventInput): Omit<HistoryEntry, "id" | "at" | "actor"> | null {
	switch (event.type) {
		case "PLACED":
		case "PLACED_FROM_DRAFT":
		case "PLACED_AUTOMATICALLY_FROM_PAID_CHECKOUT":
			return { title: "Commande passée", tone: "neutral" };
		case "CONFIRMED":
			return { title: "Commande confirmée", tone: "info" };
		case "ORDER_FULLY_PAID":
			return { title: "Commande entièrement réglée", tone: "success" };
		case "ORDER_MARKED_AS_PAID":
			return {
				title: "Marquée comme payée",
				detail: event.transactionReference ? `Réf. ${event.transactionReference}` : undefined,
				tone: "success",
			};
		case "FULFILLMENT_FULFILLED_ITEMS":
			return { title: "Articles expédiés", detail: items(event), tone: "success" };
		case "FULFILLMENT_AWAITS_APPROVAL":
			return { title: "Expédition en attente de validation", detail: items(event), tone: "warning" };
		case "FULFILLMENT_CANCELED":
			return { title: "Expédition annulée", tone: "warning" };
		case "FULFILLMENT_RETURNED":
			return { title: "Articles retournés", detail: items(event), tone: "warning" };
		case "FULFILLMENT_RESTOCKED_ITEMS":
			return {
				title: "Articles remis en stock",
				detail: event.quantity ? `${event.quantity} article(s)` : undefined,
				tone: "neutral",
			};
		case "TRACKING_UPDATED":
			return { title: "Suivi mis à jour", detail: event.message ?? undefined, tone: "neutral" };
		case "CANCELED":
			return { title: "Commande annulée", tone: "danger" };
		case "EXPIRED":
			return { title: "Commande expirée", tone: "danger" };
		case "EMAIL_SENT":
			return {
				title: `E-mail envoyé : ${EMAIL_LABELS[event.emailType ?? ""] ?? "notification"}`,
				tone: "neutral",
			};
		case "NOTE_ADDED":
			return { title: "Note", detail: event.message ?? undefined, tone: "neutral" };
		case "PAYMENT_CAPTURED":
		case "PAYMENT_REFUNDED":
			return {
				title: event.type === "PAYMENT_CAPTURED" ? "Paiement reçu" : "Remboursement",
				tone: "neutral",
			};
		default:
			return null;
	}
}

function describePaymentEvent(event: PaymentEventInput): Omit<HistoryEntry, "id" | "at" | "actor"> | null {
	const amount = formatMoneyValue(event.amount.amount, event.amount.currency);
	const via = event.method ? ` · ${event.method}` : "";
	const ref = event.pspReference ? `Réf. ${event.pspReference}` : undefined;
	const detail = [ref, event.message || undefined].filter(Boolean).join(" · ") || undefined;
	switch (event.type) {
		case "CHARGE_SUCCESS":
			return { title: `Règlement reçu : ${amount}${via}`, detail, tone: "success" };
		case "REFUND_SUCCESS":
			return { title: `Remboursement enregistré : ${amount}${via}`, detail, tone: "warning" };
		case "CHARGE_BACK":
			return { title: `Paiement contesté : ${amount}`, detail, tone: "danger" };
		case "REFUND_REVERSE":
			return { title: `Remboursement annulé : ${amount}`, detail, tone: "warning" };
		case "CHARGE_FAILURE":
		case "REFUND_FAILURE":
			return {
				title: event.type === "CHARGE_FAILURE" ? "Règlement en échec" : "Remboursement en échec",
				detail,
				tone: "danger",
			};
		default:
			return null;
	}
}

export function buildHistory(
	orderEvents: readonly OrderEventInput[],
	paymentEvents: readonly PaymentEventInput[],
): HistoryEntry[] {
	const entries: HistoryEntry[] = [];
	// With "confirm all new orders" on, Saleor logs CONFIRMED at placement even though an
	// unpaid order stays UNCONFIRMED. Fold that actor-less event into "Commande passée".
	const placedAt = orderEvents.find((e) => e.type?.startsWith("PLACED") && e.date)?.date;
	const atPlacement = (event: OrderEventInput) =>
		event.type === "CONFIRMED" &&
		!event.user &&
		!event.app?.name &&
		Boolean(placedAt && event.date) &&
		Math.abs(Date.parse(event.date ?? "") - Date.parse(placedAt ?? "")) < 60_000;
	for (const event of orderEvents) {
		if (atPlacement(event)) continue;
		const described = event.date ? describeOrderEvent(event) : null;
		if (described)
			entries.push({ id: event.id, at: event.date!, actor: actorName(event.user, event.app), ...described });
	}
	for (const event of paymentEvents) {
		const described = describePaymentEvent(event);
		if (described)
			entries.push({
				id: event.id,
				at: event.createdAt,
				actor: actorName(event.createdBy, event.createdBy),
				...described,
			});
	}
	return entries.sort((a, b) => b.at.localeCompare(a.at));
}
