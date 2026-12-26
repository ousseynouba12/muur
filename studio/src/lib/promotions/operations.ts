import "server-only";

import { randomBytes } from "node:crypto";
import {
	StudioChannelPromotionSettingsDocument,
	StudioDiscountMetadataDocument,
	StudioDiscountPrivateMetadataDocument,
	StudioPromotionCreateDocument,
	StudioPromotionDeleteDocument,
	StudioPromotionRuleUpdateDocument,
	StudioPromotionUpdateDocument,
	StudioVoucherChannelListingDocument,
	StudioVoucherCodesDeleteDocument,
	StudioVoucherCreateDocument,
	StudioVoucherDeleteDocument,
	StudioVoucherDocument,
	StudioVoucherUpdateDocument,
	type VoucherInput,
} from "@studio/gql/graphql";
import type { StaffSession } from "@studio/lib/auth/session";
import { audit } from "@studio/lib/audit";
import { currencyDigits } from "@studio/lib/orders/money";
import { onceForRequest, withLock } from "@studio/lib/orders/lock";
import { autoOfferCode, offerCodeSecret, promoCodeHash } from "@/lib/promotions/auto-offer-code";
import {
	AUTO_OFFERS_METADATA_KEY,
	FREE_DELIVERY_CODES_METADATA_KEY,
	type AutoOfferDescriptor,
} from "@/lib/promotions/auto-offers";
import {
	CHANNEL_KEY,
	DRAFT_KEY,
	KIND_KEY,
	ENDED_KEY,
	OFFER_KEY,
	TARGET_KEY,
	cataloguePredicate,
	validateArticles,
	validateCode,
	validateOffer,
	type ArticlesInput,
	type ArticlesValues,
	type CodeInput,
	type CodeValues,
	type Errors,
	type OfferInput,
	type OfferValues,
	type PromotionKind,
	type Target,
} from "./rules";
import { readPromotion, readPromotions, type PromotionView, type PromotionsData } from "./service";

export type PromotionActionResult =
	| { ok: true; message: string; id?: string; kind?: PromotionKind }
	| { ok: false; message: string; fieldErrors?: Errors };

const DENIED: PromotionActionResult = {
	ok: false,
	message: "Seule la propriétaire peut gérer les promotions.",
};
const SALEOR_DOWN: PromotionActionResult = {
	ok: false,
	message: "Le service est momentanément indisponible. Rien n'a été modifié ; réessayez.",
};
const UNCERTAIN: PromotionActionResult = {
	ok: false,
	message: "L'opération n'a pas été confirmée. Rechargez la page pour vérifier avant de réessayer.",
};
const NOT_FOUND: PromotionActionResult = { ok: false, message: "Promotion introuvable." };
const INVALID: PromotionActionResult = { ok: false, message: "Vérifiez les champs signalés." };

type MutationError = { field?: string | null; code?: string | null; message?: string | null };
const firstError = (errors: readonly MutationError[] | null | undefined) => errors?.[0] ?? null;

/** Saleor's messages are English and technical: known codes only, never the raw text. */
function refusal(error: MutationError, fallback: string): PromotionActionResult {
	const byCode: Record<string, PromotionActionResult> = {
		UNIQUE: {
			ok: false,
			message: "Ce code existe déjà sur une autre promotion.",
			fieldErrors: { codes: "Code déjà utilisé." },
		},
		DUPLICATED_INPUT_ITEM: {
			ok: false,
			message: "Un code est saisi deux fois.",
			fieldErrors: { codes: "Code en double." },
		},
	};
	return byCode[error.code ?? ""] ?? { ok: false, message: fallback };
}

function guard(session: StaffSession): PromotionActionResult | null {
	const allowed = session.can("promotions.manage");
	if (allowed.allowed) return null;
	audit("promotions.rejected", { userId: session.identity.id, reason: allowed.reason });
	return DENIED;
}

const newOfferKey = () => randomBytes(10).toString("hex");

/**
 * Re-publishes what the storefront reads from the channel's public metadata: automatic offers
 * (non-secret descriptors) that are live or scheduled, and the SHA-256 of live or scheduled
 * « Livraison offerte » codes. Called after every voucher change.
 */
