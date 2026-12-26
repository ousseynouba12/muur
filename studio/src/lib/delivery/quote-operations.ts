import "server-only";

import {
	DeliveryOrderQuoteDocument,
	DeliveryOrderUpdateShippingDocument,
	StudioOrderConfirmDocument,
	StudioOrderMetadataUpdateDocument,
	StudioOrderPrivateMetadataUpdateDocument,
	type DeliveryOrderQuoteQuery,
} from "@studio/gql/graphql";
import { audit } from "@studio/lib/audit";
import type { StaffSession } from "@studio/lib/auth/session";
import { formatMoney } from "@studio/lib/format";
import { onceForRequest, withLock, withOrderLock } from "@studio/lib/orders/lock";
import { readOrder } from "@studio/lib/services/order";
import type { MerchantSettlementSettings } from "@/lib/merchant-settings/settlement";
import { DELIVERY_LIMITS, DELIVERY_SNAPSHOT_KEYS, shippingMethodKey } from "@/lib/merchant-settings/delivery";
import {
	SETTLEMENT_EMAIL_METADATA_KEYS,
	buildSettlementEmailSnapshot,
} from "@/lib/manual-settlement/email-snapshot";
import { formatFcfa, orderEligibilityLines } from "@/lib/merchant-settings/free-delivery";
import {
	SETTLEMENT_METADATA_KEY,
	SETTLEMENT_METADATA_MANUAL,
	toManualSettlementView,
} from "@/lib/manual-settlement/view";
import { pricingTwin, sweepPricingListings } from "./operations";
import {
	DELIVERY_QUOTE_KEY,
	EMPTY_QUOTE_RECORD,
	PRICING_LEASE_MS,
	QUOTE_BLOCK_MESSAGES,
	QUOTE_OFFERED_BLOCK_MESSAGE,
	appendHistory,
	feeApplied,
	parseQuoteRecord,
	quoteAllowsSettlement,
	quoteState,
	serializeQuoteRecord,
	type QuoteRecord,
	type QuoteState,
} from "./quote";
import { readChannelDeliverySettings } from "./order-check";
import { nationalRequestOffer } from "./hold";
import { readDeliveryState, type DeliveryState } from "./service";

export type QuoteResult =
	| { ok: true; message: string }
	| { ok: false; message: string; fieldErrors?: Record<string, string> };

const SALEOR_DOWN: QuoteResult = {
	ok: false,
	message: "Le service est momentanément indisponible. Rien n'a été modifié ; réessayez.",
};
const DENIED: QuoteResult = { ok: false, message: "Votre compte ne peut pas fixer les frais de livraison." };
const NOT_FOUND: QuoteResult = { ok: false, message: "Commande introuvable dans cette boutique." };

type QuoteOrder = NonNullable<DeliveryOrderQuoteQuery["order"]>;

export type LoadedQuote = {
	order: QuoteOrder;
	record: QuoteRecord | null;
	state: QuoteState;
	fee: number | null;
	methodId: string | null;
	/** The order qualified for « Livraison offerte partout au Sénégal »: the fee can only be 0. */
	offered: { threshold: number; subtotal: number } | null;
};

const firstError = (
	errors: readonly { code?: string | null; message?: string | null }[] | null | undefined,
) => errors?.[0] ?? null;

function methodIdOf(order: QuoteOrder): string | null {
	return order.deliveryMethod?.__typename === "ShippingMethod" ? (order.deliveryMethod.id ?? null) : null;
}

/** The order as Saleor holds it now, with Studio's record and the resulting state. */
export async function loadQuote(
	session: StaffSession,
	orderId: string,
): Promise<LoadedQuote | "error" | "missing"> {
	const result = await session.saleor(DeliveryOrderQuoteDocument, { variables: { id: orderId } });
	if (!result.ok) return "error";
	const order = result.data.order;
	if (!order) return "missing";
	const settings = await readChannelDeliverySettings(session, order.channel.slug);
	if (settings === undefined) return "error";
	const record = parseQuoteRecord(order.quote);
	const fee = order.undiscountedShippingPrice?.amount ?? null;
	const methodId = methodIdOf(order);
	const state = quoteState(settings, {
		status: order.status,
		methodId,
		fee,
		record,
		flag: order.quoteFlag,
		snapshotAreaId: order.snapshotAreaId,
	});
	return {
		order,
		record,
		fee,
		methodId,
		state,
		offered: nationalRequestOffer(settings, state.areaId, {
			created: order.created,
			shippingCountry: order.shippingAddress?.country.code ?? null,
			lines: orderEligibilityLines(
				(order.lines ?? null)?.map((line) => ({
					isShippingRequired: line.isShippingRequired,
					undiscountedTotalPrice: { net: line.freeDeliveryBase?.net ?? null },
				})),
			),
		}),
	};
}

