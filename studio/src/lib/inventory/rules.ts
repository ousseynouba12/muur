/**
 * Inventory rules (pure). Saleor is the only source of stock: these functions read Saleor's
 * stock lines (quantity, allocations, checkout reservations per warehouse) and never keep a
 * count of their own. The same rules drive Stocks, Produits, product pages and the dashboard.
 *
 * Scope of every figure: the store channel's warehouses only (a warehouse of another channel
 * is never added), tracked variants only (an untracked variant has no stock limit).
 */
import { searchable, SALEOR_ID } from "@studio/lib/catalogue/ids";
import type { BlockCause } from "@studio/lib/inventory/reach";
import { variantStock, type StockFigures, type StockLineInput } from "@studio/lib/products/rules";
import type { StatusTone } from "@studio/ui/status-badge";

export const DEFAULT_LOW_STOCK_THRESHOLD = 5;
export const MAX_LOW_STOCK_THRESHOLD = 1000;
/** Channel public metadata key holding the shop-wide low-stock threshold. */
export const LOW_STOCK_THRESHOLD_KEY = "murideen.stock.low_threshold";
/** Variant private metadata key holding the last manual adjustments (bounded). */
export const STOCK_HISTORY_KEY = "murideen.stock.history";
/**
 * Variant private metadata key marking an adjustment sent to Saleor whose outcome is not
 * confirmed yet. Written before the stock write and cleared by it (same transaction as the
 * stock and history), so a marker left behind means "outcome unknown": the variant is blocked
 * until the merchant checks it. Empty string = no pending adjustment.
 */
export const STOCK_PENDING_KEY = "murideen.stock.pending";
/**
 * Saleor sets no request time limit (uvicorn, no statement timeout): a lost request could in
 * theory still commit later, so absence of its operation id never proves it failed. The
 * merchant may confirm a check only after this delay, which makes a late commit unlikely; a
 * late commit would anyway change the stock and trip the stale check of the next adjustment.
 */
export const VERIFY_AFTER_MS = 60_000;
/** Adjustments kept per variant (oldest dropped): about 15 KB of private metadata at most. */
export const HISTORY_PER_VARIANT = 50;
/** Largest quantity accepted in one adjustment or count. */
export const MAX_QUANTITY = 100_000;

/* ------------------------------------------------------------------ threshold */

/** The stored threshold, or the default when missing or invalid (never a guess). */
export function parseThreshold(raw: string | null | undefined): number {
	if (raw === null || raw === undefined || !/^\d{1,4}$/.test(raw.trim())) return DEFAULT_LOW_STOCK_THRESHOLD;
	const value = Number(raw.trim());
	return value <= MAX_LOW_STOCK_THRESHOLD ? value : DEFAULT_LOW_STOCK_THRESHOLD;
}

export function checkThreshold(raw: unknown): { ok: true; value: number } | { ok: false; message: string } {
	const text = typeof raw === "number" ? String(raw) : typeof raw === "string" ? raw.trim() : "";
	if (!/^\d{1,4}$/.test(text) || Number(text) > MAX_LOW_STOCK_THRESHOLD)
		return { ok: false, message: `Indiquez un nombre entier entre 0 et ${MAX_LOW_STOCK_THRESHOLD}.` };
	return { ok: true, value: Number(text) };
}

/* --------------------------------------------------------------------- status */

export type StockStatus = "en-stock" | "faible" | "rupture" | "non-suivi" | BlockCause;

export const STOCK_STATUSES: Record<StockStatus, { label: string; tone: StatusTone }> = {
	"en-stock": { label: "En stock", tone: "success" },
	faible: { label: "Stock faible", tone: "warning" },
	rupture: { label: "En rupture", tone: "danger" },
	"non-suivi": { label: "Stock non suivi", tone: "neutral" },
	livraison: { label: "Livraison à configurer", tone: "warning" },
	"non-commercialisable": { label: "Stock non commercialisable", tone: "warning" },
};

/** Statuses that need the merchant's attention because nothing can be sold. */
export const UNSELLABLE_STATUSES: readonly StockStatus[] = ["livraison", "non-commercialisable"];
export const isUnsellableStatus = (status: StockStatus) => UNSELLABLE_STATUSES.includes(status);