async function publishStorefrontSettings(session: StaffSession): Promise<boolean> {
	const all = await readPromotions(session);
	if (all.status !== "ok") return false;
	const relevant = (item: PromotionView) => item.status === "en-cours" || item.status === "programmee";
	const offers: AutoOfferDescriptor[] = all.data.items
		.filter((item) => item.kind === "panier" && relevant(item) && item.offerKey)
		.map((item) => ({
			key: item.offerKey!,
			name: item.name,
			startsAt: item.startDate,
			endsAt: item.endDate,
		}));
	const freeDelivery = all.data.items
		.filter((item) => item.kind === "code" && item.scope === "livraison" && relevant(item))
		.flatMap((item) => item.codes.map((code) => promoCodeHash(code.code)));
	const current = await session.saleor(StudioChannelPromotionSettingsDocument, {
		variables: { channel: all.data.channelSlug },
	});
	if (!current.ok || !current.data.channel) return false;
	const result = await session.saleor(StudioDiscountMetadataDocument, {
		variables: {
			id: current.data.channel.id,
			input: [
				{ key: AUTO_OFFERS_METADATA_KEY, value: JSON.stringify(offers) },
				{ key: FREE_DELIVERY_CODES_METADATA_KEY, value: JSON.stringify([...new Set(freeDelivery)]) },
			],
		},
	});
	const ok = result.ok && (result.data.updateMetadata?.errors.length ?? 0) === 0;
	if (ok) audit("promotions.published", { userId: session.identity.id, offers: offers.length });
	return ok;
}

async function context(session: StaffSession): Promise<PromotionsData | PromotionActionResult> {
	const all = await readPromotions(session);
	if (all.status === "forbidden") return DENIED;
	if (all.status !== "ok") return SALEOR_DOWN;
	return all.data;
}
const isResult = (value: unknown): value is PromotionActionResult =>
	typeof value === "object" && value !== null && "ok" in value && "message" in value;

// ---------------------------------------------------------------------------
// Create
// ---------------------------------------------------------------------------

export type CreateInput =
	| { kind: "articles"; input: ArticlesInput }
	| { kind: "code"; input: CodeInput }
	| { kind: "panier"; input: OfferInput };

export function createPromotion(
	session: StaffSession,
	request: CreateInput,
	activate: boolean,
	requestId: string | null,
): Promise<PromotionActionResult> {
	const denied = guard(session);
	if (denied) return Promise.resolve(denied);
	return onceForRequest(requestId, async () => {
		const data = await context(session);
		if (isResult(data)) return data;
		const digits = currencyDigits(data.currency);
		const now = new Date();
		if (request.kind === "articles") {
			const checked = validateArticles(request.input, digits, now);
			if (!checked.ok) return { ...INVALID, fieldErrors: checked.errors };
			return createArticles(session, data, checked.value, activate);
		}
		if (request.kind === "code") {
			const checked = validateCode(request.input, digits, now);
			if (!checked.ok) return { ...INVALID, fieldErrors: checked.errors };
			return createVoucher(session, data, { kind: "code", values: checked.value }, activate);
		}
		const checked = validateOffer(request.input, digits, now);
		if (!checked.ok) return { ...INVALID, fieldErrors: checked.errors };
		if (!offerCodeSecret())
			return {
				ok: false,
				message:
					"Les offres sur le panier ne sont pas configurées sur ce serveur (secret partagé manquant). Rien n'a été créé.",
			};
		return createVoucher(session, data, { kind: "panier", values: checked.value }, activate);
	});
}

async function createArticles(
	session: StaffSession,
	data: PromotionsData,
	values: ArticlesValues,
	activate: boolean,
): Promise<PromotionActionResult> {
	const created = await session.saleor(StudioPromotionCreateDocument, {
		variables: {
			input: {
				name: values.name,
				type: "CATALOGUE",
				startDate: values.startDate,
				endDate: values.endDate,
				rules: [
					{
						name: values.name,
						channels: activate ? [data.channelId] : [],
						rewardValueType: values.valueType,
						rewardValue: values.value,
						cataloguePredicate: cataloguePredicate(values.target, data.guard.safeCategoryIds),
					},
				],
			},
		},
	});
	if (!created.ok) return UNCERTAIN;
	const error = firstError(created.data.promotionCreate?.errors);
	const id = created.data.promotionCreate?.promotion?.id;
	if (error || !id) return refusal(error ?? {}, "La promotion a été refusée.");
	const tagged = await session.saleor(StudioDiscountMetadataDocument, {
		variables: {
			id,
			input: [
				{ key: CHANNEL_KEY, value: data.channelSlug },
				{ key: KIND_KEY, value: "articles" },
				{ key: TARGET_KEY, value: JSON.stringify(values.target) },
			],
		},
	});
	if (!tagged.ok || (tagged.data.updateMetadata?.errors.length ?? 0) > 0) {
		// Without its tag Studio could not list it: removed rather than left invisible.
		await session.saleor(StudioPromotionDeleteDocument, { variables: { id } });
		return SALEOR_DOWN;
	}
	audit("promotions.created", { userId: session.identity.id, kind: "articles", activate });
	return {
		ok: true,
		id,
		kind: "articles",
		message: activate ? "Promotion enregistrée et programmée." : "Brouillon enregistré.",
	};
}

