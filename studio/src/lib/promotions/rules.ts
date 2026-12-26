/**
 * « Promotions » (pure rules). Three kinds, all native Saleor objects on the Studio channel:
 *
 * - « Promotion sur des articles »: a Saleor catalogue promotion (one rule). Gift cards are always
 *   excluded by the rule itself: it is limited to the categories that hold no gift card. Saleor's
 *   promotion engine ignores `giftCard` and `productType` conditions in a rule (verified on
 *   3.23.51: both return every variant); only `ids` conditions are honoured.
 * - « Code promo »: a Saleor voucher the customer types (whole order, chosen articles, or
 *   « Livraison offerte »).
 * - « Offre sur le panier »: a Saleor whole-order voucher with a minimum amount, applied
 *   automatically by the storefront (src/lib/custom/auto-offer-sync.ts), never on gift cards.
 *
 * Status: a draft is not attached to the channel (catalogue: no channel on its rule; vouchers: no
 * channel listing); otherwise its dates decide (programmée / en cours / terminée).
 */

export type PromotionKind = "articles" | "code" | "panier";
export type PromotionStatus = "brouillon" | "programmee" | "en-cours" | "terminee";
export type StatusTone = "neutral" | "info" | "success" | "warning" | "danger";

export const KIND_LABELS: Record<PromotionKind, string> = {
	articles: "Promotion sur des articles",
	code: "Code promo",
	panier: "Offre sur le panier",
};

export const STATUS_LABELS: Record<PromotionStatus, { label: string; tone: StatusTone }> = {
	brouillon: { label: "Brouillon", tone: "neutral" },
	programmee: { label: "Programmée", tone: "info" },
	"en-cours": { label: "En cours", tone: "success" },
	terminee: { label: "Terminée", tone: "neutral" },
};

/** Explanations shown on the forms and the list (« comment les réductions se cumulent »). */
export const STACKING_RULES = [
	"Une promotion sur des articles baisse le prix affiché des articles concernés. Si plusieurs promotions visent le même article, seule la plus avantageuse s'applique.",
	"Un code promo s'ajoute aux promotions sur des articles. Un seul code par commande.",
	"Une offre sur le panier s'applique automatiquement quand le panier atteint son montant minimum. Si plusieurs offres sont possibles, la plus avantageuse s'applique.",
	"Un code promo et une offre sur le panier ne se cumulent pas : si la cliente saisit un code, il remplace l'offre, et le nouveau total lui est montré avant la validation.",
	"Les cartes cadeaux ne sont jamais remisées. Une carte cadeau utilisée pour payer est déduite en dernier, après toutes les réductions.",
] as const;

export const KIND_KEY = "murideen_kind";
export const CHANNEL_KEY = "murideen_channel";
export const OFFER_KEY = "murideen_offer_key";
/** Voucher private metadata: a draft's value and minimum (no channel listing yet). */
export const DRAFT_KEY = "murideen.draft";

/**
 * Promotion metadata: set when Studio ends a catalogue promotion now. Saleor 3.23 does not
 * recalculate prices when a promotion's end date is moved to now (its toggle task skips it), so
 * Studio detaches the rule from the channel (immediate recalculation) and records the end here.
 */
export const ENDED_KEY = "murideen_ended_at";

export function statusOf(
	input: { live: boolean; startDate?: string | null; endDate?: string | null; ended?: boolean },
	now: Date,
): PromotionStatus {
	if (input.ended) return "terminee";
	if (!input.live) return "brouillon";
	const time = now.getTime();
	if (input.endDate && Date.parse(input.endDate) <= time) return "terminee";
	if (input.startDate && Date.parse(input.startDate) > time) return "programmee";
	return "en-cours";
}

export type ValueType = "PERCENTAGE" | "FIXED";
export type CodeScope = "commande" | "articles" | "livraison";

export function formatDiscount(
	valueType: ValueType,
	value: number,
	formatMoney: (amount: number) => string,
	scope?: CodeScope,
): string {
	if (scope === "livraison") return "Livraison offerte";
	const amount =
		valueType === "PERCENTAGE"
			? `−${new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 2 }).format(value)} %`
			: `−${formatMoney(value)}`;
	return scope === "commande" ? `${amount} sur la commande` : amount;
}

// ---------------------------------------------------------------------------
// Targets of a catalogue promotion (and of a code on chosen articles)
// ---------------------------------------------------------------------------

export type TargetKind = "tout" | "categories" | "collections" | "produits";
export type Target = { kind: TargetKind; ids: string[] };

export const TARGET_LABELS: Record<TargetKind, string> = {
	tout: "Toute la boutique (hors cartes cadeaux)",
	categories: "Des catégories",
	collections: "Des collections",
	produits: "Des articles",
};

