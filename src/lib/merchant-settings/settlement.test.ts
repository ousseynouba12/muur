import { describe, expect, it } from "vitest";
import {
	SETTLEMENT_METADATA_KEYS as K,
	diffSettlementSettings,
	formatPhoneForDisplay,
	normalizePhoneNumber,
	normalizeSenegalMobile,
	parseMerchantSettlementMetadata,
	phoneForClipboard,
	toSettlementMetadataInput,
	validateMerchantSettlementInput,
} from "./settlement";

describe("phone normalization", () => {
	it("normalizes Senegalese formats to E.164 digits", () => {
		for (const raw of ["77 123 45 67", "+221 77 123 45 67", "00221771234567", "221-77-123-45-67"]) {
			expect(normalizeSenegalMobile(raw)).toBe("221771234567");
		}
	});
	it("rejects non-mobile or malformed numbers", () => {
		expect(normalizeSenegalMobile("33 123 45 67")).toBeNull(); // landline
		expect(normalizeSenegalMobile("+33 6 12 34 56 78")).toBeNull(); // not Senegal
		expect(normalizePhoneNumber("abc")).toBeNull();
		expect(normalizePhoneNumber("")).toBeNull();
	});
	it("keeps foreign numbers valid for WhatsApp", () => {
		expect(normalizePhoneNumber("+33 6 12 34 56 78")).toBe("33612345678");
	});
	it("formats for display and clipboard", () => {
		expect(formatPhoneForDisplay("221771234567")).toBe("+221 77 123 45 67");
		expect(phoneForClipboard("221771234567")).toBe("771234567");
		expect(phoneForClipboard("33612345678")).toBe("+33612345678");
	});
});

describe("parseMerchantSettlementMetadata", () => {
	it("reads configured methods", () => {
		const settings = parseMerchantSettlementMetadata({
			[K.whatsapp]: "+221 77 000 11 22",
			[K.waveEnabled]: "true",
			[K.wavePhone]: "771234567",
			[K.waveHolder]: "  MURIDEEN  ",
			[K.orangeMoneyEnabled]: "false",
			[K.orangeMoneyPhone]: "781234567",
		});
		expect(settings.whatsapp).toBe("221770001122");
		expect(settings.wave).toEqual({ enabled: true, phone: "221771234567", holderName: "MURIDEEN" });
		expect(settings.orangeMoney.enabled).toBe(false);
	});
	it("never enables a method without a valid number", () => {
		const settings = parseMerchantSettlementMetadata({ [K.waveEnabled]: "true", [K.wavePhone]: "12" });
		expect(settings.wave).toEqual({ enabled: false, phone: null, holderName: null });
	});
	it("treats missing metadata as unconfigured", () => {
		expect(parseMerchantSettlementMetadata(null).wave.enabled).toBe(false);
		expect(parseMerchantSettlementMetadata({}).whatsapp).toBeNull();
	});
	it("drops unsafe holder names", () => {
		expect(parseMerchantSettlementMetadata({ [K.waveHolder]: "<script>" }).wave.holderName).toBeNull();
	});
});

describe("validateMerchantSettlementInput", () => {
	it("accepts and normalizes a valid submission", () => {
		const result = validateMerchantSettlementInput({
			whatsapp: "77 000 11 22",
			wave: { enabled: true, phone: "77 123 45 67", holderName: "MURIDEEN" },
			orangeMoney: { enabled: false },
		});
		expect(result).toEqual({
			ok: true,
			value: {
				whatsapp: "221770001122",
				wave: { enabled: true, phone: "221771234567", holderName: "MURIDEEN" },
				orangeMoney: { enabled: false, phone: null, holderName: null },
			},
		});
	});
	it("requires number and holder for an enabled method", () => {
		const result = validateMerchantSettlementInput({
			wave: { enabled: true },
			orangeMoney: { enabled: true, phone: "33 123 45 67", holderName: "x".repeat(80) },
		});
		expect(result).toEqual({
			ok: false,
			errors: {
				"wave.phone": "required_when_enabled",
				"wave.holderName": "required_when_enabled",
				"orangeMoney.phone": "invalid_senegal_mobile",
				"orangeMoney.holderName": "invalid_holder_name",
			},
		});
	});
	it("rejects an invalid WhatsApp number", () => {
		const result = validateMerchantSettlementInput({
			whatsapp: "123",
			wave: { enabled: false },
			orangeMoney: { enabled: false },
		});
		expect(result.ok).toBe(false);
	});
});

describe("metadata round-trip and audit diff", () => {
	it("serializes, parses back and diffs", () => {
		const before = parseMerchantSettlementMetadata({});
		const result = validateMerchantSettlementInput({
			whatsapp: "771112233",
			wave: { enabled: true, phone: "771234567", holderName: "MURIDEEN" },
			orangeMoney: { enabled: false },
		});
		if (!result.ok) throw new Error("expected valid");
		const meta = Object.fromEntries(toSettlementMetadataInput(result.value).map((e) => [e.key, e.value]));
		expect(parseMerchantSettlementMetadata(meta)).toEqual(result.value);
		expect(diffSettlementSettings(before, result.value)).toEqual([
			"whatsapp",
			"wave.enabled",
			"wave.phone",
			"wave.holderName",
		]);
	});
});