/**
 * En stock: more than the threshold available · Stock faible: 1 to the threshold ·
 * Livraison à configurer / Stock non commercialisable: nothing for sale, but units are physically
 * there in a warehouse no delivery area or pickup reaches (`blocked`, lib/inventory/reach.ts) ·
 * En rupture: nothing for sale and nothing physically left · Stock non suivi: Saleor does not
 * limit this variant. Sellable units always win: some for sale → En stock / Stock faible.
 */
export function stockStatus(
	available: number,
	threshold: number,
	tracked = true,
	blocked: { units: number; cause: BlockCause | null } = { units: 0, cause: null },
): StockStatus {
	if (!tracked) return "non-suivi";
	if (available <= 0) return blocked.units > 0 ? (blocked.cause ?? "non-commercialisable") : "rupture";
	return available <= threshold ? "faible" : "en-stock";
}

/** The status of stock figures (see `stockStatus`). */
export function figuresStatus(figures: StockFigures, threshold: number, tracked = true): StockStatus {
	return stockStatus(figures.available, threshold, tracked, {
		units: figures.blocked,
		cause: figures.blockedCause,
	});
}

/* ------------------------------------------------------------------- variants */

export type InventoryVariantInput = {
	id: string;
	name: string;
	sku?: string | null;
	trackInventory: boolean;
	preorder?: unknown;
	attributes?: ReadonlyArray<{
		attribute: { name: string };
		values: ReadonlyArray<{ name?: string | null }>;
	}>;
	product: {
		id: string;
		name: string;
		thumbnail?: { url: string } | null;
		category?: { id: string } | null;
	};
	stocks?: readonly (StockLineInput & { id?: string; warehouse: { id: string; name?: string } })[] | null;
	history?: string | null;
	pending?: string | null;
};

export type InventoryRow = {
	variantId: string;
	productId: string;
	productName: string;
	variantName: string;
	/** "Taille : M · Couleur : Noir" (variant-selection attributes). */
	options: { name: string; value: string }[];
	sku: string | null;
	thumbnail: string | null;
	categoryId: string | null;
	tracked: boolean;
	preorder: boolean;
	figures: StockFigures;
	status: StockStatus;
	/** An adjustment whose outcome Saleor did not confirm: « À vérifier » until checked. */
	pending: PendingAdjustment | null;
	/** One line per store-channel warehouse holding this variant (others are never shown). */
	lines: {
		warehouseId: string;
		warehouseName: string;
		quantity: number;
		allocated: number;
		reserved: number;
	}[];
};

export function inventoryRow(
	variant: InventoryVariantInput,
	warehouseIds: ReadonlySet<string>,
	threshold: number,
	/** Warehouses Saleor sells from (default: all): the others count as physical, not available. */
	sellableIds: ReadonlySet<string> = warehouseIds,
	causes: ReadonlyMap<string, BlockCause> = new Map(),
): InventoryRow {
	const figures = variantStock(variant.stocks, warehouseIds, sellableIds, causes);
	const tracked = variant.trackInventory && !variant.preorder;
	return {
		variantId: variant.id,
		productId: variant.product.id,
		productName: variant.product.name,
		variantName: variant.name,
		options: (variant.attributes ?? []).flatMap((entry) => {
			const value = entry.values
				.map((v) => v.name ?? "")
				.filter(Boolean)
				.join(", ");
			return value ? [{ name: entry.attribute.name, value }] : [];
		}),
		sku: variant.sku ?? null,
		thumbnail: variant.product.thumbnail?.url ?? null,
		categoryId: variant.product.category?.id ?? null,
		tracked,
		preorder: Boolean(variant.preorder),
		figures,
		status: figuresStatus(figures, threshold, tracked),
		pending: parsePending(variant.pending),
		lines: (variant.stocks ?? [])
			.filter((stock) => warehouseIds.has(stock.warehouse.id))
			.map((stock) => ({
				warehouseId: stock.warehouse.id,
				warehouseName: stock.warehouse.name ?? "",
				quantity: stock.quantity,
				allocated: stock.quantityAllocated,
				reserved: stock.quantityReserved ?? 0,
			})),
	};
}

