/** Money helpers for Studio forms (pure). Amounts follow the order's own currency. */

/** Minor-unit digits of a currency (XOF: 0, USD: 2), from the platform's currency data. */
export function currencyDigits(currency: string): number {
	try {
		return (
			new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions().maximumFractionDigits ??
			2
		);
	} catch {
		return 2;
	}
}

export function roundMoney(amount: number, currency: string): number {
	const factor = 10 ** currencyDigits(currency);
	return Math.round(amount * factor) / factor;
}

/**
 * Parses what a merchant types ("15 000", "1 500,50", "1500.5") into a number, or null when
 * it is not a plain positive amount with at most the currency's number of decimals.
 */
export function parseAmountInput(raw: string, currency: string): number | null {
	const cleaned = raw
		.trim()
		.replace(/[\s  ]/g, "")
		.replace(",", ".");
	if (!/^\d+(\.\d+)?$/.test(cleaned)) return null;
	const decimals = cleaned.split(".")[1]?.length ?? 0;
	if (decimals > currencyDigits(currency)) return null;
	const value = Number(cleaned);
	return Number.isFinite(value) ? value : null;
}

/** Compares amounts at the currency's precision (no floating-point surprises). */
export function compareMoney(a: number, b: number, currency: string): -1 | 0 | 1 {
	const factor = 10 ** currencyDigits(currency);
	const delta = Math.round(a * factor) - Math.round(b * factor);
	return delta === 0 ? 0 : delta < 0 ? -1 : 1;
}
