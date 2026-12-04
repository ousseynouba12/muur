/**
 * Manual settlement and refund rules (pure; Saleor stays the source of truth).
 *
 * Settlements are recorded on a per-order, per-method "settlement container" transaction
 * with `transactionEventReport(CHARGE_SUCCESS, pspReference = reference)`. Saleor
 * de-duplicates a report atomically per (transaction, reference, type), recomputes the
 * order's charged amount and charge status, and fires its own "fully paid" flow.
 * Refunds: a granted refund (amount + reason, lowers what the customer owes) then
 * `REFUND_SUCCESS` on the transaction that holds the money.
 */
import { compareMoney, roundMoney } from "./money";

export type SettlementMethod = "wave" | "orange_money";
export const SETTLEMENT_METHODS: readonly SettlementMethod[] = ["wave", "orange_money"];
export const METHOD_LABELS: Record<SettlementMethod, string> = { wave: "Wave", orange_money: "Orange Money" };

/** Metadata on Studio's settlement transactions. */
export const SETTLEMENT_METHOD_KEY = "murideen.settlement.method";
export const referenceKey = (method: SettlementMethod, reference: string) =>
	`murideen.ref.${method}.${reference}`;
export const refundReferenceKey = (reference: string) => `murideen.refund.${reference}`;

/** Wave / Orange Money transaction IDs: letters, digits and . _ - (case-insensitive). */
export function normalizeReference(raw: string): string | null {
	const value = raw.trim().replace(/\s+/g, "").toUpperCase();
	return /^[A-Z0-9][A-Z0-9._-]{3,63}$/.test(value) ? value : null;
}

export type Money = { amount: number; currency: string };
export type TransactionInput = {
	id: string;
	name: string;
	createdAt: string;
	chargedAmount: Money;
	refundedAmount: Money;
	metadata: readonly { key: string; value: string }[];
};
export type FinanceInput = {
	status: string;
	chargeStatus: string;
	total: Money;
	totalCharged: Money;
	totalBalance: Money;
	totalGrantedRefund: Money;
	transactions: readonly TransactionInput[];
};

export type OrderFinance = {
	currency: string;
	total: number;
	granted: number;
	/** Total minus granted refunds: what the customer owes in all. */
	due: number;
	/** Money currently held (charged minus refunded), as Saleor computes it. */
	held: number;
	/** Everything received so far (held + refunded). */
	received: number;
	refunded: number;
	outstanding: number;
	overpaid: number;
};

export function orderFinance(order: FinanceInput): OrderFinance {
	const currency = order.total.currency;
	const refunded = order.transactions.reduce((sum, t) => sum + t.refundedAmount.amount, 0);
	const held = order.totalCharged.amount;
	const balance = order.totalBalance.amount;
	return {
		currency,
		total: order.total.amount,
		granted: order.totalGrantedRefund.amount,
		due: roundMoney(Math.max(0, order.total.amount - order.totalGrantedRefund.amount), currency),
		held: roundMoney(held, currency),
		received: roundMoney(held + refunded, currency),
		refunded: roundMoney(refunded, currency),
		outstanding: roundMoney(Math.max(0, -balance), currency),
		overpaid: roundMoney(Math.max(0, balance), currency),
	};
}

const OPEN_STATUSES = new Set(["UNCONFIRMED", "UNFULFILLED", "PARTIALLY_FULFILLED", "FULFILLED"]);
const CLOSED_STATUSES = new Set(["CANCELED", "EXPIRED"]);
const FULLY_PAID = new Set(["FULL", "OVERCHARGED"]);

export type Refusal = { ok: false; reason: string };
export type Eligibility = { ok: true } | Refusal;

export function settlementEligibility(order: FinanceInput): Eligibility {
	if (CLOSED_STATUSES.has(order.status)) {
		return { ok: false, reason: "Cette commande est annulée : elle ne peut plus recevoir de règlement." };
	}
	if (!OPEN_STATUSES.has(order.status)) {
		return { ok: false, reason: "Cette commande ne peut pas recevoir de règlement dans son état actuel." };
	}
	if (orderFinance(order).outstanding <= 0) {
		return { ok: false, reason: "Cette commande est déjà entièrement réglée." };
	}
	return { ok: true };
}

