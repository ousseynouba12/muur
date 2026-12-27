/**
 * MURIDEEN gift cards in Studio (pure). Saleor holds every balance; Studio only reads its events
 * and asks for native operations. Full codes never pass through here: cards are shown by their
 * last 4 characters.
 */

export type GiftCardStatusKey = "active" | "partielle" | "epuisee" | "desactivee";

export const GIFT_CARD_STATUSES: Record<
	GiftCardStatusKey,
	{ label: string; tone: "success" | "info" | "neutral" | "warning" }
> = {
	active: { label: "Active", tone: "success" },
	partielle: { label: "Utilisée en partie", tone: "info" },
	epuisee: { label: "Épuisée", tone: "neutral" },
	desactivee: { label: "Désactivée", tone: "warning" },
};

const EPS = 0.000_5;

export type GiftCardLike = {
	isActive: boolean;
	initialBalance: { amount: number };
	currentBalance: { amount: number };
};

export function giftCardStatus(card: GiftCardLike): GiftCardStatusKey {
	if (!card.isActive) return "desactivee";
	if (card.currentBalance.amount <= EPS) return "epuisee";
	if (card.currentBalance.amount + EPS < card.initialBalance.amount) return "partielle";
	return "active";
}

/** « •••• •••• 1234 »: the only form of a code Studio shows by default. */
export const maskedCode = (last4: string) => `•••• •••• ${last4}`;

export type GiftCardEventLike = {
	/** Saleor global id (« GiftCardEvent:123 »): its number orders the card's history. */
	id?: string | null;
	type?: string | null;
	date?: string | null;
	orderId?: string | null;
	orderNumber?: string | null;
	email?: string | null;
	message?: string | null;
	user?: { email?: string | null } | null;
	balance?: {
		currentBalance: { amount: number; currency?: string };
		oldCurrentBalance?: { amount: number } | null;
		initialBalance?: { amount: number } | null;
	} | null;
};

export type GiftCardOrigin =
	| { kind: "purchase"; orderNumber: string | null; orderId: string | null }
	| { kind: "studio" }
	| { kind: "other" };

export function giftCardOrigin(events: readonly GiftCardEventLike[]): GiftCardOrigin {
	const bought = events.find((event) => event.type === "BOUGHT");
	if (bought)
		return { kind: "purchase", orderNumber: bought.orderNumber ?? null, orderId: bought.orderId ?? null };
	if (events.some((event) => event.type === "ISSUED")) return { kind: "studio" };
	return { kind: "other" };
}

/** Balance change recorded by an event (negative when spent), or null. */
export function balanceDelta(event: GiftCardEventLike): number | null {
	const balance = event.balance;
	if (!balance?.oldCurrentBalance) return null;
	return Math.round((balance.currentBalance.amount - balance.oldCurrentBalance.amount) * 100) / 100;
}

/** Value of this card used to pay one order (from Saleor's « used in order » events). */
export function usedOnOrder(events: readonly GiftCardEventLike[], orderId: string): number {
	return events
		.filter((event) => event.type === "USED_IN_ORDER" && event.orderId === orderId)
		.reduce((sum, event) => sum + Math.max(0, -(balanceDelta(event) ?? 0)), 0);
}

export type HistoryEntry = { at: string; title: string; detail: string | null };

/**
 * French history of a card, newest first. `formatMoney` formats amounts; e-mail addresses are
 * masked by the caller's formatter (`maskEmail`) when shown.
 */