/**
 * Payment confirmation, shipment and the plain « Confirmer » wait until a delivery request's fee
 * is final (src/lib/delivery/quote.ts). Unreadable → refused.
 */
export async function quoteHold(
	session: StaffSession,
	orderId: string,
	orderNumber: string,
	action: string,
): Promise<QuoteResult | null> {
	const loaded = await loadQuote(session, orderId);
	if (loaded === "error") return SALEOR_DOWN;
	if (loaded === "missing") return NOT_FOUND;
	const status = loaded.state.status;
	if (quoteAllowsSettlement(status)) return null;
	audit("orders.delivery.quote.blocked", { userId: session.identity.id, action, orderNumber, status });
	// Qualifying request: no price to calculate — payment waits for the logistical confirmation.
	if (loaded.offered && (status === "pending" || status === "priced"))
		return { ok: false, message: QUOTE_OFFERED_BLOCK_MESSAGE };
	return { ok: false, message: QUOTE_BLOCK_MESSAGES[status as keyof typeof QUOTE_BLOCK_MESSAGES] };
}

async function writeRecord(session: StaffSession, orderId: string, record: QuoteRecord): Promise<boolean> {
	const written = await session.saleor(StudioOrderPrivateMetadataUpdateDocument, {
		variables: { id: orderId, input: [{ key: DELIVERY_QUOTE_KEY, value: serializeQuoteRecord(record) }] },
	});
	return written.ok && (written.data.updatePrivateMetadata?.errors.length ?? 0) === 0;
}

const stampOf = (session: StaffSession) => ({ by: session.identity.id, at: new Date().toISOString() });

/** Order number → order id (by number, never by a client-supplied id). */
async function orderIdOf(session: StaffSession, number: number): Promise<string | QuoteResult> {
	const found = await readOrder(session, number, { withMoney: false });
	if (found.status === "forbidden")
		return { ok: false, message: "Votre compte n'a pas accès à cette commande." };
	if (found.status !== "ok") return SALEOR_DOWN;
	return found.data?.order.id ?? NOT_FOUND;
}

function denied(session: StaffSession, action: string, number: number): QuoteResult {
	audit("orders.action.rejected", { userId: session.identity.id, action, orderNumber: number });
	return DENIED;
}

export function parseQuoteAmount(raw: unknown): number | null {
	const text = String(raw ?? "").replace(/[\s  ]/g, "");
	if (!/^\d{1,9}$/.test(text)) return null;
	const value = Number(text);
	return value <= DELIVERY_LIMITS.maxFee ? value : null;
}

/* ------------------------------------------------------------------ set the fee */

/**
 * Set (or change, while the order is unconfirmed) a delivery request's fee.
 *
 * 1. Journal the intent on the order (`op`), so an interruption leaves a visible, recoverable state.
 * 2. Take the area's pricing lease, list the twin at the fee, move the order onto it, then always
 *    withdraw the listing and release the lease.
 * 3. Re-read the order from Saleor: the operation succeeded only if the order is on the twin at
 *    exactly that fee. Only then is the fee recorded (with history) and audited.
 * The « livraison » lock serializes this with every other pricing and area change in this Studio
 * server; the lease (twin private metadata) makes a second Studio instance refuse meanwhile, and
 * the final verification catches anything else.
 */