type VoucherSpec = { kind: "code"; values: CodeValues } | { kind: "panier"; values: OfferValues };

function voucherInput(spec: VoucherSpec, codes: string[] | null): VoucherInput {
	if (spec.kind === "panier") {
		const v = spec.values;
		return {
			name: v.name,
			type: "ENTIRE_ORDER",
			discountValueType: v.valueType,
			startDate: v.startDate,
			endDate: v.endDate,
			usageLimit: v.usageLimit,
			applyOncePerCustomer: false,
			singleUse: false,
			...(codes ? { addCodes: codes } : {}),
		};
	}
	const v = spec.values;
	const target = (t: Target | null) =>
		!t
			? {}
			: t.kind === "categories"
				? { categories: t.ids }
				: t.kind === "collections"
					? { collections: t.ids }
					: { products: t.ids };
	return {
		name: v.name,
		type: v.scope === "livraison" ? "SHIPPING" : v.scope === "articles" ? "SPECIFIC_PRODUCT" : "ENTIRE_ORDER",
		discountValueType: v.valueType,
		startDate: v.startDate,
		endDate: v.endDate,
		usageLimit: v.usageLimit,
		applyOncePerCustomer: v.oncePerCustomer,
		singleUse: v.singleUse,
		minCheckoutItemsQuantity: v.minItems ?? 0,
		...(codes ? { addCodes: codes } : {}),
		...(v.scope === "articles" ? target(v.target) : {}),
	};
}

const listingOf = (spec: VoucherSpec, channelId: string) => ({
	channelId,
	discountValue: spec.values.value,
	...(spec.values.minSpent !== null && spec.values.minSpent !== undefined
		? { minAmountSpent: spec.values.minSpent }
		: {}),
});

async function createVoucher(
	session: StaffSession,
	data: PromotionsData,
	spec: VoucherSpec,
	activate: boolean,
): Promise<PromotionActionResult> {
	const offerKey = spec.kind === "panier" ? newOfferKey() : null;
	const secret = offerCodeSecret();
	const codes =
		spec.kind === "panier" ? [autoOfferCode(secret!, data.channelSlug, offerKey!)] : spec.values.codes;
	const created = await session.saleor(StudioVoucherCreateDocument, {
		variables: { input: voucherInput(spec, codes) },
	});
	if (!created.ok) return UNCERTAIN;
	const error = firstError(created.data.voucherCreate?.errors);
	const id = created.data.voucherCreate?.voucher?.id;
	if (error || !id) return refusal(error ?? {}, "La promotion a été refusée.");
	const tagged = await session.saleor(StudioDiscountMetadataDocument, {
		variables: {
			id,
			input: [
				{ key: CHANNEL_KEY, value: data.channelSlug },
				{ key: KIND_KEY, value: spec.kind },
				...(offerKey ? [{ key: OFFER_KEY, value: offerKey }] : []),
			],
		},
	});
	if (!tagged.ok || (tagged.data.updateMetadata?.errors.length ?? 0) > 0) {
		await session.saleor(StudioVoucherDeleteDocument, { variables: { id } });
		return SALEOR_DOWN;
	}
	const placed = activate
		? await session.saleor(StudioVoucherChannelListingDocument, {
				variables: { id, input: { addChannels: [listingOf(spec, data.channelId)] } },
			})
		: await session.saleor(StudioDiscountPrivateMetadataDocument, {
				variables: {
					id,
					input: [
						{
							key: DRAFT_KEY,
							value: JSON.stringify({ value: spec.values.value, minSpent: spec.values.minSpent }),
						},
					],
				},
			});
	const placedErrors = !placed.ok
		? null
		: "voucherChannelListingUpdate" in placed.data
			? placed.data.voucherChannelListingUpdate?.errors
			: "updatePrivateMetadata" in placed.data
				? placed.data.updatePrivateMetadata?.errors
				: null;
	if (!placed.ok || (placedErrors?.length ?? 0) > 0) {
		await session.saleor(StudioVoucherDeleteDocument, { variables: { id } });
		return placed.ok ? refusal(firstError(placedErrors) ?? {}, "La promotion a été refusée.") : SALEOR_DOWN;
	}
	if (activate && !(await publishStorefrontSettings(session)))
		return {
			ok: false,
			message:
				"La promotion est enregistrée, mais la boutique n'a pas encore été mise à jour. Rechargez la page : la mise à jour est refaite à chaque action.",
		};
	audit("promotions.created", { userId: session.identity.id, kind: spec.kind, activate });
	return {
		ok: true,
		id,
		kind: spec.kind,
		message: activate ? "Promotion enregistrée et programmée." : "Brouillon enregistré.",
	};
}

