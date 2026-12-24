/** Price range of a creation in the channel currency (« 12 000 F CFA » or « 9 000 – 12 000 F CFA »). */
export function formatRange(price: { min: number; max: number; currency: string }): string {
	const format = (amount: number) =>
		new Intl.NumberFormat("fr-FR", {
			style: "currency",
			currency: price.currency,
			maximumFractionDigits: 0,
		}).format(amount);
	return price.min === price.max ? format(price.min) : `${format(price.min)} – ${format(price.max)}`;
}

/** Why a creation or collection does not show on the shop (French, merchant-facing). */
export const AVAILABILITY: Record<string, string> = {
	draft: "Non publiée",
	scheduled: "Publication programmée",
	hidden: "Masquée des listes",
	outside: "Absente de la boutique",
};
