import type { StorefrontContent } from "@/lib/content/types";
import {
	EMPTY_MERCHANT_SETTLEMENT_SETTINGS,
	formatPhoneForDisplay,
	phoneForClipboard,
	type MerchantPaymentMethodSettings,
	type MerchantSettlementSettings,
	type SettlementMethodId,
} from "@/lib/merchant-settings/settlement";

export type ManualSettlementMethodId = SettlementMethodId;

export type ManualSettlementMethodView = {
	id: ManualSettlementMethodId;
	/** Brand names are proper nouns — not translated. */
	label: string;
	holderName: string | null;
	/** `+221 77 123 45 67` */
	phoneDisplay: string;
	/** What the copy button puts on the clipboard (national number for Senegal). */
	phoneCopy: string;
};

/**
 * Serializable, customer-facing settlement view handed to the checkout and order pages.
 * Copy comes from the content config; numbers, holders, enabled flags and WhatsApp come
 * from the merchant settings (Saleor channel metadata). Contains no secrets by design.
 */
export type ManualSettlementView = {
	enabled: boolean;
	/** Only enabled methods with a valid number — never a disabled or unconfigured one. */
	methods: readonly ManualSettlementMethodView[];
	/** Brand-verified steps; empty → generic i18n steps. */
	instructions: readonly string[];
	infoMessage: string | null;
	/** Normalized digits for wa.me, or `null` when not configured / invalid. */
	whatsappNumber: string | null;
};

const METHOD_LABELS: Record<ManualSettlementMethodId, string> = {
	wave: "Wave",
	orange_money: "Orange Money",
};

function toMethod(
	id: ManualSettlementMethodId,
	method: MerchantPaymentMethodSettings,
): ManualSettlementMethodView | null {
	if (!method.enabled || !method.phone) return null;
	return {
		id,
		label: METHOD_LABELS[id],
		holderName: method.holderName,
		phoneDisplay: formatPhoneForDisplay(method.phone),
		phoneCopy: phoneForClipboard(method.phone),
	};
}

export function toManualSettlementView(
	content: Pick<StorefrontContent, "payment">,
	merchant: MerchantSettlementSettings = EMPTY_MERCHANT_SETTLEMENT_SETTINGS,
): ManualSettlementView {
	const manual = content.payment.manualSettlement;
	const methods = [toMethod("wave", merchant.wave), toMethod("orange_money", merchant.orangeMoney)].filter(
		(method): method is ManualSettlementMethodView => method !== null,
	);

	return {
		enabled: manual.enabled,
		methods,
		instructions: manual.instructions.map((step) => step.trim()).filter(Boolean),
		infoMessage: manual.infoMessage?.trim() || null,
		whatsappNumber: merchant.whatsapp,
	};
}

/** Manual settlement disabled — keeps the stock Saleor payment-gateway checkout. */
export const MANUAL_SETTLEMENT_DISABLED: ManualSettlementView = {
	enabled: false,
	methods: [],
	instructions: [],
	infoMessage: null,
	whatsappNumber: null,
};

/** Order public-metadata key written before `checkoutComplete` (copied onto the order). */
export const SETTLEMENT_METADATA_KEY = "murideen_settlement";
export const SETTLEMENT_METADATA_MANUAL = "manual_mobile_money";