// ---------------------------------------------------------------------------
// Update, activate, end, duplicate, delete
// ---------------------------------------------------------------------------

type Loaded = { item: PromotionView; data: PromotionsData };

async function load(
	session: StaffSession,
	kind: PromotionKind,
	id: string,
): Promise<Loaded | PromotionActionResult> {
	const found = await readPromotion(session, kind, id);
	if (found.status === "forbidden") return DENIED;
	if (found.status !== "ok") return SALEOR_DOWN;
	return found.data ?? NOT_FOUND;
}

function onPromotion(
	session: StaffSession,
	kind: PromotionKind,
	id: string,
	requestId: string | null,
	run: (loaded: Loaded) => Promise<PromotionActionResult>,
): Promise<PromotionActionResult> {
	const denied = guard(session);
	if (denied) return Promise.resolve(denied);
	return onceForRequest(requestId, () =>
		withLock(`promotion:${id}`, async () => {
			const loaded = await load(session, kind, id);
			return isResult(loaded) ? loaded : run(loaded);
		}),
	);
}

export type UpdateInput =
	| { kind: "articles"; input: ArticlesInput }
	| { kind: "code"; input: CodeInput }
	| { kind: "panier"; input: OfferInput };

/**
 * A draft or a scheduled promotion can change entirely; once live (or ended), only its name, its
 * end date and its use limit (codes and offers): past orders keep their amounts either way (Saleor
 * stores each order's discount), and anything else means ending it and duplicating it.
 */
