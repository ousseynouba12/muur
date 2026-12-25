/**
 * Studio's business status of an order (pure) — the single model behind badges, filters,
 * quick views and counters. Saleor's native fields are inputs, not the answer:
 * `chargeStatus` compares what is held with (total − granted refunds), so a cancelled order
 * refunded in full reads `NONE` and one partly refunded can read `FULL`.
 *
 * PAYMENT — first matching rule wins:
 *   Closed order (cancelled / expired):
 *     1. money still held (charged − refunded > 0)        → Remboursement à faire
 *        (stays so after a partial refund, until everything held is returned)
 *     2. nothing held, something refunded                 → Remboursée
 *     3. nothing received                                 → Aucun règlement
 *   Open order:
 *     4. paid more than due (balance > 0)                 → Trop-perçu
 *     5. nothing held, something refunded                 → Remboursée
 *     6. nothing received (chargeStatus NONE)             → En attente de règlement
 *     7. part of what is due received (PARTIAL)           → Partiellement réglée
 *     8. settled and part of it refunded                  → Partiellement remboursée
 *     9. settled                                          → Réglée
 *   « À rembourser » (quick view) = Remboursement à faire ∪ Trop-perçu: money the merchant
 *   currently owes the customer.
 *
 * FULFILMENT — preparation is shown as possible only when it is (fully paid, not refunded
 * in full):
 *   cancelled / expired / returned / shipped states as Saleor says; otherwise an open order
 *   not fully paid — or refunded in full — reads « Non préparée », a paid one « À confirmer »
 *   (UNCONFIRMED) or « À préparer » (UNFULFILLED), « Partiellement expédiée » when some items
 *   left.
 *
 * REFUNDED IN FULL — an open order that holds nothing any more after a refund (charged −
 * refunded = 0, something refunded). Saleor may still read it `FULL` (it compares what is held
 * with total − granted refunds, both 0). Such an order is never preparable nor shippable, even
 * partly shipped. A partial refund (commercial gesture, item removed) keeps the order
 * preparable as long as Saleor reads it fully paid for what remains. Preparation staff get
 * this as a yes/no computed on the server (`refundedInFull`), never the amounts.
 *
 * Staff without finance access get no refund-related payment statuses (no amounts are read).
 */
import type { OrderWhereInput } from "@studio/gql/graphql";
import type { StatusTone } from "@studio/ui/status-badge";

export type PaymentStatusKey =
	| "attente"
	| "partiel"
	| "reglee"
	| "trop-percu"
	| "aucun"
	| "a-rembourser"
	| "partiellement-remboursee"
	| "remboursee";

export const PAYMENT_STATUSES: Record<PaymentStatusKey, { label: string; tone: StatusTone }> = {
	attente: { label: "En attente de règlement", tone: "pending" },
	partiel: { label: "Partiellement réglée", tone: "warning" },
	reglee: { label: "Réglée", tone: "success" },
	"trop-percu": { label: "Trop-perçu", tone: "warning" },
	aucun: { label: "Aucun règlement", tone: "neutral" },
	"a-rembourser": { label: "Remboursement à faire", tone: "warning" },
	"partiellement-remboursee": { label: "Partiellement remboursée", tone: "info" },
	remboursee: { label: "Remboursée", tone: "neutral" },
};

/** Filters visible only to staff without finance access (no refund information). */
export const BASIC_PAYMENT_KEYS: readonly PaymentStatusKey[] = ["attente", "partiel", "reglee"];

export type FulfilmentStatusKey =
	| "non-preparee"
	| "a-confirmer"
	| "a-preparer"
	| "partielle"
	| "expediee"
	| "annulee"
	| "expiree"
	| "retournee"
	| "brouillon"
	// Pickup (Saleor click & collect): readiness is Studio's own state, the handover is Saleor's
	// fulfilment.
	| "en-preparation"
	| "prete-retrait"
	| "partiellement-retiree"
	| "retiree"
	// Gift card purchase (digital): Saleor issues the cards itself once the order is fully paid.
	| "carte-en-attente"
	| "carte-a-emettre"
	| "carte-emise"
	// « Écart carte cadeau »: paid on paper, but gift card value was counted that no card paid.
	| "ecart-carte";

