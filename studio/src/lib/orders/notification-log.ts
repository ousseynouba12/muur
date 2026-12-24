/**
 * « Notifications de la cliente »: which customer e-mails an order should have produced, and what
 * is known about each one. Pure module.
 *
 * Sources (no new infrastructure):
 * - Saleor's order events: the operations (placed, confirmed by staff, fully paid, cancelled) and
 *   « E-mail envoyé » (EMAIL_SENT + emailType), which Saleor records only AFTER its worker handed
 *   the e-mail to the mail server. That is SMTP acceptance, never proof of delivery to the
 *   customer. Saleor records nothing when sending fails, and nothing at all for its
 *   tracking-update template (« Prête au retrait »).
 * - Studio's private records: partial-payment notices, « Prête au retrait », and resends, each
 *   with Saleor's answer to the request (accepted / refused / no answer).
 *
 * Expected e-mails are matched with « E-mail envoyé » events of the same type in time order.
 */

export type NotificationKind =
	| "received"
	| "confirmed"
	| "partial"
	| "payment"
	| "pickup_ready"
	| "cancelled"
	| "shipment"
	| "refund";

/** The six kinds an authorized merchant can resend (shipments and refunds: not yet). */
export const RESENDABLE: readonly NotificationKind[] = [
	"received",
	"confirmed",
	"partial",
	"payment",
	"pickup_ready",
	"cancelled",
];

/** Saleor's emailType recorded for each kind (null: Saleor records none). */
const EMAIL_TYPE: Record<NotificationKind, readonly string[] | null> = {
	received: ["ORDER_CONFIRMATION"],
	confirmed: ["CONFIRMED"],
	partial: ["PAYMENT_CONFIRMATION"],
	payment: ["PAYMENT_CONFIRMATION"],
	pickup_ready: null,
	cancelled: ["ORDER_CANCEL"],
	shipment: ["FULFILLMENT_CONFIRMATION", "SHIPPING_CONFIRMATION"],
	refund: ["ORDER_REFUND"],
};

/** E-mails sharing one Saleor emailType are matched together, in time order. */
const BUCKET: Record<NotificationKind, string> = {
	received: "received",
	confirmed: "confirmed",
	partial: "payment",
	payment: "payment",
	pickup_ready: "pickup_ready",
	cancelled: "cancelled",
	shipment: "shipment",
	refund: "refund",
};

/** Saleor's worker normally sends within seconds; after this, a missing « e-mail envoyé » is a doubt. */
export const PENDING_MS = 10 * 60_000;

export type StudioOutcome = "sent" | "refused" | "unknown" | "pending";

export type OrderEventInput = {
	type?: string | null;
	emailType?: string | null;
	date?: string | null;
	byStaffOrApp?: boolean;
};

export type PartialNoticeInput = {
	ref: string;
	at: string;
	amount?: number;
	outcome?: StudioOutcome;
	extra?: Record<string, string> | null;
};

export type ResendInput = {
	kind: NotificationKind;
	ref?: string | null;
	at: string;
	by: string;
	outcome: StudioOutcome;
};

export type NotificationLogInput = {
	status: string;
	chargeStatus: string;
	created: string;
	hasEmail: boolean;
	pickup: boolean;
	/** Delivery request whose fee Studio confirmed (« Frais de livraison confirmés »). */
	quoteConfirmed: boolean;
	events: readonly OrderEventInput[];
	partialNotices: readonly PartialNoticeInput[];
	pickupReady: { at: string; email: "sent" | "unknown" | "failed"; emailAt?: string } | null;
	resends: readonly ResendInput[];
};

export type NotificationStatus =
	| "envoye" // handed to the mail server (Saleor « e-mail envoyé »)
	| "accepte" // accepted by Saleor, no sending record exists for this template
	| "attente" // just requested, Saleor's worker has not reported yet
	| "non-confirme" // no « e-mail envoyé » after PENDING_MS
	| "incertain" // Saleor did not answer Studio's request
	| "refuse" // Saleor refused Studio's request
	| "sans-adresse"; // the order has no e-mail address

export type NotificationRow = {
	kind: NotificationKind;
	ref: string | null;
	label: string;
	detail: string | null;
	at: string;
	resend: boolean;
	status: NotificationStatus;
	sentAt: string | null;
};

type Attempt = Omit<NotificationRow, "status" | "sentAt"> & {
	outcome: StudioOutcome | null;
	untracked?: boolean;
};