export function updatePromotion(
	session: StaffSession,
	id: string,
	request: UpdateInput,
	requestId: string | null,
): Promise<PromotionActionResult> {
	return onPromotion(session, request.kind, id, requestId, async ({ item, data }) => {
		const digits = currencyDigits(data.currency);
		const now = new Date();
		const fullEdit = item.status === "brouillon" || item.status === "programmee";
		if (request.kind === "articles") {
			const checked = validateArticles(request.input, digits, now);
			if (!checked.ok) return { ...INVALID, fieldErrors: checked.errors };
			const v = checked.value;
			if (!fullEdit && v.endDate && Date.parse(v.endDate) <= now.getTime() + 60_000)
				return {
					...INVALID,
					fieldErrors: { endsAt: "Pour terminer la promotion maintenant, utilisez « Terminer maintenant »." },
				};
			const updated = await session.saleor(StudioPromotionUpdateDocument, {
				variables: {
					id,
					input: fullEdit
						? { name: v.name, startDate: v.startDate, endDate: v.endDate }
						: { name: v.name, endDate: v.endDate },
				},
			});
			if (!updated.ok) return UNCERTAIN;
			const error = firstError(updated.data.promotionUpdate?.errors);
			if (error) return refusal(error, "La modification a été refusée.");
			if (fullEdit && item.ruleId) {
				const rule = await session.saleor(StudioPromotionRuleUpdateDocument, {
					variables: {
						id: item.ruleId,
						input: {
							name: v.name,
							rewardValueType: v.valueType,
							rewardValue: v.value,
							cataloguePredicate: cataloguePredicate(v.target, data.guard.safeCategoryIds),
						},
					},
				});
				if (!rule.ok) return UNCERTAIN;
				const ruleError = firstError(rule.data.promotionRuleUpdate?.errors);
				if (ruleError) return refusal(ruleError, "La modification a été refusée.");
				const stored = await session.saleor(StudioDiscountMetadataDocument, {
					variables: { id, input: [{ key: TARGET_KEY, value: JSON.stringify(v.target) }] },
				});
				if (!stored.ok) return UNCERTAIN;
			}
		} else {
			const spec: VoucherSpec | PromotionActionResult =
				request.kind === "code"
					? (() => {
							const checked = validateCode(request.input, digits, now);
							return checked.ok
								? { kind: "code" as const, values: checked.value }
								: { ...INVALID, fieldErrors: checked.errors };
						})()
					: (() => {
							const checked = validateOffer(request.input, digits, now);
							return checked.ok
								? { kind: "panier" as const, values: checked.value }
								: { ...INVALID, fieldErrors: checked.errors };
						})();
			if (isResult(spec)) return spec;
			const input: VoucherInput = fullEdit
				? (() => {
						const full = voucherInput(spec, null);
						// The articles a code applies to are fixed at creation (duplicate to change them).
						delete full.categories;
						delete full.collections;
						delete full.products;
						delete full.type;
						return full;
					})()
				: { name: spec.values.name, endDate: spec.values.endDate, usageLimit: spec.values.usageLimit };
			const updated = await session.saleor(StudioVoucherUpdateDocument, { variables: { id, input } });
			if (!updated.ok) return UNCERTAIN;
			const error = firstError(updated.data.voucherUpdate?.errors);
			if (error) return refusal(error, "La modification a été refusée.");
			if (fullEdit) {
				const valuesWritten =
					item.status === "brouillon"
						? await session.saleor(StudioDiscountPrivateMetadataDocument, {
								variables: {
									id,
									input: [
										{
											key: DRAFT_KEY,
											value: JSON.stringify({ value: spec.values.value, minSpent: spec.values.minSpent }),
										},
									],
								},
							})
						: await session.saleor(StudioVoucherChannelListingDocument, {
								variables: { id, input: { addChannels: [listingOf(spec, data.channelId)] } },
							});
				if (!valuesWritten.ok) return UNCERTAIN;
				// Codes of a draft: the new list replaces the old one.
				if (spec.kind === "code" && item.status === "brouillon") {
					const replaced = await replaceDraftCodes(session, data, id, spec.values.codes);
					if (replaced) return replaced;
				}
			}
			if (!(await publishStorefrontSettings(session))) return { ok: false, message: PUBLISH_PENDING };
		}
		audit("promotions.updated", { userId: session.identity.id, kind: request.kind, full: fullEdit });
		return {
			ok: true,
			message: fullEdit ? "Promotion modifiée." : "Nom, fin ou limite d'utilisation modifiés.",
		};
	});
}

const PUBLISH_PENDING =
	"La promotion est enregistrée, mais la boutique n'a pas encore été mise à jour. Rechargez la page : la mise à jour est refaite à chaque action.";

async function replaceDraftCodes(
	session: StaffSession,
	data: PromotionsData,
	id: string,
	codes: string[],
): Promise<PromotionActionResult | null> {
	const fresh = await session.saleor(StudioVoucherDocument, { variables: { id, channel: data.channelSlug } });
	if (!fresh.ok || !fresh.data.voucher) return SALEOR_DOWN;
	const existing = (fresh.data.voucher.codes?.edges ?? []).map((edge) => edge.node);
	const toAdd = codes.filter((code) => !existing.some((node) => node.code === code));
	const toRemove = existing.filter((node) => !codes.includes(node.code ?? "")).map((node) => node.id);
	if (toAdd.length) {
		const added = await session.saleor(StudioVoucherUpdateDocument, {
			variables: { id, input: { addCodes: toAdd } },
		});
		if (!added.ok) return UNCERTAIN;
		const error = firstError(added.data.voucherUpdate?.errors);
		if (error) return refusal(error, "Les codes ont été refusés.");
	}
	if (toRemove.length) {
		const removed = await session.saleor(StudioVoucherCodesDeleteDocument, { variables: { ids: toRemove } });
		if (!removed.ok || (removed.data.voucherCodeBulkDelete?.errors.length ?? 0) > 0) return UNCERTAIN;
	}
	return null;
}