export const FULFILMENT_STATUSES: Record<FulfilmentStatusKey, { label: string; tone: StatusTone }> = {
	"non-preparee": { label: "Non préparée", tone: "neutral" },
	"a-confirmer": { label: "À confirmer", tone: "warning" },
	"a-preparer": { label: "À préparer", tone: "warning" },
	partielle: { label: "Partiellement expédiée", tone: "info" },
	expediee: { label: "Expédiée", tone: "success" },
	annulee: { label: "Annulée", tone: "danger" },
	expiree: { label: "Expirée", tone: "neutral" },
	retournee: { label: "Retournée", tone: "neutral" },
	brouillon: { label: "Brouillon", tone: "neutral" },
	"en-preparation": { label: "En préparation", tone: "warning" },
	"prete-retrait": { label: "Prête au retrait", tone: "info" },
	"partiellement-retiree": { label: "Partiellement retirée", tone: "info" },
	retiree: { label: "Retirée", tone: "success" },
	"carte-en-attente": { label: "Carte en attente du paiement", tone: "neutral" },
	"carte-a-emettre": { label: "Carte à vérifier", tone: "warning" },
	"carte-emise": { label: "Carte émise", tone: "success" },
	"ecart-carte": { label: "Bloquée : écart carte cadeau", tone: "danger" },
};

const CLOSED = new Set(["CANCELED", "EXPIRED"]);
const OPEN = [
	"UNCONFIRMED",
	"UNFULFILLED",
	"PARTIALLY_FULFILLED",
	"FULFILLED",
	"PARTIALLY_RETURNED",
] as const;
const PAID = new Set(["FULL", "OVERCHARGED"]);
const EPS = 0.000_5;

export type MoneyState = { held: number; refunded: number; balance: number };
export type StatusInput = {
	status: string;
	chargeStatus: string;
	money?: MoneyState | null;
	/** Amount-free signal for staff without finance access (computed on the server). */
	refundedInFull?: boolean;
	/** Delivery request whose fee is not confirmed yet (list display and views only). */
	quotePending?: boolean;
	/** Pickup order (Saleor click & collect), and whether Studio marked it « Prête au retrait ». */
	pickup?: boolean;
	pickupReady?: boolean;
	/** Gift card purchase (nothing to deliver): never prepared or shipped by staff. */
	giftCard?: boolean;
	/** Cancelled order whose gift card amounts Studio has restored (claims all settled). */
	giftCardRestored?: boolean;
	/** « Écart carte cadeau » not settled (or not checkable): preparation is blocked. */
	giftCardGapBlocked?: boolean;
	/** Closed order whose gift card gap payment (held by Studio, not Saleor) is still owed back. */
	gapRefundDue?: boolean;
};

/** Nothing held any more and something refunded (from Saleor's charged / refunded totals). */
export function refundedInFullFrom(
	charged: { amount: number } | null | undefined,
	refunded: { amount: number } | null | undefined,
): boolean {
	return (charged?.amount ?? 0) <= EPS && (refunded?.amount ?? 0) > EPS;
}

export const isRefundedInFull = (input: StatusInput): boolean =>
	input.money ? input.money.held <= EPS && input.money.refunded > EPS : Boolean(input.refundedInFull);

/** Preparation or shipping is possible: open, not shipped, fully paid, not refunded in full. */
export const preparable = (input: StatusInput): boolean =>
	!input.giftCard &&
	!input.giftCardGapBlocked &&
	["UNCONFIRMED", "UNFULFILLED", "PARTIALLY_FULFILLED"].includes(input.status) &&
	PAID.has(input.chargeStatus) &&
	!isRefundedInFull(input);

