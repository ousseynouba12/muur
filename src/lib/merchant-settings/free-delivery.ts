/**
 * « Livraison offerte partout au Sénégal » — the single eligibility calculation shared by the
 * shipping-filter webhook, the storefront server (checkout and cart), the progress indicator and
 * MURIDEEN Studio (order checks and quote confirmation).
 *
 * Rule (merchant decision, Phase 8C): the cart qualifies when the **original merchandise
 * subtotal** of the items that need delivery reaches the threshold — the listed prices × quantities,
 * before catalogue promotions, codes, automatic offers and gift cards. A commercial discount never
 * takes free delivery away. Digital gift cards need no delivery and never count.
 *
 * Inputs are always Saleor's own figures: checkout lines (`undiscountedTotalPrice`,
 * `requiresShipping`) for the webhook, the storefront and the progress indicator; order lines
 * (`undiscountedTotalPrice`, `isShippingRequired`) for Studio. Customer-writable metadata is never
 * an input.
 *
 * The policy itself lives in the channel's `murideen.delivery` map (`freeDelivery`), written by
 * Studio in one metadata write; every change is appended to `murideen.delivery.free_history` in the
 * same write, so an order is always judged by the policy in force when it was placed.
 *
 * Pure module (no I/O) — safe on the server and in the browser.
 */

export const FREE_DELIVERY_HISTORY_KEY = "murideen.delivery.free_history";
export const FREE_DELIVERY_HISTORY_MAX = 500;

/** The national policy as stored in `murideen.delivery`. */
export type FreeDeliveryPolicy = {
	enabled: boolean;
	/** Whole amount in the channel currency; null while never set. */
	threshold: number | null;
	/** When this state took effect (ISO). */
	since: string | null;
};

/** One line as the rule needs it. `total` is the original (undiscounted) line total. */
export type EligibilityLine = { requiresShipping: boolean; total: number };

/**
 * The cart as known to the caller. `lines: null` means the caller could not read the lines (for
 * example a webhook subscription without them): eligibility is then unknown and free delivery is
 * never granted.
 */
export type EligibilityCart = { lines: readonly EligibilityLine[] | null };

export type FreeDeliveryStatus =
	/** No national policy (never configured, disabled, or unreadable). */
	| { kind: "off" }
	/** Nothing in the cart needs delivery (empty cart, gift cards only). */
	| { kind: "no-delivery"; threshold: number }
	/** Unknown lines: never free. */
	| { kind: "unknown"; threshold: number }
	| { kind: "below"; threshold: number; subtotal: number; remaining: number }
	| { kind: "reached"; threshold: number; subtotal: number };

const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === "object" && value !== null && !Array.isArray(value);

const isWhole = (value: unknown): value is number =>
	typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 1_000_000_000;

/** Read the `freeDelivery` entry of the delivery map. `undefined`: never configured. */
export function parseFreeDeliveryPolicy(value: unknown): FreeDeliveryPolicy | undefined {
	if (value === undefined) return undefined;
	if (!isRecord(value)) return { enabled: false, threshold: null, since: null };
	const threshold = isWhole(value.threshold) ? value.threshold : null;
	return {
		// An enabled policy without a valid threshold is not a policy: off (never advertised).
		enabled: value.enabled === true && threshold !== null,
		threshold,
		since: typeof value.since === "string" ? value.since : null,
	};
}

/** The threshold when the policy is on, else null. */
export const activeThreshold = (policy: FreeDeliveryPolicy | null | undefined): number | null =>
	policy?.enabled && policy.threshold !== null ? policy.threshold : null;

/** Amounts are compared in hundredths, so float sums never decide a boundary. */
const cents = (amount: number) => Math.round(amount * 100);

/** Original subtotal of the items that need delivery (gift cards and other digital items excluded). */
export function eligibleSubtotal(lines: readonly EligibilityLine[]): number {
	return (
		lines
			.filter((line) => line.requiresShipping)
			.reduce((sum, line) => sum + cents(Number.isFinite(line.total) ? line.total : 0), 0) / 100
	);
}

/** The one eligibility calculation. */
export function freeDeliveryStatus(
	policy: FreeDeliveryPolicy | null | undefined,
	cart: EligibilityCart,
): FreeDeliveryStatus {
	const threshold = activeThreshold(policy);
	if (threshold === null) return { kind: "off" };
	if (cart.lines === null) return { kind: "unknown", threshold };
	if (!cart.lines.some((line) => line.requiresShipping)) return { kind: "no-delivery", threshold };
	const subtotal = eligibleSubtotal(cart.lines);
	if (cents(subtotal) >= cents(threshold)) return { kind: "reached", threshold, subtotal };
	return { kind: "below", threshold, subtotal, remaining: (cents(threshold) - cents(subtotal)) / 100 };
}