export type SettlementInput = {
	method: string;
	amount: number | null;
	currency: string;
	reference: string;
	verified: boolean;
};
export type SettlementFieldErrors = Partial<Record<"method" | "amount" | "reference" | "verified", string>>;
export type ValidSettlement = {
	method: SettlementMethod;
	amount: number;
	reference: string;
	completesPayment: boolean;
};

export function validateSettlement(
	input: SettlementInput,
	order: FinanceInput,
	enabledMethods: readonly SettlementMethod[],
): { ok: true; value: ValidSettlement } | { ok: false; errors: SettlementFieldErrors; message?: string } {
	const eligibility = settlementEligibility(order);
	if (!eligibility.ok) return { ok: false, errors: {}, message: eligibility.reason };
	const finance = orderFinance(order);
	const errors: SettlementFieldErrors = {};
	const method = SETTLEMENT_METHODS.find((m) => m === input.method);
	if (!method || !enabledMethods.includes(method)) errors.method = "Choisissez Wave ou Orange Money.";
	if (input.currency !== finance.currency) {
		return {
			ok: false,
			errors: {},
			message: `La devise ne correspond pas à celle de la commande (${finance.currency}).`,
		};
	}
	if (input.amount === null || !(input.amount > 0)) {
		errors.amount = "Saisissez le montant réellement reçu.";
	} else if (compareMoney(input.amount, finance.outstanding, finance.currency) > 0) {
		errors.amount = "Le montant dépasse le reste à régler.";
	}
	const reference = normalizeReference(input.reference);
	if (!reference) errors.reference = "Saisissez la référence de la transaction (4 à 64 lettres ou chiffres).";
	if (!input.verified) errors.verified = "Confirmez avoir vérifié la réception des fonds.";
	if (Object.keys(errors).length > 0 || !method || !reference || input.amount === null)
		return { ok: false, errors };
	const amount = roundMoney(input.amount, finance.currency);
	return {
		ok: true,
		value: {
			method,
			amount,
			reference,
			completesPayment: compareMoney(amount, finance.outstanding, finance.currency) === 0,
		},
	};
}

/** Oldest Studio settlement transaction for this method (stable under concurrent creation). */
export function settlementContainer(
	transactions: readonly TransactionInput[],
	method: SettlementMethod,
): TransactionInput | null {
	return (
		[...transactions]
			.filter((t) => t.metadata.some((m) => m.key === SETTLEMENT_METHOD_KEY && m.value === method))
			.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))[0] ?? null
	);
}

export function methodOf(transaction: TransactionInput): SettlementMethod | null {
	const value = transaction.metadata.find((m) => m.key === SETTLEMENT_METHOD_KEY)?.value;
	return SETTLEMENT_METHODS.find((m) => m === value) ?? null;
}

/** A cancelled or expired order that still holds money must be refunded by the merchant. */
export function refundStillDue(order: FinanceInput): number {
	return CLOSED_STATUSES.has(order.status) ? Math.max(0, orderFinance(order).held) : 0;
}

export function refundEligibility(order: FinanceInput): Eligibility {
	if (order.status === "DRAFT") return { ok: false, reason: "Un brouillon ne peut pas être remboursé." };
	if (orderFinance(order).held <= 0) return { ok: false, reason: "Aucun montant encaissé à rembourser." };
	return { ok: true };
}

export type RefundInput = {
	method: string;
	amount: number | null;
	currency: string;
	reference: string;
	reason: string;
	reasonReferenceId: string;
	confirmed: boolean;
};
export type RefundFieldErrors = Partial<
	Record<"method" | "amount" | "reference" | "reason" | "reasonReferenceId" | "confirmed", string>
>;
export type ValidRefund = {
	method: SettlementMethod;
	amount: number;
	reference: string;
	reason: string;
	reasonReferenceId: string | null;
	transaction: TransactionInput;
};