export function giftCardHistory(
	events: readonly GiftCardEventLike[],
	formatMoney: (amount: number) => string,
	maskEmail: (email: string) => string,
): HistoryEntry[] {
	const rows: HistoryEntry[] = [];
	for (const event of events) {
		const at = event.date ?? "";
		const delta = balanceDelta(event);
		const after = event.balance ? formatMoney(event.balance.currentBalance.amount) : null;
		const order = event.orderNumber ? `commande n° ${event.orderNumber}` : null;
		switch (event.type) {
			case "BOUGHT":
				rows.push({ at, title: "Achetée", detail: order ? `Émise après le paiement de la ${order}.` : null });
				break;
			case "ISSUED":
				rows.push({
					at,
					title: "Créée dans le Studio",
					detail: event.user?.email ? `Par ${maskEmail(event.user.email)}.` : null,
				});
				break;
			case "SENT_TO_CUSTOMER":
				rows.push({
					at,
					title: "E-mail envoyé",
					detail: event.email ? `À ${maskEmail(event.email)}.` : null,
				});
				break;
			case "RESENT":
				rows.push({
					at,
					title: "E-mail renvoyé",
					detail: event.email ? `À ${maskEmail(event.email)}.` : null,
				});
				break;
			case "USED_IN_ORDER":
				rows.push({
					at,
					title: order ? `Utilisée sur la ${order}` : "Utilisée sur une commande",
					detail: delta !== null && after ? `${formatMoney(-delta)} déduits · solde ${after}.` : null,
				});
				break;
			case "BALANCE_ADJUSTED":
				rows.push({
					at,
					title: delta !== null && delta > 0 ? "Solde recrédité" : "Solde ajusté",
					detail:
						delta !== null && after
							? `${delta > 0 ? "+" : "−"}${formatMoney(Math.abs(delta))} · solde ${after}.`
							: null,
				});
				break;
			case "REFUNDED_IN_ORDER":
				rows.push({ at, title: "Recréditée", detail: after ? `Solde ${after}.` : null });
				break;
			case "BALANCE_RESET":
				rows.push({ at, title: "Valeur modifiée", detail: after ? `Solde ${after}.` : null });
				break;
			case "ACTIVATED":
				rows.push({ at, title: "Réactivée", detail: null });
				break;
			case "DEACTIVATED":
				rows.push({ at, title: "Désactivée", detail: null });
				break;
			case "NOTE_ADDED":
				rows.push({ at, title: "Note", detail: event.message ?? null });
				break;
			case "EXPIRY_DATE_UPDATED":
				rows.push({ at, title: "Date de fin modifiée", detail: null });
				break;
			default:
				break;
		}
	}
	return rows.sort((a, b) => b.at.localeCompare(a.at));
}

/** Minimum and maximum of a card created in Studio (XOF, whole francs). */
export const MANUAL_AMOUNT = { min: 1_000, max: 1_000_000 } as const;