/** The four summary cards: tracked variants of the store channel only. */
export function inventorySummary(rows: readonly InventoryRow[]) {
	// `blocked`: variants with units in stock that cannot be sold (delivery setup), never in `out`.
	const summary = {
		physical: 0,
		held: 0,
		available: 0,
		alerts: 0,
		low: 0,
		out: 0,
		blocked: 0,
		blockedUnits: 0,
		tracked: 0,
		untracked: 0,
	};
	for (const row of rows) {
		if (!row.tracked) {
			summary.untracked++;
			continue;
		}
		summary.tracked++;
		summary.physical += row.figures.physical;
		summary.held += row.figures.allocated + row.figures.reserved;
		summary.available += row.figures.available;
		summary.blockedUnits += row.figures.blocked;
		if (row.status === "faible") summary.low++;
		if (row.status === "rupture") summary.out++;
		if (isUnsellableStatus(row.status)) summary.blocked++;
	}
	summary.alerts = summary.low + summary.out;
	return summary;
}

/* --------------------------------------------------------------- list filters */

export const INVENTORY_VIEWS = {
	faible: { label: "Stock faible", statuses: ["faible"] },
	rupture: { label: "En rupture", statuses: ["rupture"] },
	"non-vendable": { label: "Non vendable", statuses: ["livraison", "non-commercialisable"] },
} as const satisfies Record<string, { label: string; statuses: readonly StockStatus[] }>;
export type InventoryView = keyof typeof INVENTORY_VIEWS;
export const INVENTORY_PAGE_SIZES = [25, 50, 100] as const;
export const DEFAULT_INVENTORY_PAGE_SIZE = 25;

export type InventoryListParams = {
	q?: string;
	vue?: InventoryView;
	categorie?: string;
	page?: number;
	par?: (typeof INVENTORY_PAGE_SIZES)[number];
};

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

export function parseInventoryListParams(
	raw: Record<string, string | string[] | undefined>,
): InventoryListParams {
	const vue = first(raw.vue);
	const categorie = first(raw.categorie);
	const page = Number(first(raw.page));
	const par = Number(first(raw.par));
	return {
		q: first(raw.q)?.trim().slice(0, 100) || undefined,
		vue: vue && vue in INVENTORY_VIEWS ? (vue as InventoryView) : undefined,
		categorie: categorie && SALEOR_ID.test(categorie) ? categorie : undefined,
		page: Number.isInteger(page) && page > 1 && page < 100_000 ? page : undefined,
		par: (INVENTORY_PAGE_SIZES as readonly number[]).includes(par)
			? (par as InventoryListParams["par"])
			: undefined,
	};
}

export function inventoryListHref(
	params: InventoryListParams,
	changes: Partial<Record<keyof InventoryListParams, string | number | undefined>> = {},
): string {
	const merged: Record<string, string | number | undefined> = { ...params, ...changes };
	if ("vue" in changes || "q" in changes || "par" in changes || "categorie" in changes)
		merged.page = changes.page;
	const query = new URLSearchParams();
	for (const key of ["q", "categorie", "vue", "par", "page"] as const) {
		const value = merged[key];
		if (value !== undefined && value !== "") query.set(key, String(value));
	}
	const search = query.toString();
	return search ? `/catalogue/stocks?${search}` : "/catalogue/stocks";
}

/**
 * Search (product name, reference, option values; accents and case ignored), category with
 * its subcategories, quick view — all applied before pagination.
 */
export function filterInventory<T extends InventoryRow>(
	rows: readonly T[],
	params: InventoryListParams,
	categoryIds: ReadonlySet<string> | null,
): T[] {
	const words = params.q ? searchable(params.q).split(/\s+/).filter(Boolean) : [];
	return rows.filter((row) => {
		if (params.vue && !(INVENTORY_VIEWS[params.vue].statuses as readonly StockStatus[]).includes(row.status))
			return false;
		if (categoryIds && (!row.categoryId || !categoryIds.has(row.categoryId))) return false;
		if (words.length === 0) return true;
		const haystack = searchable(
			[row.productName, row.variantName, row.sku ?? "", ...row.options.map((option) => option.value)].join(
				" ",
			),
		);
		return words.every((word) => haystack.includes(word));
	});
}

/* ---------------------------------------------------------------- adjustments */

export type AdjustmentType = "reappro" | "sortie" | "correction";

export const ADJUSTMENT_TYPES: Record<
	AdjustmentType | "initial",
	{ label: string; reasons: Record<string, string> }