/** The transaction the refund is recorded on: same method first, then any holding enough. */
export function pickRefundTransaction(
	transactions: readonly TransactionInput[],
	method: SettlementMethod,
	amount: number,
	currency: string,
): TransactionInput | null {
	const holding = (t: TransactionInput) => compareMoney(t.chargedAmount.amount, amount, currency) >= 0;
	const byHeld = (a: TransactionInput, b: TransactionInput) =>
		b.chargedAmount.amount - a.chargedAmount.amount;
	return (
		[...transactions].filter((t) => methodOf(t) === method && holding(t)).sort(byHeld)[0] ??
		[...transactions].filter(holding).sort(byHeld)[0] ??
		null
	);
}

export function validateRefund(
	input: RefundInput,
	order: FinanceInput,
	/** Saleor refund reasons when a reason type is configured (then one is required). */
	options: { reasons: readonly { id: string; title: string }[] | null },
): { ok: true; value: ValidRefund } | { ok: false; errors: RefundFieldErrors; message?: string } {
	const eligibility = refundEligibility(order);
	if (!eligibility.ok) return { ok: false, errors: {}, message: eligibility.reason };
	const finance = orderFinance(order);
	if (input.currency !== finance.currency) {
		return {
			ok: false,
			errors: {},
			message: `La devise ne correspond pas à celle de la commande (${finance.currency}).`,
		};
	}
	const errors: RefundFieldErrors = {};
	const method = SETTLEMENT_METHODS.find((m) => m === input.method);
	if (!method) errors.method = "Choisissez le moyen utilisé pour rembourser.";
	if (input.amount === null || !(input.amount > 0)) errors.amount = "Saisissez le montant remboursé.";
	else if (compareMoney(input.amount, finance.held, finance.currency) > 0) {
		errors.amount = "Le montant dépasse ce qui peut encore être remboursé.";
	}
	const reference = normalizeReference(input.reference);
	if (!reference) errors.reference = "Saisissez la référence du remboursement (4 à 64 lettres ou chiffres).";
	// With Saleor reasons, the chosen reason is the motive and the note is optional;
	// without them, the written motive is required.
	const note = input.reason.trim().replace(/\s+/g, " ");
	if (note.length > 200 || /[<>]/.test(note) || (!options.reasons && note.length < 3)) {
		errors.reason = options.reasons
			? "La précision ne peut pas dépasser 200 caractères."
			: "Indiquez le motif du remboursement (3 à 200 caractères).";
	}
	let reasonReferenceId: string | null = null;
	let reason = note;
	if (options.reasons) {
		const chosen = options.reasons.find((option) => option.id === input.reasonReferenceId);
		if (!chosen) errors.reasonReferenceId = "Choisissez le motif du remboursement.";
		else {
			reasonReferenceId = chosen.id;
			reason = note ? `${chosen.title} — ${note}` : chosen.title;
		}
	}
	if (!input.confirmed) errors.confirmed = "Confirmez avoir effectivement remboursé la cliente.";
	if (Object.keys(errors).length > 0 || !method || !reference || input.amount === null)
		return { ok: false, errors };
	const amount = roundMoney(input.amount, finance.currency);
	const transaction = pickRefundTransaction(order.transactions, method, amount, finance.currency);
	if (!transaction) {
		return {
			ok: false,
			errors: {
				amount:
					"Aucun règlement unique ne couvre ce montant. Enregistrez le remboursement en plusieurs fois.",
			},
		};
	}
	return { ok: true, value: { method, amount, reference, reason, reasonReferenceId, transaction } };
}

/** Shown when an open order was refunded in full: it can no longer be prepared nor shipped. */
export const REFUNDED_IN_FULL_REASON =
	"La commande a été entièrement remboursée : elle ne peut plus être préparée ni expédiée.";

/**
 * `refundedInFull` is required (computed on the server from Saleor's charged / refunded
 * totals): Saleor may read an order refunded in full as FULL, which must never ship.
 */
