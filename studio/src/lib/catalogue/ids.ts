/**
 * Short numbers in Studio URLs for global catalogue entities (/catalogue/categories/12),
 * decoded from and encoded to Saleor's global IDs ("Category:12"). Pure.
 */
export type CatalogueKind = "Category" | "Collection" | "User";

export function numberFromId(kind: CatalogueKind, id: string): number | null {
	try {
		const match = new RegExp(`^${kind}:(\\d{1,12})$`).exec(atob(id));
		return match ? Number(match[1]) : null;
	} catch {
		return null;
	}
}

export function idFromNumber(kind: CatalogueKind, number: number): string {
	return btoa(`${kind}:${number}`);
}

/** URL segment → number; anything else is "not found". */
export function parseCatalogueNumber(raw: unknown): number | null {
	return typeof raw === "string" && /^\d{1,12}$/.test(raw) && Number(raw) > 0 ? Number(raw) : null;
}

/** Saleor global IDs accepted from the browser (shape only; Saleor resolves them). */
export const SALEOR_ID = /^[A-Za-z0-9+/=]{4,120}$/;

/** Accent- and case-insensitive text for searching names typed in French. */
export function searchable(text: string): string {
	return text
		.normalize("NFD")
		.replace(/[\u0300-\u036f]/g, "")
		.toLocaleLowerCase("fr")
		.trim();
}