/**
 * Resends Saleor sends but cannot record. Saleor 3.23's « commande confirmée » task sends the
 * e-mail, then fails to write its « e-mail envoyé » event when the request comes from
 * `externalNotificationTrigger` (its payload has no `requester_app_id`: KeyError in the worker).
 * Such a resend is shown « Pris en charge », never « Non confirmé », so staff are not led to
 * send the customer a duplicate.
 */
const UNRECORDED_RESENDS: ReadonlySet<NotificationKind> = new Set(["confirmed"]);

const time = (value: string | null | undefined) => (value ? new Date(value).getTime() : 0);
const PAID = new Set(["FULL", "OVERCHARGED"]);

function expectedAttempts(input: NotificationLogInput): Attempt[] {
	const attempts: Attempt[] = [];
	const add = (
		kind: NotificationKind,
		label: string,
		at: string | null | undefined,
		extra: Partial<Attempt> = {},
	) => {
		if (at)
			attempts.push({ kind, label, at, ref: null, detail: null, resend: false, outcome: null, ...extra });
	};
	const events = input.events;
	add("received", "Commande reçue", input.created);
	for (const event of events)
		if (event.type === "CONFIRMED" && event.byStaffOrApp)
			add(
				"confirmed",
				input.quoteConfirmed ? "Frais de livraison confirmés" : "Commande confirmée",
				event.date,
			);
	for (const notice of input.partialNotices)
		add("partial", "Paiement reçu (partiel)", notice.at, {
			ref: notice.ref,
			detail: notice.extra?.payment_label
				? `${notice.extra.payment_label}${notice.extra.balance_label ? ` · reste ${notice.extra.balance_label}` : ""}`
				: null,
			outcome: notice.outcome ?? "sent",
		});
	if (PAID.has(input.chargeStatus)) {
		const fullyPaid = events.filter((event) => event.type === "ORDER_FULLY_PAID").at(-1)?.date;
		add("payment", "Paiement confirmé", fullyPaid ?? input.created);
	}
	if (input.pickupReady)
		add("pickup_ready", "Prête au retrait", input.pickupReady.emailAt ?? input.pickupReady.at, {
			outcome: input.pickupReady.email === "failed" ? "refused" : input.pickupReady.email,
		});
	for (const event of events) if (event.type === "CANCELED") add("cancelled", "Commande annulée", event.date);
	for (const resend of input.resends)
		add(resend.kind, `${LABELS[resend.kind]} (renvoi)`, resend.at, {
			ref: resend.ref ?? null,
			outcome: resend.outcome,
			untracked: UNRECORDED_RESENDS.has(resend.kind),
		});
	return attempts.sort((a, b) => time(a.at) - time(b.at));
}

export const LABELS: Record<NotificationKind, string> = {
	received: "Commande reçue",
	confirmed: "Commande confirmée",
	partial: "Paiement reçu (partiel)",
	payment: "Paiement confirmé",
	pickup_ready: "Prête au retrait",
	cancelled: "Commande annulée",
	shipment: "Expédition / remise",
	refund: "Remboursement",
};

export function buildNotificationLog(input: NotificationLogInput, now = Date.now()): NotificationRow[] {
	const attempts = expectedAttempts(input);
	const sentEvents = input.events
		.filter((event) => event.type === "EMAIL_SENT" && event.emailType)
		.sort((a, b) => time(a.date) - time(b.date));
	const used = new Set<number>();
	const rows: NotificationRow[] = attempts.map((attempt) => {
		const types = EMAIL_TYPE[attempt.kind];
		let sentAt: string | null = null;
		if (types && !attempt.untracked && attempt.outcome !== "refused") {
			const index = sentEvents.findIndex(
				(event, i) =>
					!used.has(i) &&
					types.includes(event.emailType!) &&
					BUCKET[attempt.kind] === BUCKET[kindOfEmailType(event.emailType!)] &&
					time(event.date) >= time(attempt.at) - 5_000,
			);
			if (index >= 0) {
				used.add(index);
				sentAt = sentEvents[index]!.date ?? null;
			}
		}
		const status: NotificationStatus = !input.hasEmail
			? "sans-adresse"
			: attempt.outcome === "refused"
				? "refuse"
				: sentAt
					? "envoye"
					: (!types || attempt.untracked) && attempt.outcome === "sent"
						? "accepte"
						: attempt.outcome === "unknown"
							? "incertain"
							: now - time(attempt.at) < PENDING_MS
								? "attente"
								: "non-confirme";
		const { untracked: _untracked, ...row } = attempt;
		return { ...row, status, sentAt };
	});
	// Saleor e-mails Studio cannot anticipate (shipments sent with « Prévenir la cliente », refunds):
	// listed from their « e-mail envoyé » events.
	sentEvents.forEach((event, i) => {
		if (used.has(i)) return;
		const kind = kindOfEmailType(event.emailType!);
		if (kind !== "shipment" && kind !== "refund") return;
		rows.push({
			kind,
			ref: null,
			label: LABELS[kind],
			detail: null,
			at: event.date ?? input.created,
			resend: false,
			status: "envoye",
			sentAt: event.date ?? null,
		});
	});
	rows.sort((a, b) => time(a.at) - time(b.at));
	// Resend is offered on the latest row of each eligible kind (per partial payment reference).
	const latest = new Map<string, number>();
	rows.forEach((row, index) => latest.set(`${row.kind}:${row.ref ?? ""}`, index));
	for (const [key, index] of latest) {
		const row = rows[index]!;
		row.resend = canResend(input, row.kind, row.ref) && key.length > 0;
	}
	return rows;
}