export function fulfilmentEligibility(order: {
	status: string;
	chargeStatus: string;
	refundedInFull: boolean;
}): Eligibility {
	if (CLOSED_STATUSES.has(order.status)) return { ok: false, reason: "Commande annulée." };
	if (order.refundedInFull) return { ok: false, reason: REFUNDED_IN_FULL_REASON };
	if (!FULLY_PAID.has(order.chargeStatus)) {
		return { ok: false, reason: "La commande doit être entièrement réglée avant la préparation." };
	}
	if (order.status === "UNCONFIRMED") return { ok: false, reason: "Confirmez d'abord la commande." };
	if (order.status !== "UNFULFILLED" && order.status !== "PARTIALLY_FULFILLED") {
		return { ok: false, reason: "Il ne reste rien à expédier." };
	}
	return { ok: true };
}

export function confirmEligibility(order: { status: string }): Eligibility {
	return order.status === "UNCONFIRMED"
		? { ok: true }
		: { ok: false, reason: "La commande est déjà confirmée." };
}

export function cancelEligibility(order: {
	status: string;
	fulfillments: readonly { status: string }[];
}): Eligibility {
	if (CLOSED_STATUSES.has(order.status)) return { ok: false, reason: "La commande est déjà annulée." };
	if (order.status !== "UNCONFIRMED" && order.status !== "UNFULFILLED") {
		return { ok: false, reason: "Une commande déjà expédiée, même en partie, ne peut pas être annulée ici." };
	}
	if (order.fulfillments.some((f) => f.status !== "CANCELED")) {
		return { ok: false, reason: "Une commande déjà expédiée, même en partie, ne peut pas être annulée ici." };
	}
	return { ok: true };
}

export type FulfilLine = {
	id: string;
	quantityToFulfill: number;
	allocations: readonly { quantity: number; warehouse: { id: string } }[];
	stocks: readonly { quantity: number; quantityAllocated: number; warehouse: { id: string } }[];
};
export type FulfilmentPlan = { orderLineId: string; stocks: { warehouse: string; quantity: number }[] }[];

/**
 * Turns "line → quantity" into Saleor's per-warehouse fulfilment input: taken from the
 * line's allocations first (what Saleor reserved), then from the channel warehouse with
 * the most stock. Refuses anything above what remains to ship.
 */
export function planFulfilment(
	lines: readonly FulfilLine[],
	requested: Record<string, number>,
	channelWarehouseIds: ReadonlySet<string>,
): { ok: true; plan: FulfilmentPlan } | { ok: false; message: string } {
	const plan: FulfilmentPlan = [];
	for (const [lineId, quantity] of Object.entries(requested)) {
		if (!Number.isInteger(quantity) || quantity < 0) return { ok: false, message: "Quantité invalide." };
		if (quantity === 0) continue;
		const line = lines.find((l) => l.id === lineId);
		if (!line) return { ok: false, message: "Un article ne fait pas partie de cette commande." };
		if (quantity > line.quantityToFulfill) {
			return { ok: false, message: "La quantité dépasse ce qui reste à expédier." };
		}
		let left = quantity;
		const stocks: { warehouse: string; quantity: number }[] = [];
		for (const allocation of line.allocations) {
			if (left === 0) break;
			const take = Math.min(left, allocation.quantity);
			if (take > 0) {
				stocks.push({ warehouse: allocation.warehouse.id, quantity: take });
				left -= take;
			}
		}
		if (left > 0) {
			const fallback = [...line.stocks]
				.filter((s) => channelWarehouseIds.has(s.warehouse.id))
				.sort((a, b) => b.quantity - b.quantityAllocated - (a.quantity - a.quantityAllocated))[0];
			if (!fallback) return { ok: false, message: "Aucun entrepôt de la boutique ne détient cet article." };
			const existing = stocks.find((s) => s.warehouse === fallback.warehouse.id);
			if (existing) existing.quantity += left;
			else stocks.push({ warehouse: fallback.warehouse.id, quantity: left });
		}
		plan.push({ orderLineId: line.id, stocks });
	}
	if (plan.length === 0) return { ok: false, message: "Choisissez au moins un article à expédier." };
	return { ok: true, plan };
}
