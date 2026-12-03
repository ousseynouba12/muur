import { describe, expect, it } from "vitest";
import { defaultStorefrontContent } from "@/lib/content/defaults";
import { parseMerchantSettlementMetadata, SETTLEMENT_METADATA_KEYS as K } from "@/lib/merchant-settings/settlement";
import { toManualSettlementView } from "./view";

describe("toManualSettlementView", () => {
	it("shows no method and no WhatsApp until the merchant configures them", () => {
		const view = toManualSettlementView(defaultStorefrontContent);
		expect(view.enabled).toBe(true);
		expect(view.methods).toEqual([]);
		expect(view.whatsappNumber).toBeNull();
	});

	it("lists only enabled methods with a valid number", () => {
		const merchant = parseMerchantSettlementMetadata({
			[K.whatsapp]: "+221 77 000 00 00",
			[K.waveEnabled]: "true",
			[K.wavePhone]: "77 123 45 67",
			[K.waveHolder]: "MURIDEEN",
			[K.orangeMoneyEnabled]: "false",
			[K.orangeMoneyPhone]: "78 123 45 67",
		});
		const view = toManualSettlementView(defaultStorefrontContent, merchant);
		expect(view.methods).toEqual([
			{
				id: "wave",
				label: "Wave",
				holderName: "MURIDEEN",
				phoneDisplay: "+221 77 123 45 67",
				phoneCopy: "771234567",
			},
		]);
		expect(view.whatsappNumber).toBe("221770000000");
	});
});
