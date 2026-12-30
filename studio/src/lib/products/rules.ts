/**
 * Product rules (pure). One definition drives the list badges, the counters, the quick
 * views, the editor and the server checks, so they cannot disagree.
 *
 * - Publication follows Saleor's rule for the store channel (its `isPublished` filter): a
 *   product counts as « Publié » or « Brouillon » only once a variant has a price there.
 *   Without any price (possible only for products made outside Studio) it is « À
 *   compléter »: neither published nor a draft for Saleor, so for Studio either.
 * - Stock follows Saleor's own availability rule (the `OUT_OF_STOCK` product filter): a
 *   stock line is available for `quantity − allocated − reserved` in the store channel's
 *   warehouses; a product is « En rupture » when none of its stock lines has any.
 */
import type { BlockCause } from "@studio/lib/inventory/reach";
import { parseAmountInput } from "@studio/lib/orders/money";

/* ------------------------------------------------------------------ publication */

export type PublicationKey = "publie" | "brouillon" | "a-completer";

export const PUBLICATION_STATUSES: Record<
	PublicationKey,
	{ label: string; tone: "success" | "neutral" | "warning" }
> = {
	publie: { label: "Publié", tone: "success" },
	brouillon: { label: "Brouillon", tone: "neutral" },
	"a-completer": { label: "À compléter", tone: "warning" },
};

type ListingInput = { channel: { slug: string }; isPublished: boolean };

/** The store listing's own flag (what « Dépublier » and deletion look at). */
export function listingPublished(
	listings: readonly ListingInput[] | null | undefined,
	channel: string,
): boolean {
	return Boolean(listings?.some((listing) => listing.channel.slug === channel && listing.isPublished));
}

/** `priced`: at least one variant has a price in the store channel. */
export function publicationKey(
	listings: readonly ListingInput[] | null | undefined,
	channel: string,
	priced: boolean,
): PublicationKey {
	if (!priced) return "a-completer";
	return listingPublished(listings, channel) ? "publie" : "brouillon";
}

/* ------------------------------------------------------------------------ stock */

export type StockLineInput = {
	warehouse: { id: string };
	quantity: number;
	quantityAllocated: number;
	quantityReserved?: number | null;
};

export type StockFigures = {
	/** Units physically recorded in the store channel's warehouses. */
	physical: number;
	/** Units held for orders not shipped yet (Saleor allocations). */
	allocated: number;
	/** Units held by shoppers' checkouts (Saleor reservations, when enabled). */
	reserved: number;
	/**
	 * What can still be sold: per stock line, never below zero, and only in warehouses Saleor can
	 * sell from (a warehouse no delivery or pickup reaches counts as physical, never as available).
	 */
	available: number;
	/**
	 * Units that would be available but sit in warehouses Saleor cannot sell from (no delivery area
	 * or pickup reaches them): physically there, not for sale. Never counted as available.
	 */
	blocked: number;
	/** Why those units cannot be sold (null when `blocked` is 0). */
	blockedCause: BlockCause | null;
};

const ZERO: StockFigures = {
	physical: 0,
	allocated: 0,
	reserved: 0,
	available: 0,
	blocked: 0,
	blockedCause: null,
};

/**
 * Stock of one variant in the given warehouses (Saleor's per-line availability rule).
 * `sellableIds`: the warehouses Saleor sells from (default: all of `warehouseIds`).
 */
export function variantStock(
	stocks: readonly StockLineInput[] | null | undefined,
	warehouseIds: ReadonlySet<string>,
	sellableIds: ReadonlySet<string> = warehouseIds,
	/** Cause per unsellable warehouse (default: « non commercialisable »). */
	causes: ReadonlyMap<string, BlockCause> = new Map(),
): StockFigures {
	const figures = { ...ZERO };
	for (const stock of stocks ?? []) {
		if (!warehouseIds.has(stock.warehouse.id)) continue;
		const reserved = stock.quantityReserved ?? 0;
		const free = Math.max(0, stock.quantity - stock.quantityAllocated - reserved);
		figures.physical += stock.quantity;
		figures.allocated += stock.quantityAllocated;
		figures.reserved += reserved;
		if (sellableIds.has(stock.warehouse.id)) figures.available += free;
		else if (free > 0) {
			figures.blocked += free;
			figures.blockedCause ??= causes.get(stock.warehouse.id) ?? "non-commercialisable";
		}
	}
	return figures;
}