> = {
	reappro: {
		label: "Réapprovisionnement",
		reasons: { livraison: "Nouvelle livraison", retour: "Retour en stock", autre: "Autre" },
	},
	sortie: {
		label: "Sortie de stock",
		reasons: {
			endommage: "Article endommagé",
			perdu: "Article perdu",
			"vente-externe": "Vente hors boutique",
			autre: "Autre",
		},
	},
	correction: {
		label: "Correction d'inventaire",
		reasons: { inventaire: "Inventaire physique", erreur: "Erreur de saisie", autre: "Autre" },
	},
	initial: { label: "Stock initial", reasons: { creation: "Création de la déclinaison" } },
};

export type CurrentStock = { quantity: number; allocated: number; reserved: number };

export type AdjustmentPlan = {
	type: AdjustmentType;
	reason: string;
	note: string;
	before: number;
	after: number;
	difference: number;
	availableAfter: number;
};

const NOTE_MAX = 200;

/**
 * Validates an adjustment against the stock Saleor has now. Quantities are whole numbers;
 * the physical stock can never go below what orders and checkouts already hold.
 */
export function planAdjustment(
	input: { type: unknown; quantity: unknown; reason: unknown; note: unknown },
	current: CurrentStock,
): { ok: true; plan: AdjustmentPlan } | { ok: false; message: string; field?: string; conflict?: boolean } {
	const type = input.type;
	if (type !== "reappro" && type !== "sortie" && type !== "correction")
		return { ok: false, message: "Choisissez le type d'ajustement.", field: "type" };
	const text =
		typeof input.quantity === "number"
			? String(input.quantity)
			: typeof input.quantity === "string"
				? input.quantity.trim()
				: "";
	if (!/^\d+$/.test(text))
		return { ok: false, message: "Indiquez une quantité en nombre entier positif.", field: "quantity" };
	const quantity = Number(text);
	if (quantity > MAX_QUANTITY)
		return {
			ok: false,
			message: `${MAX_QUANTITY.toLocaleString("fr-FR")} unités au maximum.`,
			field: "quantity",
		};
	if (type !== "correction" && quantity === 0)
		return { ok: false, message: "La quantité doit être supérieure à zéro.", field: "quantity" };
	const reasons = ADJUSTMENT_TYPES[type].reasons;
	const reason = typeof input.reason === "string" ? input.reason : "";
	if (!(reason in reasons)) return { ok: false, message: "Choisissez un motif.", field: "reason" };
	const note = typeof input.note === "string" ? input.note.replace(/\s+/g, " ").trim() : "";
	if (reason === "autre" && !note)
		return { ok: false, message: "Précisez le motif en quelques mots.", field: "note" };
	if (note.length > NOTE_MAX)
		return { ok: false, message: `${NOTE_MAX} caractères au maximum.`, field: "note" };

	const before = current.quantity;
	const after = type === "reappro" ? before + quantity : type === "sortie" ? before - quantity : quantity;
	if (after === before)
		return { ok: false, message: "Ce stock est déjà à cette quantité : rien à ajuster.", field: "quantity" };
	if (after > MAX_QUANTITY)
		return {
			ok: false,
			message: `Le stock ne peut pas dépasser ${MAX_QUANTITY.toLocaleString("fr-FR")} unités.`,
			field: "quantity",
		};
	const held = current.allocated + current.reserved;
	if (after < held)
		return {
			ok: false,
			conflict: true,
			field: "quantity",
			message:
				after < 0
					? `Il n'y a que ${before} unité${before > 1 ? "s" : ""} en stock.`
					: `${held} unité${held > 1 ? "s sont réservées" : " est réservée"} pour des commandes : le stock physique ne peut pas descendre à ${after}. Vérifiez les commandes en cours (préparer, expédier ou annuler) avant de corriger.`,
		};
	return {
		ok: true,
		plan: { type, reason, note, before, after, difference: after - before, availableAfter: after - held },
	};
}

/* -------------------------------------------------------------------- history */

/** One manual adjustment, stored with the variant in the same Saleor write as the stock. */
export type HistoryEntry = {
	v: 1;
	/** Operation id (idempotency: an id already present was applied). */
	id: string;
	at: string;
	type: AdjustmentType | "initial";
	reason: string;
	note?: string;
	warehouse: { id: string; name: string };
	product: string;
	variant: string;
	before: number;
	after: number;
	staff: { id: string; name: string };
};

