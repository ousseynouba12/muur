/**
 * Presenting an order-level discount (whole-order code, automatic cart offer).
 *
 * Saleor spreads such a discount over the lines in proportion to their totals, so the line totals
 * and the subtotal it returns are already net of it. Shown as « Sous-total », « Réduction »,
 * « Total », the subtotal must be the amount before the discount, and so must the lines, or the
 * rows would not add up. Line-level discounts (catalogue promotions) stay in the line prices.
 */

/** Digits of a currency's smallest unit (XOF: 0). */
export function currencyDigits(currency: string, locale = "fr-FR"): number {
	try {
		return (
			new Intl.NumberFormat(locale, { style: "currency", currency }).resolvedOptions()
				.maximumFractionDigits ?? 2
		);
	} catch {
		return 2;
	}
}

/**
 * Line totals before an order-level discount, summing exactly to `sum(lineTotals) + discount`
 * (largest-remainder rounding in the currency's smallest unit).
 */
export function linesBeforeOrderDiscount(
	lineTotals: readonly number[],
	discount: number,
	digits: number,
): number[] {
	if (discount <= 0 || lineTotals.length === 0) return [...lineTotals];
	const scale = 10 ** digits;
	const net = lineTotals.map((amount) => Math.round(amount * scale));
	const netSum = net.reduce((sum, amount) => sum + amount, 0);
	const extra = Math.round(discount * scale);
	if (netSum <= 0) {
		// Everything discounted away: give the discount back evenly.
		const share = Math.floor(extra / net.length);
		return net.map(
			(amount, index) => (amount + share + (index < extra - share * net.length ? 1 : 0)) / scale,
		);
	}
	const exact = net.map((amount) => (amount * extra) / netSum);
	const floors = exact.map((value) => Math.floor(value));
	let left = extra - floors.reduce((sum, value) => sum + value, 0);
	const order = exact
		.map((value, index) => ({ index, rest: value - Math.floor(value) }))
		.sort((a, b) => b.rest - a.rest);
	for (const { index } of order) {
		if (left <= 0) break;
		floors[index] = (floors[index] ?? 0) + 1;
		left -= 1;
	}
	return net.map((amount, index) => (amount + (floors[index] ?? 0)) / scale);
}