/** Promotion metadata: the target as the merchant chose it (the predicate also carries the guard). */
export const TARGET_KEY = "murideen_target";

/**
 * Saleor catalogue predicate: the target, limited to `safeCategoryIds` (every category holding no
 * gift card). « Toute la boutique » is those categories; categories are kept only if safe;
 * collections and articles are intersected with them (a collection may contain a gift card).
 */
export function cataloguePredicate(
	target: Target,
	safeCategoryIds: readonly string[],
): Record<string, unknown> {
	const safe = { categoryPredicate: { ids: [...safeCategoryIds] } };
	if (target.kind === "tout") return safe;
	if (target.kind === "categories")
		return { categoryPredicate: { ids: target.ids.filter((id) => safeCategoryIds.includes(id)) } };
	const selection =
		target.kind === "collections"
			? { collectionPredicate: { ids: target.ids } }
			: { productPredicate: { ids: target.ids } };
	return { AND: [selection, safe] };
}

export function parseTarget(raw: string | null | undefined): Target | null {
	if (!raw) return null;
	try {
		const value = JSON.parse(raw) as Partial<Target>;
		const kinds: TargetKind[] = ["tout", "categories", "collections", "produits"];
		return value && kinds.includes(value.kind as TargetKind) && Array.isArray(value.ids)
			? { kind: value.kind as TargetKind, ids: value.ids.map(String) }
			: null;
	} catch {
		return null;
	}
}

/** The categories a stored predicate is limited to (top level or inside an AND), or null if none. */
function limitingCategories(predicate: unknown): string[] | null {
	if (!predicate || typeof predicate !== "object") return null;
	const value = predicate as Record<string, unknown>;
	const direct = value.categoryPredicate as { ids?: unknown } | undefined;
	if (direct && Array.isArray(direct.ids) && Object.keys(value).length === 1) return direct.ids.map(String);
	const and = Array.isArray(value.AND) ? (value.AND as unknown[]) : [];
	for (const part of and) {
		const found = limitingCategories(part);
		if (found) return found;
	}
	return null;
}

/**
 * Studio's invariant: the rule is limited to categories none of which holds a gift card (Saleor's
 * engine honours category ids). Anything else may discount a gift card.
 */
export function excludesGiftCards(predicate: unknown, giftCardCategoryIds: readonly string[]): boolean {
	const categories = limitingCategories(predicate);
	return categories !== null && categories.every((id) => !giftCardCategoryIds.includes(id));
}

/** Safe categories created after the rule was saved: not covered until it is saved again. */
export function uncoveredCategories(
	predicate: unknown,
	target: Target | null,
	safeCategoryIds: readonly string[],
): string[] {
	if (!target || target.kind === "categories") return [];
	const covered = limitingCategories(predicate) ?? [];
	return safeCategoryIds.filter((id) => !covered.includes(id));
}

// ---------------------------------------------------------------------------
// Form input → validated values
// ---------------------------------------------------------------------------

export type Errors = Record<string, string>;
type Result<T> = { ok: true; value: T } | { ok: false; errors: Errors };

export type DatesInput = { startsAt: string; endsAt: string };
export type Dates = { startDate: string; endDate: string | null };

const NAME_MIN = 2;
const NAME_MAX = 80;

function validName(raw: string, errors: Errors): string {
	const name = raw.trim().replace(/\s+/g, " ");
	if (name.length < NAME_MIN || name.length > NAME_MAX || /[<>]/.test(name))
		errors.name = `Indiquez un nom de ${NAME_MIN} à ${NAME_MAX} caractères.`;
	return name;
}

/** `startsAt` / `endsAt`: ISO strings from the form (already converted from the shop's time zone). */
function validDates(input: DatesInput, errors: Errors, now: Date): Dates {
	const start = input.startsAt ? Date.parse(input.startsAt) : now.getTime();
	if (Number.isNaN(start)) errors.startsAt = "Date de début invalide.";
	let end: number | null = null;
	if (input.endsAt) {
		end = Date.parse(input.endsAt);
		if (Number.isNaN(end)) errors.endsAt = "Date de fin invalide.";
		else if (!Number.isNaN(start) && end <= start) errors.endsAt = "La fin doit être après le début.";
	}
	return {
		startDate: new Date(Number.isNaN(start) ? now.getTime() : start).toISOString(),
		endDate: end === null || Number.isNaN(end) ? null : new Date(end).toISOString(),
	};
}

