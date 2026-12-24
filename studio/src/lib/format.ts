/** French formatting for Studio (store currency, Dakar time). */
const TIME_ZONE = "Africa/Dakar";

export function formatMoney(amount: number, currency: string): string {
	try {
		return new Intl.NumberFormat("fr-FR", { style: "currency", currency }).format(amount);
	} catch {
		return `${new Intl.NumberFormat("fr-FR").format(amount)} ${currency}`;
	}
}

export function formatDateTime(iso: string): string {
	return new Intl.DateTimeFormat("fr-FR", {
		timeZone: TIME_ZONE,
		dateStyle: "medium",
		timeStyle: "short",
	}).format(new Date(iso));
}

export const plural = (count: number, one: string, many: string) => `${count} ${count > 1 ? many : one}`;

/** Short currency label for form fields: "F CFA" for XOF, "$US" for USD… */
export function currencyLabel(currency: string): string {
	try {
		return (
			new Intl.NumberFormat("fr-FR", { style: "currency", currency })
				.formatToParts(0)
				.find((part) => part.type === "currency")?.value ?? currency
		);
	} catch {
		return currency;
	}
}

export function formatDate(iso: string): string {
	return new Intl.DateTimeFormat("fr-FR", { timeZone: TIME_ZONE, dateStyle: "medium" }).format(new Date(iso));
}
