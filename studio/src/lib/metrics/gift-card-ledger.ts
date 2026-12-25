/**
 * Money, sales and gift card figures for the statistics module (pure; not displayed yet).
 *
 * Three figures that must never be added to one another:
 * - **Encaissements** (cash receipts): Wave / Orange Money money received minus refunded —
 *   `metrics/payments.ts`. A gift card purchase is cash; using a card is not (no transaction).
 * - **Ventes de marchandises** (merchandise sales): value of the articles and delivery of orders
 *   that are not gift card purchases, whether paid in cash or with card value. A gift card
 *   purchase is not a sale of merchandise: it creates a liability, settled when the card is used.
 * - **Cartes cadeaux en circulation** (outstanding liability): sum of the cards' current balances,
 *   from Saleor — what customers may still spend without paying again.
 *
 * Orders are counted once settled (fully paid, refunds deducted from `cash`); an unpaid order is
 * neither a sale nor cash, and the card value it holds is already out of the outstanding balance.
 *
 * Cancelled orders are not assumed empty: Saleor cancels an order once every fulfilment is
 * cancelled, returned, refunded or replaced, so goods may have left without coming back (a
 * « refunded » or « replaced » fulfilment). Their sale is the value of those goods (`shippedGross`,
 * 0 when nothing left); whatever cash is still held on them shows in `cancelledHeld` and in the
 * merchandise identity until it is refunded.
 *
 * « Écart carte cadeau » (`@studio/lib/giftcards/discrepancy`): value Saleor counted as paid by
 * cards that no card was debited for. Card value is what the cards were actually debited; the gap
 * is either paid by the customer (cash recorded by Studio, outside Saleor's transactions) or
 * accepted as a loss by the owner (neither cash nor card).
 *
 * Identities (checked by `reconcile`):
 *   cash received for orders = merchandise paid in cash + gift cards sold
 *   merchandise sales        = merchandise paid in cash + merchandise paid with cards + losses accepted
 *   outstanding              = issued + top-ups − used − deductions (from each card's history)
 */

export type LedgerOrder = {
	/** Every line is a gift card (MURIDEEN sells them on their own). */
	giftCardPurchase: boolean;
	/** Articles + delivery after discounts, before gift cards (Saleor subtotal + shipping). */
	gross: number;
	/** What remains after gift cards (Saleor total): the part payable in cash. */
	total: number;
	/** Cash actually received and kept for this order (charged − refunded). */
	cash: number;
	/** What the cards were debited for this order, net of restorations (defaults to gross − total). */
	giftCardDebited?: number;
	/** Gap paid by the customer (recorded by Studio, not a Saleor transaction). */
	gapCash?: number;
	/** Gap payment given back to the customer (recorded by Studio after a cancellation). */
	gapRefunded?: number;
	/** Gap the owner accepted as a loss. */
	gapLoss?: number;
	/** Cancelled or expired order. */
	cancelled?: boolean;
	/** Cancelled order: value of goods that left the shop and did not come back (default 0). */
	shippedGross?: number;
};

export type LedgerCardEvent = {
	type: string;
	/** Balance before and after, when the event changed it. */
	before?: number | null;
	after?: number | null;
	/** Initial balance for ISSUED / BOUGHT. */
	initial?: number | null;
};

export type LedgerCard = { current: number; events: readonly LedgerCardEvent[] };

const round = (value: number) => Math.round(value * 100) / 100;

export function salesBreakdown(orders: readonly LedgerOrder[]) {
	let merchandiseSales = 0;
	let merchandiseCash = 0;
	let merchandiseCard = 0;
	let giftCardsSold = 0;
	let losses = 0;
	let cash = 0;
	let cancelledHeld = 0;
	for (const order of orders) {
		const received = order.cash + (order.gapCash ?? 0) - (order.gapRefunded ?? 0);
		cash += received;
		if (order.giftCardPurchase) {
			giftCardsSold += received;
			continue;
		}
		if (order.cancelled) {
			// Only goods that actually left are a sale; nothing else, whatever the order's total was.
			const shipped = order.shippedGross ?? 0;
			merchandiseSales += shipped;
			merchandiseCard += order.giftCardDebited ?? 0;
			merchandiseCash += received;
			losses += Math.min(order.gapLoss ?? 0, shipped);
			cancelledHeld += received;
			continue;
		}
		merchandiseSales += order.gross;
		merchandiseCard += order.giftCardDebited ?? Math.max(0, order.gross - order.total);
		merchandiseCash += received;
		losses += order.gapLoss ?? 0;
	}
	return {
		cash: round(cash),
		merchandiseSales: round(merchandiseSales),
		merchandiseCash: round(merchandiseCash),
		merchandiseCard: round(merchandiseCard),
		giftCardsSold: round(giftCardsSold),
		losses: round(losses),
		cancelledHeld: round(cancelledHeld),
	};
}

export function giftCardLedger(cards: readonly LedgerCard[]) {
	let issued = 0;
	let used = 0;
	let topUps = 0;
	let deductions = 0;
	let outstanding = 0;
	for (const card of cards) {
		outstanding += card.current;
		for (const event of card.events) {
			if (event.type === "ISSUED" || event.type === "BOUGHT") issued += event.initial ?? 0;
			const delta = event.before != null && event.after != null ? event.after - event.before : 0;
			if (event.type === "USED_IN_ORDER") used += Math.max(0, -delta);
			if (event.type === "BALANCE_ADJUSTED") {
				if (delta > 0) topUps += delta;
				else deductions += -delta;
			}
		}
	}
	return {
		issued: round(issued),
		used: round(used),
		topUps: round(topUps),
		deductions: round(deductions),
		outstanding: round(outstanding),
	};
}

/** Differences between the identities above (all zero when nothing is counted twice). */
export function reconcile(orders: readonly LedgerOrder[], cards: readonly LedgerCard[]) {
	const sales = salesBreakdown(orders);
	const ledger = giftCardLedger(cards);
	return {
		cash: round(sales.cash - (sales.merchandiseCash + sales.giftCardsSold)),
		merchandise: round(
			sales.merchandiseSales - (sales.merchandiseCash + sales.merchandiseCard + sales.losses),
		),
		liability: round(ledger.outstanding - (ledger.issued + ledger.topUps - ledger.used - ledger.deductions)),
	};
}