function validValue(
	valueType: string,
	raw: string,
	digits: number,
	errors: Errors,
): { valueType: ValueType; value: number } {
	const type: ValueType = valueType === "FIXED" ? "FIXED" : "PERCENTAGE";
	const value = Number(String(raw).replace(/\s/g, "").replace(",", "."));
	if (!Number.isFinite(value) || value <= 0) errors.value = "Indiquez une réduction supérieure à 0.";
	else if (type === "PERCENTAGE" && value > 100) errors.value = "Un pourcentage ne peut pas dépasser 100 %.";
	else if (type === "FIXED" && Math.round(value * 10 ** digits) !== value * 10 ** digits)
		errors.value = digits === 0 ? "Indiquez un montant entier." : "Montant invalide.";
	return { valueType: type, value: Number.isFinite(value) ? value : 0 };
}

function validTarget(kind: string, ids: string[], errors: Errors): Target {
	const allowed: TargetKind[] = ["tout", "categories", "collections", "produits"];
	const targetKind = (allowed as string[]).includes(kind) ? (kind as TargetKind) : "tout";
	const unique = [...new Set(ids.filter((id) => /^[A-Za-z0-9+/=]{4,200}$/.test(id)))];
	if (targetKind !== "tout" && unique.length === 0) errors.target = "Choisissez au moins un élément.";
	if (unique.length > 100) errors.target = "100 éléments au plus.";
	return { kind: targetKind, ids: targetKind === "tout" ? [] : unique };
}

export type ArticlesInput = DatesInput & {
	name: string;
	valueType: string;
	value: string;
	targetKind: string;
	targetIds: string[];
};
export type ArticlesValues = Dates & { name: string; valueType: ValueType; value: number; target: Target };

export function validateArticles(input: ArticlesInput, digits: number, now: Date): Result<ArticlesValues> {
	const errors: Errors = {};
	const name = validName(input.name, errors);
	const { valueType, value } = validValue(input.valueType, input.value, digits, errors);
	const target = validTarget(input.targetKind, input.targetIds, errors);
	const dates = validDates(input, errors, now);
	return Object.keys(errors).length
		? { ok: false, errors }
		: { ok: true, value: { name, valueType, value, target, ...dates } };
}

export const AUTO_PREFIX = "OFFRE-";
const CODE_RE = /^[A-Z0-9][A-Z0-9_-]{2,29}$/;

export function normalizeCode(raw: string): string {
	return raw.trim().toUpperCase().replace(/\s+/g, "");
}

export type CodeInput = DatesInput & {
	name: string;
	scope: string;
	valueType: string;
	value: string;
	codes: string;
	minSpent: string;
	minItems: string;
	usageLimit: string;
	oncePerCustomer: boolean;
	singleUse: boolean;
	targetKind: string;
	targetIds: string[];
};
export type CodeValues = Dates & {
	name: string;
	scope: CodeScope;
	valueType: ValueType;
	value: number;
	codes: string[];
	minSpent: number | null;
	minItems: number | null;
	usageLimit: number | null;
	oncePerCustomer: boolean;
	singleUse: boolean;
	target: Target | null;
};

function optionalCount(raw: string, field: string, errors: Errors, min: number): number | null {
	const text = String(raw ?? "").trim();
	if (!text) return null;
	const value = Number(text.replace(/\s/g, ""));
	if (!Number.isInteger(value) || value < min) {
		errors[field] = `Indiquez un nombre entier d'au moins ${min}, ou laissez vide.`;
		return null;
	}
	return value;
}

function optionalAmount(raw: string, field: string, digits: number, errors: Errors): number | null {
	const text = String(raw ?? "").trim();
	if (!text) return null;
	const value = Number(text.replace(/\s/g, "").replace(",", "."));
	if (!Number.isFinite(value) || value < 0 || Math.round(value * 10 ** digits) !== value * 10 ** digits) {
		errors[field] = "Montant invalide.";
		return null;
	}
	return value;
}