/** Draft → programmed (or live at once if its start has passed). */
export function activatePromotion(
	session: StaffSession,
	kind: PromotionKind,
	id: string,
	requestId: string | null,
): Promise<PromotionActionResult> {
	return onPromotion(session, kind, id, requestId, async ({ item, data }) => {
		if (item.status !== "brouillon") return { ok: true, message: "Cette promotion est déjà programmée." };
		if (kind === "articles") {
			if (!item.ruleId) return SALEOR_DOWN;
			const rule = await session.saleor(StudioPromotionRuleUpdateDocument, {
				variables: { id: item.ruleId, input: { addChannels: [data.channelId] } },
			});
			if (!rule.ok) return UNCERTAIN;
			const error = firstError(rule.data.promotionRuleUpdate?.errors);
			if (error) return refusal(error, "L'activation a été refusée.");
		} else {
			if (kind === "panier" && !offerCodeSecret())
				return { ok: false, message: "Les offres sur le panier ne sont pas configurées sur ce serveur." };
			const listing = await session.saleor(StudioVoucherChannelListingDocument, {
				variables: {
					id,
					input: {
						addChannels: [
							{
								channelId: data.channelId,
								discountValue: item.scope === "livraison" ? 100 : item.value,
								...(item.minSpent !== null ? { minAmountSpent: item.minSpent } : {}),
							},
						],
					},
				},
			});
			if (!listing.ok) return UNCERTAIN;
			const error = firstError(listing.data.voucherChannelListingUpdate?.errors);
			if (error) return refusal(error, "L'activation a été refusée.");
			if (!(await publishStorefrontSettings(session))) return { ok: false, message: PUBLISH_PENDING };
		}
		audit("promotions.activated", { userId: session.identity.id, kind });
		const starts = item.startDate ? Date.parse(item.startDate) > Date.now() : false;
		return { ok: true, message: starts ? "Promotion programmée." : "Promotion en cours." };
	});
}

/**
 * Live: ends now (end date = now). Scheduled: back to draft (never started). Orders already placed
 * keep their discount; carts drop it at their next update and before ordering.
 */
export function terminatePromotion(
	session: StaffSession,
	kind: PromotionKind,
	id: string,
	requestId: string | null,
): Promise<PromotionActionResult> {
	return onPromotion(session, kind, id, requestId, async ({ item, data }) => {
		if (item.status === "terminee" || item.status === "brouillon")
			return { ok: true, message: "Cette promotion n'est pas en cours : rien à terminer." };
		const now = new Date().toISOString();
		if (item.status === "programmee") {
			if (kind === "articles") {
				if (!item.ruleId) return SALEOR_DOWN;
				const rule = await session.saleor(StudioPromotionRuleUpdateDocument, {
					variables: { id: item.ruleId, input: { removeChannels: [data.channelId] } },
				});
				if (!rule.ok || (rule.data.promotionRuleUpdate?.errors.length ?? 0) > 0) return UNCERTAIN;
			} else {
				const kept = await session.saleor(StudioDiscountPrivateMetadataDocument, {
					variables: {
						id,
						input: [
							{ key: DRAFT_KEY, value: JSON.stringify({ value: item.value, minSpent: item.minSpent }) },
						],
					},
				});
				if (!kept.ok) return UNCERTAIN;
				const listing = await session.saleor(StudioVoucherChannelListingDocument, {
					variables: { id, input: { removeChannels: [data.channelId] } },
				});
				if (!listing.ok || (listing.data.voucherChannelListingUpdate?.errors.length ?? 0) > 0)
					return UNCERTAIN;
			}
		} else if (kind === "articles") {
			const ended = await endCatalogueNow(session, data, item, id, now);
			if (ended) return ended;
		} else {
			const updated = await session.saleor(StudioVoucherUpdateDocument, {
				variables: { id, input: { endDate: now } },
			});
			if (!updated.ok || (updated.data.voucherUpdate?.errors.length ?? 0) > 0) return UNCERTAIN;
		}
		if (kind !== "articles" && !(await publishStorefrontSettings(session)))
			return { ok: false, message: PUBLISH_PENDING };
		audit("promotions.terminated", { userId: session.identity.id, kind, from: item.status });
		return {
			ok: true,
			message:
				item.status === "programmee"
					? "Programmation annulée : la promotion est redevenue un brouillon."
					: "Promotion terminée. Les commandes déjà passées gardent leur réduction.",
		};
	});
}

/**
 * Ends a live catalogue promotion now. Saleor 3.23 leaves discounted prices in place when only the
 * end date is moved to now (its toggle task never sees the promotion as ending), so: record the
 * end, detach the rule from the channel (Saleor recalculates the prices at once), then date it.
 */