export function productStock(
	variants:
		| readonly { trackInventory?: boolean | null; stocks?: readonly StockLineInput[] | null }[]
		| null
		| undefined,
	warehouseIds: ReadonlySet<string>,
	sellableIds: ReadonlySet<string> = warehouseIds,
	causes: ReadonlyMap<string, BlockCause> = new Map(),
): StockFigures & { outOfStock: boolean; untracked: number } {
	const total = { ...ZERO };
	let untracked = 0;
	for (const variant of variants ?? []) {
		// Saleor does not limit an untracked variant: its stock lines are not a sales limit, so
		// they are neither added up nor allowed to make the product look out of stock.
		if (variant.trackInventory === false) {
			untracked++;
			continue;
		}
		const figures = variantStock(variant.stocks, warehouseIds, sellableIds, causes);
		total.physical += figures.physical;
		total.allocated += figures.allocated;
		total.reserved += figures.reserved;
		total.available += figures.available;
		total.blocked += figures.blocked;
		total.blockedCause ??= figures.blockedCause;
	}
	// Out of stock = nothing physically left to sell; units held back only by the delivery setup
	// are « Livraison à configurer » / « Stock non commercialisable », never « En rupture ».
	return { ...total, outOfStock: untracked === 0 && total.available <= 0 && total.blocked <= 0, untracked };
}

/* ------------------------------------------------------------------------ price */

type PricedVariant = {
	channelListings?:
		| readonly { channel: { slug: string }; price?: { amount: number; currency: string } | null }[]
		| null;
};

/** Lowest and highest selling price of the variants in the channel (null when none is priced). */
export function priceRange(
	variants: readonly PricedVariant[] | null | undefined,
	channel: string,
): { min: number; max: number; currency: string } | null {
	const prices = (variants ?? []).flatMap((variant) => {
		const price = variant.channelListings?.find((listing) => listing.channel.slug === channel)?.price;
		return price ? [price] : [];
	});
	if (prices.length === 0) return null;
	const amounts = prices.map((price) => price.amount);
	return { min: Math.min(...amounts), max: Math.max(...amounts), currency: prices[0]!.currency };
}

/* ---------------------------------------------------------------- combinations */

export type OptionValue = { attributeId: string; valueId: string };

/** Identity of a variant's option values, independent of their order. */
export function combinationKey(values: readonly OptionValue[]): string {
	return [...values]
		.sort((a, b) => a.attributeId.localeCompare(b.attributeId))
		.map((value) => `${value.attributeId}=${value.valueId}`)
		.join("&");
}

/**
 * Every combination of the selected option values. Options without any selected value are
 * left out (a product without colours, a single size…); with no option at all, the single
 * empty combination stands for a product without visible options.
 */
export function generateCombinations(
	options: readonly { attributeId: string; valueIds: readonly string[] }[],
): OptionValue[][] {
	let combinations: OptionValue[][] = [[]];
	for (const option of options) {
		const values = [...new Set(option.valueIds)];
		if (values.length === 0) continue;
		combinations = combinations.flatMap((combination) =>
			values.map((valueId) => [...combination, { attributeId: option.attributeId, valueId }]),
		);
	}
	return combinations;
}

/**
 * New variants the merchant's selection asks for: every combination not already a variant
 * of the product. Existing variants are never part of it (they are kept as they are), and
 * a product that already has variants gets no extra "without options" variant.
 */
export function newCombinations(
	options: readonly { attributeId: string; valueIds: readonly string[] }[],
	existing: readonly { values: readonly OptionValue[] }[],
): OptionValue[][] {
	const taken = new Set(existing.map((variant) => combinationKey(variant.values)));
	return generateCombinations(options).filter(
		(combination) =>
			!taken.has(combinationKey(combination)) && (combination.length > 0 || existing.length === 0),
	);
}

/* ----------------------------------------------------------------- photo links */

export type MediaAssociation = { kind: "all" } | { kind: "colour"; valueId: string } | { kind: "mixed" };

/**
 * What a photo is linked to, read back from Saleor's variant media: no variant → shown for
 * every colour; exactly the variants of one colour → that colour; anything else (set up
 * elsewhere) → « mixed », left untouched until the merchant picks a colour.
 */
export function mediaAssociation(
	mediaId: string,
	variants: readonly { values: readonly OptionValue[]; mediaIds: readonly string[] }[],
	colourOptionId: string | null,
): MediaAssociation {
	const linked = variants.filter((variant) => variant.mediaIds.includes(mediaId));
	if (linked.length === 0) return { kind: "all" };
	if (!colourOptionId) return { kind: "mixed" };
	const colourOf = (variant: { values: readonly OptionValue[] }) =>
		variant.values.find((value) => value.attributeId === colourOptionId)?.valueId ?? null;
	const colours = new Set(linked.map(colourOf));
	const [valueId] = [...colours];
	if (colours.size !== 1 || !valueId) return { kind: "mixed" };
	const sameColour = variants.filter((variant) => colourOf(variant) === valueId);
	return sameColour.every((variant) => variant.mediaIds.includes(mediaId))
		? { kind: "colour", valueId }
		: { kind: "mixed" };
}