export function setQuoteFee(
	session: StaffSession,
	number: number,
	rawAmount: unknown,
	requestId: string | null,
): Promise<QuoteResult> {
	if (!session.can("orders.deliveryQuote").allowed)
		return Promise.resolve(denied(session, "quote-price", number));
	const amount = parseQuoteAmount(rawAmount);
	if (amount === null)
		return Promise.resolve({
			ok: false,
			message: "Vérifiez le montant.",
			fieldErrors: { amount: "Indiquez un montant entier en francs CFA (0 si la livraison est offerte)." },
		});
	return onceForRequest(requestId, async () => {
		const id = await orderIdOf(session, number);
		if (typeof id !== "string") return id;
		return withLock("livraison", () =>
			withOrderLock(id, async () => {
				const read = await readDeliveryState(session);
				if (read.status !== "ok") return read.status === "forbidden" ? DENIED : SALEOR_DOWN;
				const state = read.data;
				await sweepPricingListings(session, state);
				const loaded = await loadQuote(session, id);
				if (loaded === "error") return SALEOR_DOWN;
				if (loaded === "missing") return NOT_FOUND;
				// « Livraison offerte partout au Sénégal »: MURIDEEN absorbs the delivery of a qualifying
				// order; the merchant confirms it is possible (fee 0) or cancels.
				if (loaded.offered && amount !== 0)
					return {
						ok: false,
						message: `Cette commande bénéficie de la livraison offerte partout au Sénégal (articles ${formatFcfa(loaded.offered.subtotal)}, seuil ${formatFcfa(loaded.offered.threshold)}) : les frais de livraison sont de 0 F CFA.`,
						fieldErrors: { amount: "Livraison offerte : 0 F CFA." },
					};
				return priceUnderLock(session, state, loaded, amount);
			}),
		);
	});
}

async function priceUnderLock(
	session: StaffSession,
	state: DeliveryState,
	loaded: LoadedQuote,
	amount: number,
): Promise<QuoteResult> {
	const { order, record } = loaded;
	const status = loaded.state.status;
	if (record === null) return { ok: false, message: QUOTE_BLOCK_MESSAGES.unreadable };
	if (status === "none")
		return { ok: false, message: "Cette commande n'est pas une demande de livraison sur devis." };
	if (status === "confirmed" || status === "confirming")
		return {
			ok: false,
			message: "Les frais de livraison de cette commande sont déjà confirmés : ils ne changent plus.",
		};
	if (order.status !== "UNCONFIRMED") return { ok: false, message: QUOTE_BLOCK_MESSAGES.locked };
	if (status === "interrupted") return { ok: false, message: QUOTE_BLOCK_MESSAGES.interrupted };
	const area = state.areas.find((entry) => entry.id === loaded.state.areaId);
	if (!area?.quoteMethodId || area.problem)
		return {
			ok: false,
			message:
				area?.problem ?? "La zone de cette demande n'a plus de mode de tarification : rien n'a été modifié.",
		};
	const twinId = area.quoteMethodId;
	const lease = area.quoteLease;
	if (lease && lease.until > Date.now() && lease.order !== order.id)
		return {
			ok: false,
			message: "Une autre tarification est en cours sur cette zone : réessayez dans une minute.",
		};

	const before = { methodKey: shippingMethodKey(loaded.methodId), fee: loaded.fee };
	const op = { ...stampOf(session), id: crypto.randomUUID(), amount };
	if (!(await writeRecord(session, order.id, { ...record, areaId: area.id, op }))) return SALEOR_DOWN;

	const leaseValue = JSON.stringify({ op: op.id, order: order.id, until: Date.now() + PRICING_LEASE_MS });
	let updated = false;
	let unlisted = true;
	if (await pricingTwin.lease(session, twinId, leaseValue)) {
		try {
			if (await pricingTwin.list(session, state, twinId, amount)) {
				const key = shippingMethodKey(twinId);
				const result = await session.saleor(DeliveryOrderUpdateShippingDocument, {
					variables: { order: order.id, method: btoa(`ShippingMethod:${key}`) },
				});
				updated = result.ok && !firstError(result.data.orderUpdateShipping?.errors);
			}
		} finally {
			unlisted = await pricingTwin.unlist(session, state, twinId);
			if (!unlisted) unlisted = await pricingTwin.unlist(session, state, twinId);
			await pricingTwin.lease(session, twinId, "");
		}
	}

	// Whatever the responses said, Saleor's order decides. Withdrawing the listing makes Saleor
	// detach the twin from the (unconfirmed) order, which keeps its fee: on the twin or detached,
	// at exactly the intended fee, means applied.
	const after = await loadQuote(session, order.id);
	const fresh = typeof after === "object" ? after : null;
	const verified = fresh !== null && feeApplied(fresh, twinId, amount);
	const listingNote = unlisted
		? ""
		: " Attention : le mode de tarification est peut-être resté proposé ; il sera retiré à la prochaine ouverture de « Livraison ».";

	if (verified) {
		const entry = { ...stampOf(session), amount };
		const next: QuoteRecord = {
			...(fresh!.record ?? record),
			areaId: area.id,
			op: null,
			priced: entry,
			history: appendHistory(fresh!.record ?? record, entry),
			agreed: null,
		};
		if (!(await writeRecord(session, order.id, next)))
			return {
				ok: false,
				message:
					"Les frais sont appliqués à la commande mais leur suivi dans Studio n'a pas pu être enregistré : utilisez « Vérifier à nouveau »." +
					listingNote,
			};
		audit("orders.delivery.quote.priced", {
			userId: session.identity.id,
			orderNumber: order.number,
			previous: record.priced?.amount ?? null,
			amount,
		});
		const total = fresh!.order.total?.gross;
		const charged = fresh!.order.shippingPrice?.gross.amount ?? amount;
		const currency = total?.currency ?? "XOF";
		const taxNote =
			charged !== amount ? ` (${formatMoney(charged, currency)} avec les taxes du pays de livraison)` : "";
		return {
			ok: true,
			message: `Frais de livraison fixés à ${formatMoney(amount, currency)}${taxNote}. Nouveau total de la commande : ${total ? formatMoney(total.amount, total.currency) : "—"}. Confirmez-les après l'accord de la cliente.${listingNote}`,
		};
	}

	// Not applied. If the order is exactly as before, the attempt simply failed: clear the journal.
	const unchanged =
		fresh !== null && shippingMethodKey(fresh.methodId) === before.methodKey && fresh.fee === before.fee;
	if (unchanged && fresh) {
		await writeRecord(session, order.id, { ...(fresh.record ?? record), op: null });
		audit("orders.delivery.quote.pricing_failed", {
			userId: session.identity.id,
			orderNumber: order.number,
			updated,
		});
		return {
			ok: false,
			message: `Les frais de livraison n'ont pas été appliqués : rien n'a changé sur la commande.${listingNote}`,
		};
	}
	audit("orders.delivery.quote.pricing_unverified", {
		userId: session.identity.id,
		orderNumber: order.number,
	});
	return {
		ok: false,
		message: `Le résultat n'a pas pu être vérifié. La commande reste bloquée : utilisez « Vérifier à nouveau ».${listingNote}`,
	};
}