async function endCatalogueNow(
	session: StaffSession,
	data: PromotionsData,
	item: PromotionView,
	id: string,
	now: string,
): Promise<PromotionActionResult | null> {
	if (!item.ruleId) return SALEOR_DOWN;
	const flagged = await session.saleor(StudioDiscountMetadataDocument, {
		variables: { id, input: [{ key: ENDED_KEY, value: now }] },
	});
	if (!flagged.ok || (flagged.data.updateMetadata?.errors.length ?? 0) > 0) return UNCERTAIN;
	const rule = await session.saleor(StudioPromotionRuleUpdateDocument, {
		variables: { id: item.ruleId, input: { removeChannels: [data.channelId] } },
	});
	if (!rule.ok || (rule.data.promotionRuleUpdate?.errors.length ?? 0) > 0) return UNCERTAIN;
	const dated = await session.saleor(StudioPromotionUpdateDocument, {
		variables: { id, input: { endDate: now } },
	});
	if (!dated.ok || (dated.data.promotionUpdate?.errors.length ?? 0) > 0) return UNCERTAIN;
	return null;
}

/** A draft copy: same settings, « (copie) », new codes for a code promo, a new hidden code for an offer. */
export function duplicatePromotion(
	session: StaffSession,
	kind: PromotionKind,
	id: string,
	requestId: string | null,
): Promise<PromotionActionResult> {
	return onPromotion(session, kind, id, requestId, async ({ item, data }) => {
		const name = `${item.name} (copie)`.slice(0, 80);
		const startDate = new Date().toISOString();
		let result: PromotionActionResult;
		if (kind === "articles") {
			result = await createArticles(
				session,
				data,
				{
					name,
					valueType: item.valueType,
					value: item.value,
					target: item.target ?? { kind: "tout", ids: [] },
					startDate,
					endDate: null,
				},
				false,
			);
		} else if (kind === "code") {
			const suffix = randomBytes(2).toString("hex").toUpperCase();
			result = await createVoucher(
				session,
				data,
				{
					kind: "code",
					values: {
						name,
						scope: item.scope ?? "commande",
						valueType: item.valueType,
						value: item.value,
						codes: item.codes.map((code) => `${code.code}-${suffix}`.slice(0, 30)),
						minSpent: item.minSpent,
						minItems: item.minItems,
						usageLimit: item.usageLimit,
						oncePerCustomer: item.oncePerCustomer,
						singleUse: item.singleUse,
						target: item.target,
						startDate,
						endDate: null,
					},
				},
				false,
			);
		} else {
			if (!offerCodeSecret())
				return { ok: false, message: "Les offres sur le panier ne sont pas configurées sur ce serveur." };
			result = await createVoucher(
				session,
				data,
				{
					kind: "panier",
					values: {
						name,
						valueType: item.valueType,
						value: item.value,
						minSpent: item.minSpent ?? 0,
						usageLimit: item.usageLimit,
						startDate,
						endDate: null,
					},
				},
				false,
			);
		}
		if (result.ok) {
			audit("promotions.duplicated", { userId: session.identity.id, kind });
			return { ...result, message: "Copie enregistrée en brouillon : vérifiez-la, puis programmez-la." };
		}
		return result;
	});
}

/** Only a draft can be deleted (nothing was ever applied with it). */
export function deletePromotion(
	session: StaffSession,
	kind: PromotionKind,
	id: string,
	requestId: string | null,
): Promise<PromotionActionResult> {
	return onPromotion(session, kind, id, requestId, async ({ item }) => {
		if (item.status !== "brouillon")
			return { ok: false, message: "Seul un brouillon peut être supprimé. Terminez plutôt la promotion." };
		const removed =
			kind === "articles"
				? await session.saleor(StudioPromotionDeleteDocument, { variables: { id } })
				: await session.saleor(StudioVoucherDeleteDocument, { variables: { id } });
		if (!removed.ok) return UNCERTAIN;
		const errors =
			"promotionDelete" in removed.data
				? removed.data.promotionDelete?.errors
				: "voucherDelete" in removed.data
					? removed.data.voucherDelete?.errors
					: null;
		if ((errors?.length ?? 0) > 0) return { ok: false, message: "La suppression a été refusée." };
		audit("promotions.deleted", { userId: session.identity.id, kind });
		return { ok: true, message: "Brouillon supprimé." };
	});
}