export function validateManualAmount(
	raw: string,
): { ok: true; amount: number } | { ok: false; message: string } {
	const cleaned = raw.replace(/[\s  ]/g, "").replace(/f?cfa$/i, "");
	if (!/^\d+$/.test(cleaned))
		return { ok: false, message: "Indiquez un montant en francs CFA, sans décimales." };
	const amount = Number(cleaned);
	if (amount < MANUAL_AMOUNT.min || amount > MANUAL_AMOUNT.max)
		return { ok: false, message: "Le montant doit être compris entre 1 000 et 1 000 000 F CFA." };
	return { ok: true, amount };
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const isEmail = (value: string) => EMAIL.test(value.trim()) && value.trim().length <= 254;

/** A resend within this delay of the last sending is refused (double click, impatience). */
export const RESEND_GUARD_MS = 2 * 60_000;

export function lastSentAt(events: readonly GiftCardEventLike[]): number | null {
	const times = events
		.filter((event) => event.type === "SENT_TO_CUSTOMER" || event.type === "RESENT")
		.map((event) => Date.parse(event.date ?? ""))
		.filter(Number.isFinite);
	return times.length ? Math.max(...times) : null;
}

/**
 * The code e-mail (« Votre carte cadeau MURIDEEN »): Saleor sends it when it issues a purchased card
 * and when Studio creates one, and writes « E-mail envoyé » / « E-mail renvoyé » only after its
 * worker handed the e-mail to the mail server. Nothing is recorded when sending fails (no retry).
 * So a card without such an event after a few minutes is « Envoi non confirmé » — not « jamais
 * envoyé »: the absence of the event does not prove the mail server never accepted the message.
 */
export const CODE_SEND_PENDING_MS = 10 * 60_000;

export type CodeSendState = "envoye" | "en-cours" | "non-confirme";

export function codeSendState(
	card: {
		created: string;
		isActive: boolean;
		/** Purchased in the shop (Saleor e-mails the buyer) vs created in Studio (its recipient). */
		product?: unknown;
		createdByEmail?: string | null;
		recipient?: string | null;
		codeSent?: readonly unknown[] | null;
		codeResent?: readonly unknown[] | null;
	},
	now = Date.now(),
): CodeSendState | null {
	// No e-mail was expected (no recipient known, e.g. a card made outside Studio without one).
	const expected = card.product ? Boolean(card.createdByEmail) : Boolean(card.recipient);
	if (!expected) return null;
	if ((card.codeSent?.length ?? 0) + (card.codeResent?.length ?? 0) > 0) return "envoye";
	// A deactivated card cannot be resent and needs no follow-up.
	if (!card.isActive) return null;
	const created = Date.parse(card.created);
	return Number.isFinite(created) && now - created < CODE_SEND_PENDING_MS ? "en-cours" : "non-confirme";
}

// ---------------------------------------------------------------------------------------------
// Order-linked restoration (cancelled order that used gift cards)
// ---------------------------------------------------------------------------------------------

export const RESTORATIONS_KEY = "murideen.giftcard.restorations";

/** One restoration per card and order: claimed before Saleor is asked, settled after. */
export type Restoration = {
	card: string;
	amount: number;
	at: string;
	by: string;
	status: "pending" | "done";
	/**
	 * Number of the card's last event when the claim was written, just before Saleor was asked.
	 * Saleor writes a balance change and its history entry in one transaction, and numbers events
	 * in order: Studio's own top-up is necessarily after this one. Claims without it (written
	 * before this rule) are never settled automatically.
	 */
	after?: number;
	/** Set when the owner settled an unclear claim by hand (« verified »: no Saleor change). */
	resolvedBy?: string;
};

export function parseRestorations(raw: string | null | undefined): Restoration[] {
	if (!raw) return [];
	try {
		const value = JSON.parse(raw) as unknown;
		return Array.isArray(value)
			? value.filter(
					(item): item is Restoration =>
						typeof item === "object" &&
						item !== null &&
						typeof (item as Restoration).card === "string" &&
						typeof (item as Restoration).amount === "number" &&
						((item as Restoration).status === "pending" || (item as Restoration).status === "done"),
				)
			: [];
	} catch {
		return [];
	}
}

/** A pending claim younger than this may still be in flight: never repeated. */
export const RESTORATION_LEASE_MS = 2 * 60_000;

/** Number of a Saleor event from its global id (« GiftCardEvent:123 » in base64), or null. */
export function eventNumber(id: string | null | undefined): number | null {
	if (!id) return null;
	try {
		const [type, pk] = atob(id).split(":");
		const value = Number(pk);
		return type === "GiftCardEvent" && Number.isInteger(value) ? value : null;
	} catch {
		return null;
	}
}

/** Number of the card's latest event (0 when it has none). */
export function latestEventNumber(events: readonly GiftCardEventLike[]): number {
	return events.reduce((max, event) => Math.max(max, eventNumber(event.id) ?? 0), 0);
}

/** One balance change of a card, as Saleor recorded it. */
export type BalanceMovement = {
	number: number;
	at: string;
	type: string;
	before: number;
	after: number;
	delta: number;
	orderNumber: string | null;
};

/** Balance changes recorded after event `after`, oldest first (uses and adjustments). */
export function balanceMovementsAfter(
	events: readonly GiftCardEventLike[],
	after: number,
): BalanceMovement[] {
	return events
		.map((event) => ({ event, number: eventNumber(event.id) }))
		.filter(
			(item): item is { event: GiftCardEventLike; number: number } =>
				item.number !== null && item.number > after && balanceDelta(item.event) !== null,
		)
		.map(({ event, number }) => ({
			number,
			at: event.date ?? "",
			type: event.type ?? "",
			before: event.balance?.oldCurrentBalance?.amount ?? 0,
			after: event.balance?.currentBalance.amount ?? 0,
			delta: balanceDelta(event) ?? 0,
			orderNumber: event.orderNumber ?? null,
		}))
		.sort((a, b) => a.number - b.number);
}

const adjustmentsAfter = (events: readonly GiftCardEventLike[], after: number) =>
	balanceMovementsAfter(events, after).filter((movement) => movement.type === "BALANCE_ADJUSTED");

/**
 * What became of a claimed restoration, from the card's history after the claim:
 * - « applied »: exactly one adjustment after it, of exactly the claimed amount — Studio's own;
 * - « not-applied »: no adjustment after it and the request can no longer be running (Saleor
 *   writes the change and its history entry together: no entry means no change);
 * - « in-flight »: no adjustment yet, the request may still be running;
 * - « unclear »: anything else (another adjustment of the card, a different amount, or a claim
 *   written before event numbers were kept). Never repeated automatically: the owner checks.
 */
export type RestorationOutcome = "applied" | "not-applied" | "in-flight" | "unclear";

export function restorationOutcome(
	claim: Restoration,
	events: readonly GiftCardEventLike[],
	now = Date.now(),
): RestorationOutcome {
	if (claim.after === undefined || !Number.isInteger(claim.after)) return "unclear";
	const adjustments = adjustmentsAfter(events, claim.after);
	if (adjustments.length === 0)
		return now - Date.parse(claim.at) < RESTORATION_LEASE_MS ? "in-flight" : "not-applied";
	if (adjustments.length === 1 && Math.abs(adjustments[0]!.delta - claim.amount) < EPS) return "applied";
	return "unclear";
}

export type RestorationLine = {
	cardId: string;
	last4: string;
	used: number;
	/**
	 * « a-recrediter »: nothing claimed yet, or an interrupted claim that Saleor never applied
	 * (`retry`); « a-verifier »: unclear, the owner checks the card history by hand.
	 */
	state: "a-recrediter" | "en-cours" | "a-verifier" | "recreditee";
	retry: boolean;
	/** Balance changes since the claim (for the owner's check). */
	movements: BalanceMovement[];
};

/** What each card used on this order still needs (display and eligibility). */
export function restorationPlan(
	orderId: string,
	cards: readonly { id: string; last4CodeChars: string; events: readonly GiftCardEventLike[] }[],
	claims: readonly Restoration[],
	now = Date.now(),
): RestorationLine[] {
	return cards
		.map((card): RestorationLine => {
			const used = usedOnOrder(card.events, orderId);
			const claim = claims.find((item) => item.card === card.id);
			const base = { cardId: card.id, last4: card.last4CodeChars, used, retry: false, movements: [] };
			if (!claim) return { ...base, state: "a-recrediter" };
			if (claim.status === "done") return { ...base, state: "recreditee" };
			const movements = balanceMovementsAfter(card.events, claim.after ?? 0);
			switch (restorationOutcome(claim, card.events, now)) {
				case "applied":
					return { ...base, state: "recreditee" };
				case "in-flight":
					return { ...base, state: "en-cours" };
				case "not-applied":
					return { ...base, state: "a-recrediter", retry: true };
				default:
					return { ...base, state: "a-verifier", movements };
			}
		})
		.filter((line) => line.used > EPS);
}

// ---------------------------------------------------------------------------------------------
// Refund of a purchased gift card
// ---------------------------------------------------------------------------------------------

export const GIFT_CARD_REFUND_KEY = "murideen.giftcard.refund";

/**
 * Refund of the cards an order bought. Every card is deactivated, then its balance is brought to
 * zero (native adjustment, under Saleor's row lock), then exactly the value that adjustment
 * removed — read from Saleor's history entry of it, never from a balance read beforehand — is
 * recorded as refunded. Each step is written on the order first, so an interrupted request
 * resumes where it stopped, and the refund reference is fixed at the first recording attempt.
 */
export type GiftCardRefundEntry = {
	id: string;
	deactivated: boolean;
	/** Number of the card's last event just before the zeroing was asked (see `zeroingOutcome`). */
	after?: number | null;
	afterAt?: string | null;
	/** Value removed by the zeroing (from its history entry), once known. */
	zeroed: number | null;
	/** Unclear history: the owner checks it by hand before anything else happens. */
	review?: boolean;
};

export type GiftCardRefundClaim = {
	at: string;
	by: string;
	cards: GiftCardRefundEntry[];
	amount: number | null;
	/** Fixed at the first recording attempt: a retry records under the same reference only. */
	reference?: string | null;
	method?: string | null;
	recorded: boolean;
};

export function parseRefundClaim(raw: string | null | undefined): GiftCardRefundClaim | null {
	if (!raw) return null;
	try {
		const value = JSON.parse(raw) as GiftCardRefundClaim;
		return value && Array.isArray(value.cards) && typeof value.at === "string" ? value : null;
	} catch {
		return null;
	}
}

/**
 * Wait after deactivating, so an order already being placed with the card usually finishes
 * first. Not a guarantee — Saleor checks that a card is active before placing the order, without
 * a lock, and deducts it later under the lock without checking again — so the amount refunded
 * never relies on it: it is what the zeroing actually removed (`zeroingOutcome`).
 */
export const DEACTIVATION_SETTLE_MS = 5_000;

/**
 * What the zeroing of a card did, from its history after event `after`:
 * - « none »: no adjustment yet (Saleor writes a change and its entry together);
 * - « zeroed »: exactly one adjustment, a deduction that left the balance at zero — `removed` is
 *   its value (an order that used the card just before is already deducted from it; one placed
 *   just after finds a zero balance and takes nothing);
 * - « unclear »: anything else (several adjustments, a top-up, a deduction not to zero).
 */
export type ZeroingOutcome = { kind: "none" } | { kind: "zeroed"; removed: number } | { kind: "unclear" };

export function zeroingOutcome(events: readonly GiftCardEventLike[], after: number): ZeroingOutcome {
	const adjustments = adjustmentsAfter(events, after);
	if (adjustments.length === 0) return { kind: "none" };
	const [only] = adjustments;
	if (adjustments.length === 1 && only && only.delta < -EPS && only.after <= EPS)
		return { kind: "zeroed", removed: Math.round(-only.delta * 100) / 100 };
	return { kind: "unclear" };
}