/* ------------------------------------------------------------------ recovery */

/**
 * After an interruption: compare Saleor's order with the journaled intent. On the twin at the
 * intended fee → recorded as priced. Otherwise (Saleor kept the earlier state) → the journal is
 * cleared and the previous state stays. Never moves money or the order itself.
 */
export function recheckQuote(session: StaffSession, number: number): Promise<QuoteResult> {
	if (!session.can("orders.deliveryQuote").allowed)
		return Promise.resolve(denied(session, "quote-recheck", number));
	return (async () => {
		const id = await orderIdOf(session, number);
		if (typeof id !== "string") return id;
		return withLock("livraison", () =>
			withOrderLock(id, async () => {
				const read = await readDeliveryState(session);
				if (read.status === "ok") await sweepPricingListings(session, read.data);
				const loaded = await loadQuote(session, id);
				if (loaded === "error") return SALEOR_DOWN;
				if (loaded === "missing") return NOT_FOUND;
				const { record, order } = loaded;
				if (record === null) return { ok: false, message: QUOTE_BLOCK_MESSAGES.unreadable };
				const area = read.status === "ok" ? read.data.areas.find((a) => a.id === loaded.state.areaId) : null;
				const applied =
					area?.quoteMethodId != null && feeApplied(loaded, area.quoteMethodId, record.op?.amount ?? -1);
				if (record.op && applied) {
					const entry = { by: record.op.by, at: record.op.at, amount: record.op.amount };
					const next = {
						...record,
						op: null,
						priced: entry,
						history: appendHistory(record, entry),
						agreed: null,
					};
					if (!(await writeRecord(session, order.id, next))) return SALEOR_DOWN;
					audit("orders.delivery.quote.rechecked", {
						userId: session.identity.id,
						orderNumber: order.number,
						result: "applied",
					});
					return {
						ok: true,
						message: `Vérifié : les frais de ${formatMoney(entry.amount, order.total?.gross.currency ?? "XOF")} sont bien appliqués à la commande.`,
					};
				}
				if (record.op) {
					if (!(await writeRecord(session, order.id, { ...record, op: null }))) return SALEOR_DOWN;
					audit("orders.delivery.quote.rechecked", {
						userId: session.identity.id,
						orderNumber: order.number,
						result: "not-applied",
					});
					return {
						ok: true,
						message:
							"Vérifié : la dernière tarification n'avait pas été appliquée. Vous pouvez fixer les frais à nouveau.",
					};
				}
				return { ok: true, message: "Rien à reprendre : l'état de la commande est cohérent." };
			}),
		);
	})();
}

