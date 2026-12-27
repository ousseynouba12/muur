/**
 * What each order counts for in « Statistiques » (pure). Definitions approved in Phase 9 and kept
 * in the simplification:
 *
 * - **Sale** (Ventes nettes): a merchandise order (not a gift card purchase) that is fully paid —
 *   charge status FULL/OVERCHARGED, or the money received covers the total, or nothing is left to
 *   pay because cards covered it — with no open gift card gap, and not a delivery request whose fee
 *   is still to confirm. Value: subtotal + delivery after discounts, before gift cards, minus the
 *   money actually refunded for it (an overpayment given back is not a sales refund; a granted but
 *   unexecuted refund is not deducted) and the card value restored. A cancelled or expired order
 *   counts only for the goods that left and did not come back.
 * - **Open gift card gap**: card value Saleor counted on the order that no card was debited for,
 *   neither paid by the customer nor accepted by the owner — never money received, never a sale.
 * - **Receipts** (Encaissements nets) are money movements dated when they happened (see sections).
 */
import type { StatsOrder } from "./model";

const EPS = 0.005;
const round = (value: number) => Math.round(value * 100) / 100;
const FULL = new Set(["FULL", "OVERCHARGED"]);
const CLOSED = new Set(["CANCELED", "EXPIRED"]);

export type StatusKey = "reglee" | "attente" | "partielle" | "demande" | "ecart" | "remboursee" | "annulee";

export type OrderFacts = {
	order: StatsOrder;
	/** Usable for figures: not a draft, in the channel's currency. */
	usable: boolean;
	giftCardPurchase: boolean;
	merchandise: boolean;
	closed: boolean;
	fullyPaid: boolean;
	gapPending: boolean;
	quotePending: boolean;
	sale: boolean;
	/** Ventes nettes contribution. */
	saleValue: number;
	/** subtotal + delivery (after discounts, before gift cards) — the base of `saleValue`. */
	gross: number;
	/** Money refunded for the sale plus card value restored (0..gross). */
	salesRefund: number;
	status: StatusKey;
};

export function orderFacts(order: StatsOrder, currency: string): OrderFacts {
	const usable = order.status !== "DRAFT" && order.currency === currency;
	const giftCardPurchase = order.lines.length > 0 && order.lines.every((line) => line.giftCard);
	const merchandise = usable && !giftCardPurchase;
	const closed = CLOSED.has(order.status);
	const saleor = order.movements.filter((m) => m.source === "saleor" && m.currency === order.currency);
	const received = round(saleor.reduce((sum, m) => sum + m.received, 0));
	const refunded = round(saleor.reduce((sum, m) => sum + m.refunded, 0));
	const gross = round(order.subtotal + order.shipping);
	const fullyPaid =
		!closed && (FULL.has(order.chargeStatus) || received >= order.total - EPS || order.total <= EPS);

	// Gift card gap: counted by Saleor minus debited from the cards, unless resolved.
	const counted = round(gross - order.total);
	const uncovered = round(counted - order.cardDebited);
	const resolved = order.gap.paid ?? order.gap.loss ?? 0;
	const gapPending = fullyPaid && counted > EPS && uncovered > EPS && resolved < uncovered - EPS;

	const quotePending = !closed && order.quotePending && order.lines.some((line) => line.shippingRequired);
	const overpaid = Math.max(0, received - order.total);
	const salesRefund = round(Math.min(gross, Math.max(0, refunded - overpaid) + order.restored));

	let sale = false;
	let saleValue = 0;
	if (merchandise) {
		if (closed) {
			const kept = order.lines.reduce(
				(sum, line) => sum + (line.giftCard ? 0 : line.unit * (order.keptQuantity.get(line.id) ?? 0)),
				0,
			);
			sale = kept > EPS;
			saleValue = round(kept);
		} else if (fullyPaid && !gapPending && !quotePending) {
			sale = true;
			saleValue = round(Math.max(0, gross - salesRefund));
		}
	}

	const status: StatusKey = closed
		? "annulee"
		: quotePending
			? "demande"
			: gapPending
				? "ecart"
				: sale && saleValue <= EPS
					? "remboursee"
					: fullyPaid
						? "reglee"
						: order.chargeStatus === "PARTIAL"
							? "partielle"
							: "attente";

	return {
		order,
		usable,
		giftCardPurchase,
		merchandise,
		closed,
		fullyPaid,
		gapPending,
		quotePending,
		sale,
		saleValue,
		gross,
		salesRefund,
		status,
	};
}
