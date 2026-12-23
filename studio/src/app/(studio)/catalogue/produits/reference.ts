import "server-only";

import type { StaffSession } from "@studio/lib/auth/session";
import { readStoreChannel } from "@studio/lib/services/channel";
import { readCategories, readCollections, readProductTypes } from "@studio/lib/services/products";
import { MESSAGES, unavailable, type ServiceResult } from "@studio/lib/services/result";
import type { EditorReference } from "./editor-types";

/** Everything the editor offers, read from Saleor (types, categories, collections, channel). */
export async function readEditorReference(session: StaffSession): Promise<ServiceResult<EditorReference>> {
	const [types, categories, collections, channel] = await Promise.all([
		readProductTypes(session),
		readCategories(session),
		readCollections(session),
		readStoreChannel(session),
	]);
	if (
		types.status === "ok" &&
		categories.status === "ok" &&
		collections.status === "ok" &&
		channel.status === "ok"
	) {
		return {
			status: "ok",
			data: {
				types: types.data,
				categories: categories.data,
				collections: collections.data,
				currency: channel.data.currency,
				warehouseName: channel.data.warehouses.length === 1 ? channel.data.warehouses[0]!.name : null,
				warehouses: channel.data.warehouses,
				canDelete: session.can("catalogue.delete").allowed,
			},
		};
	}
	const failed = [types, categories, collections, channel].find((result) => result.status !== "ok");
	if (failed?.status === "forbidden") return { status: "forbidden" };
	return unavailable(failed?.status === "unavailable" ? failed.message : MESSAGES.saleor);
}