/* ------------------------------------------------------------------ confirm */

function settlementSnapshot(order: QuoteOrder, merchant: MerchantSettlementSettings) {
	const view = toManualSettlementView(
		{ payment: { manualSettlement: { enabled: true, instructions: [], infoMessage: null } } },
		merchant,
	);
	const discount = (order.discounts ?? []).reduce((sum, d) => sum + (d.amount?.amount ?? 0), 0);
	const currency = order.total?.gross.currency ?? "XOF";
	return buildSettlementEmailSnapshot(view, {
		total: order.total?.gross,
		// Before the order-level discount (Saleor's subtotal is net of it), as at checkout.
		subtotal: order.subtotal?.gross
			? { ...order.subtotal.gross, amount: order.subtotal.gross.amount + discount }
			: order.subtotal?.gross,
		shipping: order.shippingPrice?.gross,
		discount: discount > 0 ? { amount: discount, currency } : null,
	});
}

/**
 * The customer agreed: write the payment instructions with Saleor's final total, then confirm
 * the order (Saleor sends « Commande confirmée » with them, once). Safe to repeat: an order
 * already confirmed is not confirmed again (no second e-mail), and the records are completed.
 */
export function confirmQuote(
	session: StaffSession,
	number: number,
	input: { agreed: boolean; requestId: string | null },
): Promise<QuoteResult> {
	if (!session.can("orders.deliveryQuote").allowed)
		return Promise.resolve(denied(session, "quote-confirm", number));
	if (!input.agreed)
		return Promise.resolve({
			ok: false,
			message: "Confirmez d'abord que la cliente a accepté ces frais de livraison.",
			fieldErrors: { agreed: "Accord de la cliente requis." },
		});
	return onceForRequest(input.requestId, async () => {
		const found = await readOrder(session, number, { withMoney: false });
		if (found.status === "forbidden")
			return { ok: false, message: "Votre compte n'a pas accès à cette commande." };
		if (found.status !== "ok") return SALEOR_DOWN;
		if (!found.data) return NOT_FOUND;
		const { order: detail, channel } = found.data;
		return withOrderLock(detail.id, async () => {
			const loaded = await loadQuote(session, detail.id);
			if (loaded === "error") return SALEOR_DOWN;
			if (loaded === "missing") return NOT_FOUND;
			const { order, record, state } = loaded;
			if (record === null) return { ok: false, message: QUOTE_BLOCK_MESSAGES.unreadable };
			if (state.status === "confirmed") return { ok: true, message: "Frais de livraison déjà confirmés." };
			if (state.status !== "priced" && state.status !== "confirming")
				return {
					ok: false,
					message:
						state.status === "none"
							? "Cette commande n'est pas une demande de livraison sur devis."
							: QUOTE_BLOCK_MESSAGES[state.status as keyof typeof QUOTE_BLOCK_MESSAGES],
				};
			// The fee was verified when it was set; check again that Saleor still holds it.
			const amount = state.amount!;
			if (loaded.fee !== amount) return { ok: false, message: QUOTE_BLOCK_MESSAGES.mismatch };
			const total = order.total?.gross;
			if (!total) return SALEOR_DOWN;

			const now = stampOf(session);
			let next: QuoteRecord = record;
			if (state.status === "priced") {
				next = { ...record, agreed: { ...now, amount }, confirming: { ...now, amount } };
				if (!(await writeRecord(session, order.id, next))) return SALEOR_DOWN;
				audit("orders.delivery.quote.agreed", {
					userId: session.identity.id,
					orderNumber: order.number,
					amount,
				});
			}

			// Payment instructions, from Saleor's final total (the same snapshot keys as at checkout).
			const instructions = [
				{ key: SETTLEMENT_METADATA_KEY, value: SETTLEMENT_METADATA_MANUAL },
				// E-mail totals: with the national free delivery the delivery row reads « Offerte ».
				...settlementSnapshot(order, channel.settlement).map((entry) =>
					entry.key === SETTLEMENT_EMAIL_METADATA_KEYS.shippingLabel &&
					loaded.offered &&
					(order.shippingPrice?.gross.amount ?? amount) === 0
						? { ...entry, value: "Offerte" }
						: entry,
				),
				{ key: DELIVERY_SNAPSHOT_KEYS.quoteConfirmed, value: "1" },
				// What Saleor charges for the delivery (taxes of the destination included, if any).
				{
					key: DELIVERY_SNAPSHOT_KEYS.feeLabel,
					value:
						loaded.offered && (order.shippingPrice?.gross.amount ?? amount) === 0
							? "Offerte"
							: formatMoney(order.shippingPrice?.gross.amount ?? amount, total.currency),
				},
			];
			const written = await session.saleor(StudioOrderMetadataUpdateDocument, {
				variables: { id: order.id, input: instructions },
			});
			if (!written.ok || (written.data.updateMetadata?.errors.length ?? 0) > 0)
				return {
					ok: false,
					message:
						"Les instructions de règlement n'ont pas pu être enregistrées : la commande n'a pas été confirmée. Réessayez.",
				};

			if (order.status === "UNCONFIRMED") {
				const confirmed = await session.saleor(StudioOrderConfirmDocument, { variables: { id: order.id } });
				const error = confirmed.ok ? firstError(confirmed.data.orderConfirm?.errors) : null;
				if (!confirmed.ok || error) {
					// A lost response may hide a confirmation that happened: look before reporting.
					const check = await loadQuote(session, order.id);
					if (typeof check !== "object" || check.order.status === "UNCONFIRMED")
						return {
							ok: false,
							message:
								"La confirmation de la commande n'a pas abouti. Les frais restent fixés ; réessayez « Confirmer les frais » (aucun e-mail n'a été envoyé deux fois).",
						};
				}
			}
			next = { ...next, confirming: null, confirmed: { ...now, amount, total: total.amount } };
			if (!(await writeRecord(session, order.id, next)))
				return {
					ok: false,
					message:
						"Commande confirmée, mais son suivi dans Studio n'a pas pu être enregistré : réessayez pour le terminer.",
				};
			audit("orders.delivery.quote.confirmed", {
				userId: session.identity.id,
				orderNumber: order.number,
				amount,
				total: total.amount,
			});
			const charged = order.shippingPrice?.gross.amount ?? amount;
			return {
				ok: true,
				message: `Frais de livraison confirmés (${formatMoney(charged, total.currency)}). Total à régler : ${formatMoney(total.amount, total.currency)}. La cliente reçoit l'e-mail « Commande confirmée » avec les instructions de règlement.`,
			};
		});
	});
}