export const qualifies = (status: FreeDeliveryStatus) => status.kind === "reached";

/** Progress for the indicator (0–1). */
export function freeDeliveryProgress(status: FreeDeliveryStatus): number {
	if (status.kind === "reached") return 1;
	if (status.kind !== "below") return 0;
	return Math.max(0, Math.min(1, status.subtotal / status.threshold));
}

/* -------------------------------------------------------------------- adapters */

type MoneyLike = { amount?: number | null } | null | undefined;

/** Saleor checkout lines (`requiresShipping`, `undiscountedTotalPrice`). */
export function checkoutEligibilityLines(
	lines:
		| ReadonlyArray<{ requiresShipping?: boolean | null; undiscountedTotalPrice?: MoneyLike }>
		| null
		| undefined,
): EligibilityLine[] | null {
	if (!lines) return null;
	const out: EligibilityLine[] = [];
	for (const line of lines) {
		const total = line.undiscountedTotalPrice?.amount;
		if (typeof line.requiresShipping !== "boolean" || typeof total !== "number") return null;
		out.push({ requiresShipping: line.requiresShipping, total });
	}
	return out;
}

/** Saleor order lines (`isShippingRequired`, `undiscountedTotalPrice` taxed money). */
export function orderEligibilityLines(
	lines:
		| ReadonlyArray<{
				isShippingRequired?: boolean | null;
				quantity?: number | null;
				undiscountedTotalPrice?: { net?: MoneyLike; gross?: MoneyLike } | null;
				undiscountedUnitPrice?: { net?: MoneyLike; gross?: MoneyLike } | null;
		  }>
		| null
		| undefined,
): EligibilityLine[] | null {
	if (!lines) return null;
	const out: EligibilityLine[] = [];
	for (const line of lines) {
		// Net: the listed price before tax, as on the checkout (prices are entered before tax).
		const total =
			line.undiscountedTotalPrice?.net?.amount ??
			(typeof line.undiscountedUnitPrice?.net?.amount === "number" && typeof line.quantity === "number"
				? line.undiscountedUnitPrice.net.amount * line.quantity
				: undefined);
		if (typeof line.isShippingRequired !== "boolean" || typeof total !== "number") return null;
		out.push({ requiresShipping: line.isShippingRequired, total });
	}
	return out;
}

/* --------------------------------------------------------------------- history */

export type FreeDeliveryHistoryEntry = { at: string; enabled: boolean; threshold: number | null };

export function parseFreeDeliveryHistory(raw: string | null | undefined): FreeDeliveryHistoryEntry[] | null {
	if (raw === null || raw === undefined || raw === "") return [];
	let value: unknown;
	try {
		value = JSON.parse(raw);
	} catch {
		return null;
	}
	if (!Array.isArray(value)) return null;
	const entries: FreeDeliveryHistoryEntry[] = [];
	for (const entry of value) {
		if (!isRecord(entry) || typeof entry.at !== "string" || Number.isNaN(Date.parse(entry.at))) return null;
		entries.push({
			at: entry.at,
			enabled: entry.enabled === true && isWhole(entry.threshold),
			threshold: isWhole(entry.threshold) ? entry.threshold : null,
		});
	}
	return entries.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}

export function appendFreeDeliveryHistory(
	history: readonly FreeDeliveryHistoryEntry[],
	entry: FreeDeliveryHistoryEntry,
): FreeDeliveryHistoryEntry[] {
	return [...history, entry].slice(-FREE_DELIVERY_HISTORY_MAX);
}

/**
 * The policy in force at a moment (the order's creation). `undefined`: no national policy had ever
 * been configured then (older orders keep the per-area rules of their time).
 */
export function policyAt(
	history: readonly FreeDeliveryHistoryEntry[],
	at: string,
): FreeDeliveryPolicy | undefined {
	const time = Date.parse(at);
	let found: FreeDeliveryHistoryEntry | undefined;
	for (const entry of history) if (Date.parse(entry.at) <= time) found = entry;
	return found ? { enabled: found.enabled, threshold: found.threshold, since: found.at } : undefined;
}

/* ---------------------------------------------------------------------- wording */

/** « 25 000 F CFA » (narrow no-break spaces as Intl writes them). */
export function formatFcfa(amount: number): string {
	return `${new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 0 }).format(amount)} F CFA`;
}