export function validateCode(input: CodeInput, digits: number, now: Date): Result<CodeValues> {
	const errors: Errors = {};
	const name = validName(input.name, errors);
	const scope: CodeScope =
		input.scope === "articles" ? "articles" : input.scope === "livraison" ? "livraison" : "commande";
	const { valueType, value } =
		scope === "livraison"
			? { valueType: "PERCENTAGE" as ValueType, value: 100 }
			: validValue(input.valueType, input.value, digits, errors);
	const codes = [
		...new Set(
			String(input.codes ?? "")
				.split(/[\n,;]+/)
				.map(normalizeCode)
				.filter(Boolean),
		),
	];
	if (codes.length === 0) errors.codes = "Indiquez au moins un code.";
	else if (codes.length > 100) errors.codes = "100 codes au plus.";
	else if (codes.some((code) => code.startsWith(AUTO_PREFIX)))
		errors.codes = `Un code ne peut pas commencer par « ${AUTO_PREFIX} » (réservé aux offres sur le panier).`;
	else if (codes.some((code) => !CODE_RE.test(code)))
		errors.codes = "Un code compte 3 à 30 caractères : lettres, chiffres, tiret ou souligné.";
	const target = scope === "articles" ? validTarget(input.targetKind, input.targetIds, errors) : null;
	const dates = validDates(input, errors, now);
	const minSpent = optionalAmount(input.minSpent, "minSpent", digits, errors);
	const minItems = optionalCount(input.minItems, "minItems", errors, 1);
	const usageLimit = optionalCount(input.usageLimit, "usageLimit", errors, 1);
	return Object.keys(errors).length
		? { ok: false, errors }
		: {
				ok: true,
				value: {
					name,
					scope,
					valueType,
					value,
					codes,
					minSpent,
					minItems,
					usageLimit,
					oncePerCustomer: Boolean(input.oncePerCustomer),
					singleUse: Boolean(input.singleUse),
					target,
					...dates,
				},
			};
}

export type OfferInput = DatesInput & {
	name: string;
	valueType: string;
	value: string;
	minSpent: string;
	usageLimit: string;
};
export type OfferValues = Dates & {
	name: string;
	valueType: ValueType;
	value: number;
	minSpent: number;
	usageLimit: number | null;
};

export function validateOffer(input: OfferInput, digits: number, now: Date): Result<OfferValues> {
	const errors: Errors = {};
	const name = validName(input.name, errors);
	const { valueType, value } = validValue(input.valueType, input.value, digits, errors);
	const minSpent = optionalAmount(input.minSpent, "minSpent", digits, errors);
	if (minSpent === null && !errors.minSpent) errors.minSpent = "Indiquez le montant minimum du panier.";
	else if (minSpent !== null && minSpent <= 0)
		errors.minSpent = "Le montant minimum doit être supérieur à 0.";
	if (valueType === "FIXED" && minSpent !== null && value >= minSpent)
		errors.value = "La réduction doit rester inférieure au montant minimum du panier.";
	const usageLimit = optionalCount(input.usageLimit, "usageLimit", errors, 1);
	const dates = validDates(input, errors, now);
	return Object.keys(errors).length
		? { ok: false, errors }
		: { ok: true, value: { name, valueType, value, minSpent: minSpent ?? 0, usageLimit, ...dates } };
}

// ---------------------------------------------------------------------------
// Overlaps
// ---------------------------------------------------------------------------

export type OverlapCandidate = {
	id: string;
	kind: PromotionKind;
	name: string;
	status: PromotionStatus;
	startDate: string | null;
	endDate: string | null;
	target?: Target | null;
};

const periodsOverlap = (a: OverlapCandidate, b: OverlapCandidate) => {
	const start = (x: OverlapCandidate) => (x.startDate ? Date.parse(x.startDate) : -Infinity);
	const end = (x: OverlapCandidate) => (x.endDate ? Date.parse(x.endDate) : Infinity);
	return start(a) < end(b) && start(b) < end(a);
};

const targetsOverlap = (a?: Target | null, b?: Target | null) => {
	if (!a || !b) return false;
	if (a.kind === "tout" || b.kind === "tout") return true;
	// Different kinds (a category and a collection) may share articles: flagged as possible.
	if (a.kind !== b.kind) return true;
	return a.ids.some((id) => b.ids.includes(id));
};

/**
 * Other promotions of the same kind that may apply at the same time: catalogue promotions on
 * shared articles (the best one wins), or two cart offers (the best one wins). Ended ones are ignored.
 */
export function overlapsWith(
	subject: OverlapCandidate,
	others: readonly OverlapCandidate[],
): OverlapCandidate[] {
	if (subject.kind === "code") return [];
	return others.filter(
		(other) =>
			other.id !== subject.id &&
			other.kind === subject.kind &&
			other.status !== "terminee" &&
			subject.status !== "terminee" &&
			periodsOverlap(subject, other) &&
			(subject.kind === "panier" || targetsOverlap(subject.target, other.target)),
	);
}

export function overlapMessage(kind: PromotionKind, names: string[]): string | null {
	if (names.length === 0) return null;
	const list = names.map((name) => `« ${name} »`).join(", ");
	return kind === "articles"
		? `Chevauche ${list} : un article concerné par plusieurs promotions n'a que la réduction la plus avantageuse.`
		: `Chevauche ${list} : une seule offre sur le panier s'applique, la plus avantageuse pour la cliente.`;
}

/** Fields that may still change once a promotion is live (otherwise: end it and duplicate it). */
export const LIVE_EDITABLE = ["name", "endsAt", "usageLimit"] as const;
