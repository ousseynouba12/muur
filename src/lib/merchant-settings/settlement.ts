/**
 * MURIDEEN merchant settlement settings — the single typed contract shared by the
 * storefront (read) and the future MURIDEEN Studio (write).
 *
 * Storage: Saleor **channel public metadata** (flat keys below). Per channel, readable
 * by anonymous storefront queries, editable only with `MANAGE_CHANNELS`. Only values that
 * customers must see live here; the change log lives in channel **private** metadata.
 *
 * Pure module (no I/O) — safe on the server and in the browser.
 */

export const SETTLEMENT_METADATA_KEYS = {
	whatsapp: "murideen.contact.whatsapp",
	waveEnabled: "murideen.settlement.wave.enabled",
	wavePhone: "murideen.settlement.wave.phone",
	waveHolder: "murideen.settlement.wave.holder",
	orangeMoneyEnabled: "murideen.settlement.orange_money.enabled",
	orangeMoneyPhone: "murideen.settlement.orange_money.phone",
	orangeMoneyHolder: "murideen.settlement.orange_money.holder",
} as const;

/** Private metadata key holding the capped change log (staff/app read only). */
export const SETTLEMENT_AUDIT_METADATA_KEY = "murideen.settlement.audit";
export const SETTLEMENT_AUDIT_MAX_ENTRIES = 50;

export const SETTLEMENT_METADATA_KEY_LIST = Object.values(SETTLEMENT_METADATA_KEYS);

export type SettlementMethodId = "wave" | "orange_money";

export type MerchantPaymentMethodSettings = {
	enabled: boolean;
	/** E.164 digits without `+` (e.g. `221771234567`), or `null`. */
	phone: string | null;
	holderName: string | null;
};

export type MerchantSettlementSettings = {
	/** WhatsApp professional number, E.164 digits without `+`, or `null`. */
	whatsapp: string | null;
	wave: MerchantPaymentMethodSettings;
	orangeMoney: MerchantPaymentMethodSettings;
};

export const EMPTY_MERCHANT_SETTLEMENT_SETTINGS: MerchantSettlementSettings = {
	whatsapp: null,
	wave: { enabled: false, phone: null, holderName: null },
	orangeMoney: { enabled: false, phone: null, holderName: null },
};

// ---------------------------------------------------------------------------
// Phone numbers
// ---------------------------------------------------------------------------

const SENEGAL_COUNTRY_CODE = "221";
/** Senegalese mobile numbers: 7X XXX XX XX (Wave and Orange Money accounts are mobile). */
const SENEGAL_MOBILE = /^2217[0-9]\d{7}$/;
const E164 = /^[1-9]\d{7,14}$/;

/**
 * Normalize to E.164 digits (no `+`). Accepts `+221 77 123 45 67`, `00221…`, `221…` and the
 * national 9-digit Senegalese form `77 123 45 67`. Returns `null` for anything else.
 */
export function normalizePhoneNumber(raw: string | null | undefined): string | null {
	if (!raw) return null;
	let digits = raw.trim().replace(/[\s().-]/g, "");
	if (!digits) return null;
	if (digits.startsWith("+")) digits = digits.slice(1);
	else if (digits.startsWith("00")) digits = digits.slice(2);
	else if (/^7\d{8}$/.test(digits)) digits = `${SENEGAL_COUNTRY_CODE}${digits}`;
	return E164.test(digits) ? digits : null;
}

/** Normalized number that is also a valid Senegalese mobile (Wave / Orange Money). */
export function normalizeSenegalMobile(raw: string | null | undefined): string | null {
	const digits = normalizePhoneNumber(raw);
	return digits && SENEGAL_MOBILE.test(digits) ? digits : null;
}

/** `+221 77 123 45 67` for Senegal, `+<digits>` otherwise. */
export function formatPhoneForDisplay(e164Digits: string): string {
	if (SENEGAL_MOBILE.test(e164Digits)) {
		const n = e164Digits.slice(3);
		return `+221 ${n.slice(0, 2)} ${n.slice(2, 5)} ${n.slice(5, 7)} ${n.slice(7)}`;
	}
	return `+${e164Digits}`;
}

/**
 * Value copied to the clipboard: the national 9-digit number for Senegal (what Wave and
 * Orange Money transfer screens expect), the full international number otherwise.
 */
export function phoneForClipboard(e164Digits: string): string {
	return SENEGAL_MOBILE.test(e164Digits) ? e164Digits.slice(3) : `+${e164Digits}`;
}

// ---------------------------------------------------------------------------
// Read (storefront): tolerant — anything invalid is treated as "not configured"
// ---------------------------------------------------------------------------

const HOLDER_NAME_MAX = 60;

function cleanHolderName(raw: string | null | undefined): string | null {
	const name = raw?.replace(/\s+/g, " ").trim();
	if (!name || name.length > HOLDER_NAME_MAX || /[\u0000-\u001f<>]/.test(name)) return null;
	return name;
}

function readMethod(
	metadata: Readonly<Record<string, string | undefined>>,
	keys: { enabled: string; phone: string; holder: string },
): MerchantPaymentMethodSettings {
	const phone = normalizeSenegalMobile(metadata[keys.phone]);
	return {
		// Never present a method without a valid number, whatever the flag says.
		enabled: metadata[keys.enabled] === "true" && phone !== null,
		phone,
		holderName: cleanHolderName(metadata[keys.holder]),
	};
}