function kindOfEmailType(emailType: string): NotificationKind {
	switch (emailType) {
		case "ORDER_CONFIRMATION":
			return "received";
		case "CONFIRMED":
			return "confirmed";
		case "PAYMENT_CONFIRMATION":
			return "payment";
		case "ORDER_CANCEL":
			return "cancelled";
		case "ORDER_REFUND":
			return "refund";
		default:
			return "shipment";
	}
}

/**
 * Whether the e-mail can be resent faithfully now (the template only reads the order and Studio's
 * stored figures — nothing is recomputed, no operation is repeated).
 */
export function canResend(input: NotificationLogInput, kind: NotificationKind, ref: string | null): boolean {
	if (!input.hasEmail || !RESENDABLE.includes(kind) || input.status === "DRAFT") return false;
	switch (kind) {
		case "received":
			// After the fee is confirmed the request e-mail would mix « ne réglez rien » with the final
			// total: resend « Frais de livraison confirmés » instead.
			return !input.quoteConfirmed;
		case "confirmed":
			return input.events.some((event) => event.type === "CONFIRMED" && event.byStaffOrApp);
		case "partial":
			return input.partialNotices.some(
				(notice) => notice.ref === ref && notice.extra && notice.extra.payment_label,
			);
		case "payment":
			return PAID.has(input.chargeStatus);
		case "pickup_ready":
			return (
				input.pickup &&
				Boolean(input.pickupReady) &&
				(input.status === "UNFULFILLED" || input.status === "PARTIALLY_FULFILLED")
			);
		case "cancelled":
			return input.status === "CANCELED";
		default:
			return false;
	}
}

/** A resend of the same e-mail within this delay is refused (accidental double click, impatience). */
export const RESEND_GUARD_MS = 2 * 60_000;

export function recentResend(
	resends: readonly ResendInput[],
	kind: NotificationKind,
	ref: string | null,
	now = Date.now(),
): ResendInput | null {
	return (
		resends
			.filter(
				(resend) => resend.kind === kind && (resend.ref ?? null) === ref && resend.outcome !== "refused",
			)
			.find((resend) => now - time(resend.at) < RESEND_GUARD_MS) ?? null
	);
}

export function parseResends(raw: string | null | undefined): ResendInput[] {
	if (!raw) return [];
	try {
		const value = JSON.parse(raw) as unknown;
		return Array.isArray(value)
			? value.filter(
					(entry): entry is ResendInput =>
						typeof entry === "object" &&
						entry !== null &&
						RESENDABLE.includes((entry as ResendInput).kind) &&
						typeof (entry as ResendInput).at === "string",
				)
			: [];
	} catch {
		return [];
	}
}

/**
 * « Paiement confirmé » already recorded? Partial-payment e-mails (and resends of payment e-mails)
 * produce the same Saleor event: only events beyond them count.
 */
export function fullPaymentEmailRecorded(
	events: readonly { type?: string | null; emailType?: string | null }[],
	partialNotices: readonly unknown[],
	resends: readonly ResendInput[],
): boolean {
	const sent = events.filter((e) => e.type === "EMAIL_SENT" && e.emailType === "PAYMENT_CONFIRMATION").length;
	const accounted =
		partialNotices.length +
		resends.filter((r) => (r.kind === "partial" || r.kind === "payment") && r.outcome !== "refused").length;
	return sent > accounted;
}
