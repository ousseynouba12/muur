/** Wording of a Saleor delivery time (minimum / maximum days); empty when not set. */
export function deliveryDelayText(
	t: (
		key: "sameDay" | "sameOrNextDay" | "nextDay" | "days" | "range",
		values?: Record<string, number>,
	) => string,
	minimum: number | null | undefined,
	maximum: number | null | undefined,
): string {
	if ((minimum ?? null) === null && (maximum ?? null) === null) return "";
	const low = minimum ?? maximum ?? 0;
	const high = maximum ?? minimum ?? 0;
	if (high === 0) return t("sameDay");
	if (low === 0 && high === 1) return t("sameOrNextDay");
	if (low === 1 && high === 1) return t("nextDay");
	if (low === high) return t("days", { days: low });
	return t("range", { min: low, max: high });
}

/** Value of the « Ma localité n'est pas dans la liste » choice (never sent to Saleor). */
export const OTHER_DESTINATION = "__other__";