/* ------------------------------------------------------------------ decision on a locked request */

/**
 * A request Saleor no longer lets Studio price (confirmed outside Studio, e.g. paid by gift card
 * through the API): never waived automatically. The payments role either cancels it (existing
 * cancellation and refund workflow) or records this decision: deliver without a delivery fee.
 */
export function waiveQuoteFee(
	session: StaffSession,
	number: number,
	input: { confirm: boolean; reason: string },
): Promise<QuoteResult> {
	if (!session.can("orders.deliveryQuote").allowed)
		return Promise.resolve(denied(session, "quote-waive", number));
	const reason = input.reason.trim().slice(0, 300);
	if (!input.confirm || !reason)
		return Promise.resolve({
			ok: false,
			message: "Indiquez la raison et confirmez la décision.",
			fieldErrors: { reason: reason ? "" : "Raison requise." },
		});
	return (async () => {
		const id = await orderIdOf(session, number);
		if (typeof id !== "string") return id;
		return withOrderLock(id, async () => {
			const loaded = await loadQuote(session, id);
			if (loaded === "error") return SALEOR_DOWN;
			if (loaded === "missing") return NOT_FOUND;
			if (loaded.state.status !== "locked")
				return {
					ok: false,
					message: "Cette décision ne concerne que les demandes dont les frais ne peuvent plus être fixés.",
				};
			const record = loaded.record ?? EMPTY_QUOTE_RECORD;
			if (!(await writeRecord(session, id, { ...record, waived: { ...stampOf(session), reason } })))
				return SALEOR_DOWN;
			audit("orders.delivery.quote.waived", {
				userId: session.identity.id,
				orderNumber: loaded.order.number,
			});
			return { ok: true, message: "Décision enregistrée : la commande sera livrée sans frais de livraison." };
		});
	})();
}
