import { type MightNotExist } from "@/checkout/lib/global-types";
import { getDefaultLocaleSlug, resolveLocaleFromSlug } from "@/config/locale";

export type Money = {
	currency: string;
	amount: number;
} | null;

/**
 * Format money using Intl.NumberFormat with proper currency symbol.
 * Returns empty string for null/undefined input.
 */
export const getFormattedMoney = <TMoney extends Money>(money: MightNotExist<TMoney>, negative = false) => {
	if (!money) {
		return "";
	}

	const { amount, currency } = money;

	// Storefront default locale (fr-FR for MURIDEEN) — never a hardcoded en-US, so every
	// checkout step formats the channel currency the same way as the order summary.
	return new Intl.NumberFormat(resolveLocaleFromSlug(getDefaultLocaleSlug()).bcp47, {
		style: "currency",
		currency,
		currencyDisplay: "symbol",
	}).format(negative ? -amount : amount);
};

/**
 * Format shipping price — returns `freeLabel` (translated by the caller) for zero amount.
 */
export const formatShippingPrice = <TMoney extends Money>(
	money: MightNotExist<TMoney>,
	freeLabel: string,
): string => {
	if (!money) {
		return "—";
	}
	if (money.amount === 0) {
		return freeLabel;
	}
	return getFormattedMoney(money);
};

/**
 * Format money with fallback for display (returns "—" for null/undefined).
 */
export const formatMoneyWithFallback = <TMoney extends Money>(money: MightNotExist<TMoney>): string => {
	if (!money) {
		return "—";
	}
	return getFormattedMoney(money);
};
