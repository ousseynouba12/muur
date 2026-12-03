/**
 * Customer-facing variant labels for the Saleor e-mails (pure; no I/O).
 *
 * Saleor's e-mail payload has no variant attributes, and an order line's `variant_name`
 * falls back to the SKU or an internal id when the variant has no name. So, right before
 * `checkoutComplete`, the storefront writes a readable label (e.g. "M · Bordeaux") into each
 * checkout line's public metadata; Saleor copies it onto the order line, and the templates
 * show only this label — never `variant_name`.
 */
export const LINE_VARIANT_LABEL_KEY = "murideen_variant_label";

type Translated = { name?: string | null; translation?: { name?: string | null } | null };

export type LabelVariant = Translated & {
	sku?: string | null;
	attributes?: ReadonlyArray<{ values: ReadonlyArray<Translated | null> } | null> | null;
};

const MAX_LABEL_LENGTH = 120;

/** Saleor global id ("ProductVariant:384" in base64), "ID:384", or the variant's own SKU. */
export function isTechnicalIdentifier(value: string, sku?: string | null): boolean {
	const text = value.trim();
	if (!text) return true;
	if (sku && text === sku.trim()) return true;
	if (/^ID:\d+$/i.test(text)) return true;
	if (/^[A-Za-z0-9+/]{8,}={0,2}$/.test(text) && !/\s/.test(text)) {
		try {
			const decoded = Buffer.from(text, "base64").toString("utf8");
			if (/^[A-Za-z]+:[\w-]+$/.test(decoded)) return true;
		} catch {
			return false;
		}
	}
	return false;
}

const pick = (item: Translated | null | undefined) => (item?.translation?.name || item?.name || "").trim();

export function variantLabelForEmail(variant: LabelVariant | null | undefined): string {
	if (!variant) return "";
	const values = (variant.attributes ?? [])
		.flatMap((attribute) => attribute?.values ?? [])
		.map(pick)
		.filter((value) => value && !isTechnicalIdentifier(value, variant.sku));
	const unique = [...new Set(values)];
	if (unique.length > 0) return unique.join(" · ").slice(0, MAX_LABEL_LENGTH);

	const name = pick(variant);
	return name && !isTechnicalIdentifier(name, variant.sku) ? name.slice(0, MAX_LABEL_LENGTH) : "";
}