export function parseHistory(raw: string | null | undefined): HistoryEntry[] {
	if (!raw) return [];
	try {
		const value = JSON.parse(raw) as unknown;
		if (!Array.isArray(value)) return [];
		return value.filter(
			(entry): entry is HistoryEntry =>
				Boolean(entry) &&
				typeof entry === "object" &&
				(entry as HistoryEntry).v === 1 &&
				typeof (entry as HistoryEntry).id === "string" &&
				typeof (entry as HistoryEntry).before === "number" &&
				typeof (entry as HistoryEntry).after === "number",
		);
	} catch {
		return [];
	}
}

/** Newest first, bounded: the oldest entries beyond the limit are dropped. */
export function appendHistory(raw: string | null | undefined, entry: HistoryEntry): string {
	return JSON.stringify(
		[entry, ...parseHistory(raw).filter((existing) => existing.id !== entry.id)].slice(
			0,
			HISTORY_PER_VARIANT,
		),
	);
}

export const hasOperation = (raw: string | null | undefined, id: string) =>
	parseHistory(raw).some((entry) => entry.id === id);

export const OPERATION_ID = /^[A-Za-z0-9-]{16,64}$/;

export type HistoryParams = {
	q?: string;
	type?: AdjustmentType | "initial";
	du?: string;
	au?: string;
	page?: number;
};

export function parseHistoryParams(raw: Record<string, string | string[] | undefined>): HistoryParams {
	const type = first(raw.type);
	// JJ/MM/AAAA (what the date fields show) or AAAA-MM-JJ; anything else is ignored.
	const date = (value: string | undefined) => {
		const text = value?.trim() ?? "";
		const french = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(text);
		const iso = french ? `${french[3]}-${french[2]}-${french[1]}` : text;
		return /^\d{4}-\d{2}-\d{2}$/.test(iso) && !Number.isNaN(Date.parse(`${iso}T00:00:00Z`)) ? iso : undefined;
	};
	const page = Number(first(raw.page));
	return {
		q: first(raw.q)?.trim().slice(0, 100) || undefined,
		type: type && type in ADJUSTMENT_TYPES ? (type as HistoryParams["type"]) : undefined,
		du: date(first(raw.du)),
		au: date(first(raw.au)),
		page: Number.isInteger(page) && page > 1 && page < 100_000 ? page : undefined,
	};
}

export function filterHistory(entries: readonly HistoryEntry[], params: HistoryParams): HistoryEntry[] {
	const words = params.q ? searchable(params.q).split(/\s+/).filter(Boolean) : [];
	return entries
		.filter((entry) => {
			if (params.type && entry.type !== params.type) return false;
			const day = entry.at.slice(0, 10);
			if (params.du && day < params.du) return false;
			if (params.au && day > params.au) return false;
			if (words.length === 0) return true;
			const haystack = searchable(
				`${entry.product} ${entry.variant} ${entry.staff.name} ${entry.note ?? ""}`,
			);
			return words.every((word) => haystack.includes(word));
		})
		.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
}

/* ------------------------------------------------------ unconfirmed outcomes */

export type PendingAdjustment = {
	v: 1;
	id: string;
	at: string;
	type: AdjustmentType;
	warehouseId: string;
	before: number;
	after: number;
	staff: string;
};

export function parsePending(raw: string | null | undefined): PendingAdjustment | null {
	if (!raw) return null;
	try {
		const value = JSON.parse(raw) as PendingAdjustment;
		return value && value.v === 1 && typeof value.id === "string" && typeof value.at === "string"
			? value
			: null;
	} catch {
		// Unreadable marker: still a marker (never silently ignored).
		return {
			v: 1,
			id: "inconnu",
			at: new Date(0).toISOString(),
			type: "correction",
			warehouseId: "",
			before: 0,
			after: 0,
			staff: "?",
		};
	}
}

/** "+3 (réapprovisionnement, par Awa, le 24/12 à 14:02)" — for the merchant's check. */
export function describePending(pending: PendingAdjustment): string {
	const difference = pending.after - pending.before;
	const sign = difference > 0 ? "+" : difference < 0 ? "−" : "";
	return `${sign}${Math.abs(difference)} (${ADJUSTMENT_TYPES[pending.type].label.toLowerCase()}, stock ${pending.before} → ${pending.after}, par ${pending.staff})`;
}
