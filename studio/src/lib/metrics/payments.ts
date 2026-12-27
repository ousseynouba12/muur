/**
 * Collected payments in a period, from Saleor's dated payment records (pure).
 *
 * Definition: "Encaissements" = money received in the period minus money refunded in the
 * period, in the store currency, dated by when each payment or refund was recorded (cash
 * basis). The order creation date is irrelevant.
 *
 * Sources and rules mirror Saleor 3.23 (saleor/payment/transaction_item_calculations.py):
 * - Transaction events without a PSP reference (manual settlement — orderMarkAsPaid, manual
 *   adjustments) count individually: CHARGE_SUCCESS (+received; manual corrections may be
 *   negative), CHARGE_BACK (−received), REFUND_SUCCESS (+refunded), REFUND_REVERSE (−refunded).
 * - Events with a PSP reference are grouped per transaction, reference and action, like
 *   Saleor: only the latest success counts, and it is ignored if a newer failure exists for
 *   the same reference; the latest CHARGE_BACK / REFUND_REVERSE counts once.
 * - Legacy payments: successful CAPTURE (+received) and REFUND (+refunded) transactions.
 * Amounts in another currency are not added; they are counted separately and reported.
 */
export type MoneyValue = { amount: number; currency: string };

export type PaymentEventInput = {
	/** Saleor marks it nullable; an event without a type is ignored. */
	type?: string | null;
	pspReference?: string | null;
	createdAt: string;
	amount: MoneyValue;
};

export type OrderPaymentsInput = {
	id: string;
	transactions?: ReadonlyArray<{ id: string; events: ReadonlyArray<PaymentEventInput> }> | null;
	payments?: ReadonlyArray<{
		id: string;
		transactions?: ReadonlyArray<{
			kind: string;
			isSuccess: boolean;
			created: string;
			amount?: MoneyValue | null;
		}> | null;
	}> | null;
};

export type CollectedPayments = {
	received: number;
	refunded: number;
	net: number;
	/** Recorded movements counted in the period. */
	movements: number;
	/** Orders with at least one movement in the period. */
	orders: number;
	/** Movements in another currency, left out of the totals. */
	otherCurrencyMovements: number;
};

type Movement = { at: number; received: number; refunded: number; currency: string };

/** One dated money movement of an order, with the transaction that holds it (null: legacy payment). */
export type PaymentMovement = Movement & { transactionId: string | null };

const time = (value: string) => Date.parse(value);

function fromTransaction(events: ReadonlyArray<PaymentEventInput>): Movement[] {
	const movements: Movement[] = [];
	const add = (event: PaymentEventInput, received: number, refunded: number) =>
		movements.push({ at: time(event.createdAt), received, refunded, currency: event.amount.currency });

	const groups = new Map<string, PaymentEventInput[]>();
	for (const event of events) {
		if (!event.pspReference) {
			const value = event.amount.amount;
			if (event.type === "CHARGE_SUCCESS") add(event, value, 0);
			else if (event.type === "CHARGE_BACK") add(event, -value, 0);
			else if (event.type === "REFUND_SUCCESS") add(event, 0, value);
			else if (event.type === "REFUND_REVERSE") add(event, 0, -value);
			continue;
		}
		const list = groups.get(event.pspReference) ?? [];
		list.push(event);
		groups.set(event.pspReference, list);
	}

	const latest = (list: PaymentEventInput[], type: string) =>
		list
			.filter((event) => event.type === type)
			.sort((a, b) => time(a.createdAt) - time(b.createdAt))
			.at(-1);

	for (const list of groups.values()) {
		const chargeSuccess = latest(list, "CHARGE_SUCCESS");
		const chargeFailure = latest(list, "CHARGE_FAILURE");
		if (chargeSuccess && !(chargeFailure && time(chargeFailure.createdAt) > time(chargeSuccess.createdAt))) {
			add(chargeSuccess, chargeSuccess.amount.amount, 0);
		}
		const chargeBack = latest(list, "CHARGE_BACK");
		if (chargeBack) add(chargeBack, -chargeBack.amount.amount, 0);

		const refundSuccess = latest(list, "REFUND_SUCCESS");
		const refundFailure = latest(list, "REFUND_FAILURE");
		if (refundSuccess && !(refundFailure && time(refundFailure.createdAt) > time(refundSuccess.createdAt))) {
			add(refundSuccess, 0, refundSuccess.amount.amount);
		}
		const refundReverse = latest(list, "REFUND_REVERSE");
		if (refundReverse) add(refundReverse, 0, -refundReverse.amount.amount);
	}
	return movements;
}

function fromLegacyPayments(payments: OrderPaymentsInput["payments"]): Movement[] {
	const movements: Movement[] = [];
	for (const payment of payments ?? []) {
		for (const transaction of payment.transactions ?? []) {
			if (!transaction.isSuccess || !transaction.amount) continue;
			const at = time(transaction.created);
			const currency = transaction.amount.currency;
			if (transaction.kind === "CAPTURE")
				movements.push({ at, received: transaction.amount.amount, refunded: 0, currency });
			else if (transaction.kind === "REFUND")
				movements.push({ at, received: 0, refunded: transaction.amount.amount, currency });
		}
	}
	return movements;
}

/** Every counted movement of an order (same rules as `collectedPaymentsInPeriod`), undated filter. */
export function orderPaymentMovements(order: OrderPaymentsInput): PaymentMovement[] {
	return [
		...(order.transactions ?? []).flatMap((transaction) =>
			fromTransaction(transaction.events).map((movement) => ({ ...movement, transactionId: transaction.id })),
		),
		...fromLegacyPayments(order.payments).map((movement) => ({ ...movement, transactionId: null })),
	];
}

/** Rounds to cents to avoid floating-point noise in sums of decimal amounts. */
const round = (value: number) => Math.round(value * 100) / 100;

export function collectedPaymentsInPeriod(
	orders: ReadonlyArray<OrderPaymentsInput>,
	period: { from: Date; to: Date; currency: string },
): CollectedPayments {
	const from = period.from.getTime();
	const to = period.to.getTime();
	const result: CollectedPayments = {
		received: 0,
		refunded: 0,
		net: 0,
		movements: 0,
		orders: 0,
		otherCurrencyMovements: 0,
	};

	for (const order of orders) {
		const movements = orderPaymentMovements(order).filter(
			(movement) => Number.isFinite(movement.at) && movement.at >= from && movement.at < to,
		);
		let counted = false;
		for (const movement of movements) {
			if (movement.currency !== period.currency) {
				result.otherCurrencyMovements++;
				continue;
			}
			result.received += movement.received;
			result.refunded += movement.refunded;
			result.movements++;
			counted = true;
		}
		if (counted) result.orders++;
	}
	result.received = round(result.received);
	result.refunded = round(result.refunded);
	result.net = round(result.received - result.refunded);
	return result;
}
