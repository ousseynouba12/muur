import "server-only";

import { getStorefrontContent } from "@/lib/content/server";
import { getMerchantSettlementSettings } from "@/lib/custom/merchant-settlement";
import { toManualSettlementView, type ManualSettlementView } from "./view";

/** Settlement view for a channel: cached content copy + cached merchant settings. */
export async function getManualSettlement(channel: string, localeSlug?: string): Promise<ManualSettlementView> {
	const [content, merchant] = await Promise.all([
		getStorefrontContent(channel, localeSlug),
		getMerchantSettlementSettings(channel),
	]);
	return toManualSettlementView(content, merchant);
}