export function paymentStatusKey(input: StatusInput): PaymentStatusKey | null {
	const { status, chargeStatus, money } = input;
	if (status === "DRAFT") return null;
	if (CLOSED.has(status)) {
		if (!money) return chargeStatus === "NONE" ? "aucun" : null; // no amounts: say nothing more
		// Every refund still owed keeps « Remboursement à faire »: Saleor's money and the gap payment.
		if (money.held > EPS || input.gapRefundDue) return "a-rembourser";
		if (money.refunded > EPS) return "remboursee";
		return "aucun";
	}
	if (money && money.balance > EPS) return "trop-percu";
	// Never « Réglée » once everything was returned (also for preparation staff, no amounts).
	if (isRefundedInFull(input)) return "remboursee";
	if (chargeStatus === "NONE") return "attente";
	if (chargeStatus === "PARTIAL") return "partiel";
	if (chargeStatus === "OVERCHARGED") return money ? "trop-percu" : "reglee";
	if (money && money.refunded > EPS) return "partiellement-remboursee";
	return "reglee";
}

export function fulfilmentStatusKey(input: StatusInput): FulfilmentStatusKey | null {
	const { status, chargeStatus } = input;
	if (input.giftCard && !CLOSED.has(status) && status !== "DRAFT") {
		if (status === "FULFILLED") return "carte-emise";
		// Fully paid but not issued: Saleor issues on full payment, so this needs a look.
		return PAID.has(chargeStatus) && !isRefundedInFull(input) ? "carte-a-emettre" : "carte-en-attente";
	}
	// Nothing may be prepared while gift card value is uncovered (never shown as « À préparer »).
	if (
		input.giftCardGapBlocked &&
		(status === "UNCONFIRMED" || status === "UNFULFILLED") &&
		PAID.has(chargeStatus) &&
		!isRefundedInFull(input)
	)
		return "ecart-carte";
	if (input.pickup) {
		if (status === "FULFILLED") return "retiree";
		if (status === "PARTIALLY_FULFILLED") return "partiellement-retiree";
		if (status === "UNFULFILLED" && PAID.has(chargeStatus) && !isRefundedInFull(input))
			return input.pickupReady ? "prete-retrait" : "en-preparation";
	}
	switch (status) {
		case "CANCELED":
			return "annulee";
		case "EXPIRED":
			return "expiree";
		case "DRAFT":
			return "brouillon";
		case "FULFILLED":
			return "expediee";
		case "RETURNED":
		case "PARTIALLY_RETURNED":
			return "retournee";
		case "PARTIALLY_FULFILLED":
			return "partielle";
		case "UNCONFIRMED":
		case "UNFULFILLED":
			if (!PAID.has(chargeStatus) || isRefundedInFull(input)) return "non-preparee";
			return status === "UNCONFIRMED" ? "a-confirmer" : "a-preparer";
		default:
			return null;
	}
}

export const paymentBadge = (input: StatusInput) => {
	const key = paymentStatusKey(input);
	return key ? { key, ...PAYMENT_STATUSES[key] } : null;
};
export const fulfilmentBadge = (input: StatusInput) => {
	const key = fulfilmentStatusKey(input);
	return key ? { key, ...FULFILMENT_STATUSES[key] } : null;
};

/** « À rembourser »: money the merchant owes the customer right now. */
export const owesRefund = (key: PaymentStatusKey | null) => key === "a-rembourser" || key === "trop-percu";

/**
 * Amount the merchant owes the customer right now (0 when nothing is owed): everything
 * still held on a cancelled / expired order, the overpayment on an open one.
 */
export function refundDueAmount(input: StatusInput): number {
	const key = paymentStatusKey(input);
	if (!input.money || !owesRefund(key)) return 0;
	return key === "a-rembourser" ? Math.max(0, input.money.held) : Math.max(0, input.money.balance);
}

// ---------------------------------------------------------------------------
// Saleor conditions. Native when the status can be expressed with Saleor's filters
// (exact); otherwise a superset of candidates that Studio narrows with the rules above.
// ---------------------------------------------------------------------------

type Condition = { where: OrderWhereInput[]; exact: boolean };
const openStatus: OrderWhereInput = { status: { oneOf: [...OPEN] } };
const closedStatus: OrderWhereInput = { status: { oneOf: ["CANCELED", "EXPIRED"] } };

