/** Promotion summaries for lists and detail pages (pure, French wording). */
import { formatDate } from "@studio/lib/format";
import { TARGET_LABELS } from "./rules";
import type { PromotionView } from "./service";

export function conditionOf(item: PromotionView, money: (amount: number) => string): string {
	if (item.kind === "panier") return item.minSpent ? `Panier dès ${money(item.minSpent)}` : "—";
	if (item.kind === "code") {
		const parts = [
			item.codes.length === 1 ? item.codes[0]!.code : `${item.codes.length} codes`,
			item.scope === "articles" && item.target ? TARGET_LABELS[item.target.kind].toLowerCase() : null,
			item.minSpent ? `dès ${money(item.minSpent)}` : null,
		];
		return parts.filter(Boolean).join(" · ");
	}
	return item.target ? TARGET_LABELS[item.target.kind] : "—";
}

export function periodOf(item: PromotionView): string {
	const start = item.startDate ? formatDate(item.startDate) : "dès maintenant";
	return item.endDate ? `${start} → ${formatDate(item.endDate)}` : `${start} → sans fin`;
}