/* -------------------------------------------------------------------------- SKU */

export const SKU_MAX = 60;
const SKU_PATTERN = /^[A-Z0-9][A-Z0-9._-]{0,59}$/;

/** "Robe Wax Élégance" → "ROBE-WAX-ELEGANCE" (letters and digits only, hyphenated). */
export function skuPart(text: string, max = 24): string {
	const full = text
		.normalize("NFD")
		.replace(/[\u0300-\u036f]/g, "")
		.toUpperCase()
		.replace(/[^A-Z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "");
	if (full.length <= max) return full;
	// Cut between words when possible ("…-DAKAR", not "…-DAKAR-CO").
	const cut = full.slice(0, max + 1);
	const boundary = cut.lastIndexOf("-");
	return (boundary > max / 2 ? cut.slice(0, boundary) : full.slice(0, max)).replace(/-+$/g, "");
}

/** Suggested reference for a variant: product name, then each option value. */
export function suggestSku(productName: string, valueNames: readonly string[]): string {
	const base = skuPart(productName) || "PRODUIT";
	const parts = valueNames.map((name) => skuPart(name, 10)).filter(Boolean);
	return [base, ...parts].join("-").slice(0, SKU_MAX - 4);
}

/** Normalizes what the merchant typed; null when it cannot be a reference. */
export function normalizeSku(raw: string): string | null {
	const sku = raw.trim().toUpperCase().replace(/\s+/g, "-");
	return SKU_PATTERN.test(sku) ? sku : null;
}

/** First free variant of `sku` ("…-2", "…-3"…) given the references already taken. */
export function uniqueSku(sku: string, taken: ReadonlySet<string>): string {
	if (!taken.has(sku)) return sku;
	for (let index = 2; index < 1000; index++) {
		const candidate = `${sku.slice(0, SKU_MAX - String(index).length - 1)}-${index}`;
		if (!taken.has(candidate)) return candidate;
	}
	return `${sku.slice(0, SKU_MAX - 9)}-${Date.now().toString(36).toUpperCase()}`;
}

/* ------------------------------------------------------------------- validation */

export const LIMITS = {
	name: 250,
	description: 5000,
	maxPrice: 100_000_000,
	maxStock: 100_000,
	maxVariants: 100,
	maxCollections: 50,
} as const;

/** Selling price typed by the merchant: a positive amount in the store currency. */
export function parsePrice(raw: string, currency: string): number | null {
	const value = parseAmountInput(raw, currency);
	return value !== null && value > 0 && value <= LIMITS.maxPrice ? value : null;
}

/** Initial stock typed by the merchant: a whole number of units, zero or more. */
export function parseQuantity(raw: string): number | null {
	const cleaned = raw.trim().replace(/[\s  ]/g, "");
	if (cleaned === "") return 0;
	if (!/^\d+$/.test(cleaned)) return null;
	const value = Number(cleaned);
	return value <= LIMITS.maxStock ? value : null;
}

/* ------------------------------------------------------------------ description */

const escapeHtml = (text: string) =>
	text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const decodeHtml = (html: string) =>
	html
		.replace(/<br\s*\/?>/gi, "\n")
		.replace(/<[^>]*>/g, "")
		.replace(/&nbsp;/g, " ")
		.replace(/&lt;/g, "<")
		.replace(/&gt;/g, ">")
		.replace(/&quot;/g, '"')
		.replace(/&#39;/g, "'")
		.replace(/&amp;/g, "&");

/**
 * Plain text → Saleor's rich-text format (Editor.js JSON): one paragraph per blank-line
 * separated block, line breaks kept. Null when the text is empty (no description).
 */
export function textToRichText(text: string, now = Date.now()): string | null {
	const paragraphs = text
		.replace(/\r\n?/g, "\n")
		.split(/\n\s*\n/)
		.map((paragraph) => paragraph.trim())
		.filter(Boolean);
	if (paragraphs.length === 0) return null;
	return JSON.stringify({
		time: now,
		blocks: paragraphs.map((paragraph, index) => ({
			id: `p${index + 1}`,
			type: "paragraph",
			data: { text: escapeHtml(paragraph).replace(/\n/g, "<br>") },
		})),
		version: "2.24.3",
	});
}

/**
 * Saleor's rich text → plain text for the editor. `simplified` tells the merchant that
 * saving a changed description will drop formatting the Studio editor does not offer
 * (headings, lists, bold…).
 */
export function richTextToText(raw: unknown): { text: string; simplified: boolean } {
	if (raw === null || raw === undefined || raw === "") return { text: "", simplified: false };
	let document: unknown = raw;
	if (typeof raw === "string") {
		try {
			document = JSON.parse(raw);
		} catch {
			return { text: raw, simplified: false };
		}
	}
	const blocks = (document as { blocks?: unknown })?.blocks;
	if (!Array.isArray(blocks)) return { text: "", simplified: false };
	let simplified = false;
	const parts: string[] = [];
	for (const block of blocks as { type?: string; data?: { text?: string; items?: unknown[] } }[]) {
		const text = typeof block.data?.text === "string" ? block.data.text : "";
		if (block.type === "paragraph") {
			if (/<(?!br\s*\/?>)[a-z]/i.test(text)) simplified = true;
			parts.push(decodeHtml(text).trim());
		} else if (block.type === "header") {
			simplified = true;
			parts.push(decodeHtml(text).trim());
		} else if (block.type === "list" && Array.isArray(block.data?.items)) {
			simplified = true;
			parts.push(
				block.data.items
					.map((item) =>
						typeof item === "string"
							? item
							: typeof (item as { content?: unknown })?.content === "string"
								? (item as { content: string }).content
								: "",
					)
					.map((item) => `- ${decodeHtml(item).trim()}`)
					.join("\n"),
			);
		} else if (text) {
			simplified = true;
			parts.push(decodeHtml(text).trim());
		} else {
			simplified = true;
		}
	}
	return { text: parts.filter(Boolean).join("\n\n"), simplified };
}

/* --------------------------------------------------------------------- deletion */

export type DeletionCheck = {
	published: boolean;
	/** Units allocated to unshipped orders, all warehouses. */
	allocated: number;
	/** Variants without a reference: their order history cannot be checked. */
	variantsWithoutSku: number;
	/** Orders whose lines carry one of the product's references. */
	orderCount: number;
};

/**
 * Deleting is offered only for products that never reached a customer: unpublished, no
 * stock held for an order, and no order mentioning them. Anything else is unpublished
 * instead, so the order history keeps pointing at a real product.
 */
export function deletionBlocker(check: DeletionCheck): string | null {
	if (check.published) return "Dépubliez d'abord le produit : un produit en ligne ne peut pas être supprimé.";
	if (check.allocated > 0)
		return "Des unités de ce produit sont réservées pour des commandes en cours : il ne peut pas être supprimé.";
	if (check.orderCount > 0)
		return "Ce produit figure dans des commandes : il ne peut pas être supprimé. Laissez-le en brouillon pour le retirer de la boutique.";
	if (check.variantsWithoutSku > 0)
		return "Une déclinaison sans référence empêche de vérifier l'historique des commandes : le produit ne peut pas être supprimé depuis le Studio.";
	return null;
}

export function variantDeletionBlocker(
	check: Omit<DeletionCheck, "published" | "variantsWithoutSku"> & {
		hasSku: boolean;
		lastVariant: boolean;
	},
): string | null {
	if (check.lastVariant) return "Un produit garde au moins une déclinaison : supprimez plutôt le produit.";
	if (check.allocated > 0)
		return "Des unités de cette déclinaison sont réservées pour des commandes en cours : elle ne peut pas être supprimée.";
	if (check.orderCount > 0)
		return "Cette déclinaison figure dans des commandes : elle ne peut pas être supprimée.";
	if (!check.hasSku)
		return "Sans référence, l'historique des commandes de cette déclinaison ne peut pas être vérifié : elle ne peut pas être supprimée depuis le Studio.";
	return null;
}

/* ------------------------------------------------------------------- identifiers */

/** "UHJvZHVjdDoxMjM=" (Product:123) ↔ 123: product URLs carry the number, never a raw id. */
export function productNumberFromId(id: string): number | null {
	try {
		const decoded = atob(id);
		const match = /^Product:(\d{1,12})$/.exec(decoded);
		return match ? Number(match[1]) : null;
	} catch {
		return null;
	}
}

export function productIdFromNumber(number: number): string {
	return btoa(`Product:${number}`);
}

export function parseProductNumber(raw: string): number | null {
	return /^\d{1,12}$/.test(raw) && Number(raw) > 0 ? Number(raw) : null;
}