/** Parse channel public metadata (`metafields(keys: …)`) into typed settings. */
export function parseMerchantSettlementMetadata(
	metadata: Readonly<Record<string, string | undefined>> | null | undefined,
): MerchantSettlementSettings {
	if (!metadata) return EMPTY_MERCHANT_SETTLEMENT_SETTINGS;
	const k = SETTLEMENT_METADATA_KEYS;
	return {
		whatsapp: normalizePhoneNumber(metadata[k.whatsapp]),
		wave: readMethod(metadata, { enabled: k.waveEnabled, phone: k.wavePhone, holder: k.waveHolder }),
		orangeMoney: readMethod(metadata, {
			enabled: k.orangeMoneyEnabled,
			phone: k.orangeMoneyPhone,
			holder: k.orangeMoneyHolder,
		}),
	};
}

// ---------------------------------------------------------------------------
// Write (Studio, server-side): strict validation, field-level errors
// ---------------------------------------------------------------------------

export type MerchantPaymentMethodInput = {
	enabled: boolean;
	phone?: string | null;
	holderName?: string | null;
};

export type MerchantSettlementInput = {
	whatsapp?: string | null;
	wave: MerchantPaymentMethodInput;
	orangeMoney: MerchantPaymentMethodInput;
};

export type SettlementFieldError =
	| "invalid_phone"
	| "invalid_senegal_mobile"
	| "required_when_enabled"
	| "invalid_holder_name";

export type SettlementValidationResult =
	| { ok: true; value: MerchantSettlementSettings }
	| { ok: false; errors: Partial<Record<string, SettlementFieldError>> };

function validateMethod(
	prefix: "wave" | "orangeMoney",
	input: MerchantPaymentMethodInput,
	errors: Partial<Record<string, SettlementFieldError>>,
): MerchantPaymentMethodSettings {
	const rawPhone = input.phone?.trim() || "";
	const phone = rawPhone ? normalizeSenegalMobile(rawPhone) : null;
	if (rawPhone && !phone) errors[`${prefix}.phone`] = "invalid_senegal_mobile";

	const rawHolder = input.holderName?.trim() || "";
	const holderName = rawHolder ? cleanHolderName(rawHolder) : null;
	if (rawHolder && !holderName) errors[`${prefix}.holderName`] = "invalid_holder_name";

	if (input.enabled === true) {
		if (!rawPhone) errors[`${prefix}.phone`] = "required_when_enabled";
		if (!rawHolder) errors[`${prefix}.holderName`] = "required_when_enabled";
	}
	return { enabled: input.enabled === true, phone, holderName };
}

/** Validate and normalize a Studio form submission. Run on the server, always. */
export function validateMerchantSettlementInput(input: MerchantSettlementInput): SettlementValidationResult {
	const errors: Partial<Record<string, SettlementFieldError>> = {};
	const rawWhatsapp = input.whatsapp?.trim() || "";
	const whatsapp = rawWhatsapp ? normalizePhoneNumber(rawWhatsapp) : null;
	if (rawWhatsapp && !whatsapp) errors.whatsapp = "invalid_phone";

	const wave = validateMethod("wave", input.wave, errors);
	const orangeMoney = validateMethod("orangeMoney", input.orangeMoney, errors);

	return Object.keys(errors).length > 0
		? { ok: false, errors }
		: { ok: true, value: { whatsapp, wave, orangeMoney } };
}

/** Saleor `updateMetadata` input. Empty string = cleared (read back as `null`). */
export function toSettlementMetadataInput(
	settings: MerchantSettlementSettings,
): { key: string; value: string }[] {
	const k = SETTLEMENT_METADATA_KEYS;
	return [
		{ key: k.whatsapp, value: settings.whatsapp ?? "" },
		{ key: k.waveEnabled, value: String(settings.wave.enabled) },
		{ key: k.wavePhone, value: settings.wave.phone ?? "" },
		{ key: k.waveHolder, value: settings.wave.holderName ?? "" },
		{ key: k.orangeMoneyEnabled, value: String(settings.orangeMoney.enabled) },
		{ key: k.orangeMoneyPhone, value: settings.orangeMoney.phone ?? "" },
		{ key: k.orangeMoneyHolder, value: settings.orangeMoney.holderName ?? "" },
	];
}

export type SettlementAuditEntry = {
	at: string;
	/** Studio user identifier (e-mail or id) — who made the change. */
	actor: string;
	/** Field paths that changed, e.g. `wave.phone`. Values are not duplicated here. */
	changed: string[];
};

/** Which fields differ between two settings snapshots. */
export function diffSettlementSettings(
	before: MerchantSettlementSettings,
	after: MerchantSettlementSettings,
): string[] {
	const changed: string[] = [];
	if (before.whatsapp !== after.whatsapp) changed.push("whatsapp");
	for (const method of ["wave", "orangeMoney"] as const) {
		for (const field of ["enabled", "phone", "holderName"] as const) {
			if (before[method][field] !== after[method][field]) changed.push(`${method}.${field}`);
		}
	}
	return changed;
}
