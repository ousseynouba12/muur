import type { ManualSettlementView } from "./view";

/**
 * Order public-metadata snapshot read by the Saleor e-mail templates
 * (config/saleor/email-templates). Written on the checkout right before
 * `checkoutComplete`; Saleor copies checkout metadata onto the order, so the order
 * e-mails show exactly what applied when the order was placed.
 *
 * Why a snapshot: Saleor's e-mail payload carries the order (with its metadata) but not
 * the channel metadata where the merchant settings live, and its `price` helper formats
 * money with the server-wide `LANGUAGE_CODE` ("en", hard-coded in Saleor 3.23).
 *
 * Every key is always written — an empty string clears a stale value and is falsy in
 * Handlebars, so the template hides the block. Only public, customer-facing data.
 */
export const SETTLEMENT_EMAIL_METADATA_KEYS = {
	totalLabel: "murideen_total_label",
	subtotalLabel: "murideen_subtotal_label",
	shippingLabel: "murideen_shipping_label",
	discountLabel: "murideen_discount_label",
	wavePhone: "murideen_wave_phone",
	/** `+221770000001` — for `tel:` links styled in the brand colour. */
	wavePhoneTel: "murideen_wave_phone_tel",
	waveHolder: "murideen_wave_holder",
	orangeMoneyPhone: "murideen_orange_money_phone",
	orangeMoneyPhoneTel: "murideen_orange_money_phone_tel",
	orangeMoneyHolder: "murideen_orange_money_holder",
	whatsapp: "murideen_whatsapp",
} as const;

/** E-mails are written in French, so amounts use French number formatting. */
export const SETTLEMENT_EMAIL_LOCALE = "fr-FR";

type Money = { amount: number; currency: string } | null | undefined;

export type SettlementEmailTotals = {
	total: Money;
	subtotal: Money;
	shipping: Money;
	discount: Money;
};

function formatMoney(money: Money, locale: string): string {
	if (!money || !Number.isFinite(money.amount) || !money.currency) return "";
	try {
		return new Intl.NumberFormat(locale, { style: "currency", currency: money.currency }).format(
			money.amount,
		);
	} catch {
		return "";
	}
}

/** An amount as the e-mails print it (« 12 000 F CFA »); empty when unknown. */
export function formatEmailMoney(money: Money): string {
	return formatMoney(money, SETTLEMENT_EMAIL_LOCALE);
}

/** "+221 77 000 00 01" → "+221770000001" (empty when absent). */
function toTel(display: string | undefined): string {
	const digits = (display ?? "").replace(/\D/g, "");
	return digits ? `+${digits}` : "";
}

export function buildSettlementEmailSnapshot(
	view: Pick<ManualSettlementView, "methods" | "whatsappNumber">,
	totals: SettlementEmailTotals,
	locale: string = SETTLEMENT_EMAIL_LOCALE,
): { key: string; value: string }[] {
	const keys = SETTLEMENT_EMAIL_METADATA_KEYS;
	const wave = view.methods.find((method) => method.id === "wave");
	const orangeMoney = view.methods.find((method) => method.id === "orange_money");
	const discount = totals.discount && totals.discount.amount > 0 ? totals.discount : null;

	const entries: Record<string, string> = {
		[keys.totalLabel]: formatMoney(totals.total, locale),
		[keys.subtotalLabel]: formatMoney(totals.subtotal, locale),
		[keys.shippingLabel]: formatMoney(totals.shipping, locale),
		[keys.discountLabel]: discount ? formatMoney(discount, locale) : "",
		[keys.wavePhone]: wave?.phoneDisplay ?? "",
		[keys.wavePhoneTel]: toTel(wave?.phoneDisplay),
		[keys.waveHolder]: wave?.holderName ?? "",
		[keys.orangeMoneyPhone]: orangeMoney?.phoneDisplay ?? "",
		[keys.orangeMoneyPhoneTel]: toTel(orangeMoney?.phoneDisplay),
		[keys.orangeMoneyHolder]: orangeMoney?.holderName ?? "",
		[keys.whatsapp]: view.whatsappNumber ?? "",
	};
	return Object.entries(entries).map(([key, value]) => ({ key, value }));
}
