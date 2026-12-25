import "server-only";

import type { ProductShell } from "@/lib/catalog/get-product-data";
import { GIFT_CARD_KIND } from "@/lib/gift-cards/rules";

/**
 * Fork-owned extras on `ProductView.extensions`.
 *
 * Add the selection in `src/graphql/extensions/ProductDetailsExtension.graphql`,
 * run `pnpm generate`, then map the new field here. Do not edit
 * `src/lib/storefront/mappers/product.ts` or the product route.
 */
export function mapProductExtensions(product: ProductShell): Record<string, unknown> {
	return { isGiftCard: product.productType?.kind === GIFT_CARD_KIND };
}
