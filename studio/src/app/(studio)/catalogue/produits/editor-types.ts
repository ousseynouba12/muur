/** Serializable data the server pages hand to the product editor (no tokens, no secrets). */
import type { CategoryOption, ProductDetail, ProductTypeDef } from "@studio/lib/services/products";

export type EditorReference = {
	types: ProductTypeDef[];
	categories: CategoryOption[];
	collections: { id: string; name: string }[];
	currency: string;
	/** The store channel's only warehouse; null when there are several (the editor asks). */
	warehouseName: string | null;
	warehouses: { id: string; name: string }[];
	/** The staff member may delete variants (order history check needs order access). */
	canDelete: boolean;
};

export type EditorProduct = Omit<ProductDetail, "descriptionRaw">;

export type RowDraft = { price: string; stock: string; sku: string; excluded: boolean };