export function paymentCondition(key: PaymentStatusKey): Condition {
	switch (key) {
		case "attente":
			// Open + NONE; an open order fully refunded without a grant reads NONE too → narrow.
			return { where: [openStatus, { chargeStatus: { eq: "NONE" } }], exact: false };
		case "partiel":
			return { where: [openStatus, { chargeStatus: { eq: "PARTIAL" } }], exact: false };
		case "trop-percu":
			return { where: [openStatus, { chargeStatus: { eq: "OVERCHARGED" } }], exact: true };
		case "reglee":
		case "partiellement-remboursee":
			return { where: [openStatus, { chargeStatus: { oneOf: ["FULL", "OVERCHARGED"] } }], exact: false };
		case "remboursee":
			return { where: [{ status: { oneOf: [...OPEN, "CANCELED", "EXPIRED"] } }], exact: false };
		case "aucun":
		case "a-rembourser":
			return { where: [closedStatus], exact: false };
	}
}

/** « À rembourser » candidates: closed orders, or open overpaid ones. */
export const refundDueCondition: Condition = {
	where: [{ OR: [closedStatus, { AND: [openStatus, { chargeStatus: { eq: "OVERCHARGED" } }] }] }],
	exact: false,
};

/**
 * Fulfilment conditions. Saleor cannot tell « refunded in full » (it may read `FULL`), so the
 * statuses that depend on it give candidates that Studio narrows (not exact).
 */
export function fulfilmentCondition(key: FulfilmentStatusKey): Condition {
	const paid: OrderWhereInput = { chargeStatus: { oneOf: ["FULL", "OVERCHARGED"] } };
	switch (key) {
		case "non-preparee":
			return { where: [{ status: { oneOf: ["UNCONFIRMED", "UNFULFILLED"] } }], exact: false };
		case "a-confirmer":
			return { where: [{ status: { eq: "UNCONFIRMED" } }, paid], exact: false };
		case "a-preparer":
			return { where: [{ status: { eq: "UNFULFILLED" } }, paid], exact: false };
		case "partielle":
			return { where: [{ status: { eq: "PARTIALLY_FULFILLED" } }], exact: true };
		case "expediee":
			// Gift card purchases are FULFILLED too (« Carte émise »): Studio narrows.
			return { where: [{ status: { eq: "FULFILLED" } }], exact: false };
		case "carte-en-attente":
			return {
				where: [
					{ status: { oneOf: ["UNCONFIRMED", "UNFULFILLED"] } },
					{ metadata: { key: "murideen_gift_card_order", value: { eq: "1" } } },
				],
				exact: false,
			};
		case "carte-a-emettre":
			return {
				where: [
					{ status: { oneOf: ["UNCONFIRMED", "UNFULFILLED"] } },
					paid,
					{ metadata: { key: "murideen_gift_card_order", value: { eq: "1" } } },
				],
				exact: false,
			};
		case "carte-emise":
			return {
				where: [
					{ status: { eq: "FULFILLED" } },
					{ metadata: { key: "murideen_gift_card_order", value: { eq: "1" } } },
				],
				exact: false,
			};
		case "annulee":
			return { where: [{ status: { eq: "CANCELED" } }], exact: true };
		case "expiree":
			return { where: [{ status: { eq: "EXPIRED" } }], exact: true };
		case "retournee":
			return { where: [{ status: { oneOf: ["RETURNED", "PARTIALLY_RETURNED"] } }], exact: true };
		case "brouillon":
			return { where: [{ status: { eq: "DRAFT" } }], exact: true };
		case "en-preparation":
			return { where: [{ status: { eq: "UNFULFILLED" } }, paid, { isClickAndCollect: true }], exact: false };
		case "prete-retrait":
			return {
				where: [
					{ status: { eq: "UNFULFILLED" } },
					{ isClickAndCollect: true },
					{ metadata: { key: "murideen_pickup_ready", value: { eq: "1" } } },
				],
				exact: false,
			};
		case "ecart-carte":
			return {
				where: [{ status: { oneOf: ["UNCONFIRMED", "UNFULFILLED"] } }, paid, { isGiftCardUsed: true }],
				exact: false,
			};
		case "partiellement-retiree":
			return { where: [{ status: { eq: "PARTIALLY_FULFILLED" } }, { isClickAndCollect: true }], exact: true };
		case "retiree":
			return { where: [{ status: { eq: "FULFILLED" } }, { isClickAndCollect: true }], exact: true };
	}
}
