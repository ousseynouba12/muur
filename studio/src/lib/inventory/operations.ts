import "server-only";

import { StudioLowStockThresholdUpdateDocument, StudioStockWriteDocument } from "@studio/gql/graphql";
import type { StaffSession } from "@studio/lib/auth/session";
import { audit } from "@studio/lib/audit";
import { SALEOR_ID } from "@studio/lib/catalogue/ids";
import { withLock } from "@studio/lib/orders/lock";
import { readStoreChannel } from "@studio/lib/services/channel";
import { readProductStock, readVariantStock, type VariantStock } from "@studio/lib/services/inventory";
import {
	ADJUSTMENT_TYPES,
	appendHistory,
	checkThreshold,
	hasOperation,
	MAX_QUANTITY,
	OPERATION_ID,
	planAdjustment,
	STOCK_HISTORY_KEY,
	describePending,
	parsePending,
	STOCK_PENDING_KEY,
	VERIFY_AFTER_MS,
	type CurrentStock,
	type HistoryEntry,
	type PendingAdjustment,
} from "./rules";

export type StockSnapshot = CurrentStock & { warehouseId: string; warehouseName: string };

export type AdjustResult =
	| { ok: true; message: string; current: StockSnapshot; replayed?: boolean }
	| {
			ok: false;
			message: string;
			field?: string;
			/** Saleor's stock changed since the dialog opened: the new values, to confirm again. */
			stale?: boolean;
			/** The physical count is below what orders hold: guide to the orders. */
			conflict?: boolean;
			/** Saleor did not answer: the variant is blocked until checked (never retried blindly). */
			uncertain?: boolean;
			/** An earlier adjustment has an unknown outcome: the merchant must check the stock. */
			reconcile?: { pending: PendingAdjustment; description: string; canConfirmAt: string };
			current?: StockSnapshot;
	  };

const SALEOR_DOWN = {
	ok: false as const,
	message: "Saleor n'a pas pu répondre. Rien n'a été modifié ; réessayez.",
};
const FORBIDDEN = { ok: false as const, message: "Votre compte n'a pas accès aux stocks." };
const NOT_FOUND = { ok: false as const, message: "Déclinaison introuvable dans cette boutique." };
const UNCERTAIN =
	"Saleor n'a pas confirmé l'enregistrement et la modification n'apparaît pas pour l'instant : elle peut encore être en cours. Ne la refaites pas. La déclinaison est marquée « À vérifier » : dans une minute, comparez le stock affiché au stock réel, puis confirmez la vérification.";

function reconcileInfo(pending: PendingAdjustment) {
	return {
		pending,
		description: describePending(pending),
		canConfirmAt: new Date(Date.parse(pending.at) + VERIFY_AFTER_MS).toISOString(),
	};
}

function reconcileResult(pending: PendingAdjustment, current: StockSnapshot): AdjustResult {
	return { ok: false, message: RECONCILE, current, reconcile: reconcileInfo(pending) };
}

const staffName = (session: StaffSession) =>
	`${session.identity.firstName} ${session.identity.lastName}`.trim() || session.identity.email;

/**
 * The warehouse an adjustment applies to: the store channel's only warehouse, or the one the
 * merchant chose when the channel has several. Never an arbitrary pick.
 */
function resolveWarehouse(
	stock: VariantStock,
	requested: unknown,
): { ok: true; id: string; name: string } | { ok: false; message: string; field: string } {
	const warehouses = stock.channel.warehouses;
	if (warehouses.length === 0)
		return { ok: false, field: "warehouse", message: "Aucun entrepôt n'est rattaché à la boutique." };
	if (warehouses.length === 1) return { ok: true, id: warehouses[0]!.id, name: warehouses[0]!.name };
	const chosen = warehouses.find((warehouse) => warehouse.id === requested);
	return chosen
		? { ok: true, id: chosen.id, name: chosen.name }
		: { ok: false, field: "warehouse", message: "Choisissez l'entrepôt concerné." };
}

function snapshot(stock: VariantStock, warehouse: { id: string; name: string }): StockSnapshot {
	const line = stock.lines.find((entry) => entry.warehouseId === warehouse.id);
	return {
		warehouseId: warehouse.id,
		warehouseName: warehouse.name,
		quantity: line?.quantity ?? 0,
		allocated: line?.allocated ?? 0,
		reserved: line?.reserved ?? 0,
	};
}

const sameStock = (a: unknown, b: CurrentStock) => {
	const seen = (a ?? {}) as Record<string, unknown>;
	return seen.quantity === b.quantity && seen.allocated === b.allocated && seen.reserved === b.reserved;
};

/** The Saleor write: stock (create or update the line) and history in one transaction. */
function writeInput(stock: VariantStock, warehouseId: string, quantity: number, entry: HistoryEntry) {
	const line = stock.lines.find((entry_) => entry_.warehouseId === warehouseId);
	return {
		id: stock.variant.id,
		stocks: line
			? { update: [{ stock: line.stockId, quantity }] }
			: { create: [{ warehouse: warehouseId, quantity }] },
		privateMetadata: [
			{ key: STOCK_HISTORY_KEY, value: appendHistory(stock.variant.history, entry) },
			// Clears the « outcome unknown » marker in the same transaction as the stock.
			{ key: STOCK_PENDING_KEY, value: "" },
		],
	};
}

function pendingFor(entry: HistoryEntry): PendingAdjustment {
	return {
		v: 1,
		id: entry.id,
		at: entry.at,
		type: entry.type === "initial" ? "correction" : entry.type,
		warehouseId: entry.warehouse.id,
		before: entry.before,
		after: entry.after,
		staff: entry.staff.name,
	};
}

/**
 * Marks variants « outcome unknown » in Saleor BEFORE their stock write. The marker survives a
 * lost answer, a Studio restart or another Studio instance, and blocks further adjustments of
 * the variant until the merchant checks it. Returns false when it could not be confirmed.
 */
async function markPending(
	session: StaffSession,
	productId: string,
	rows: { variantId: string; pending: PendingAdjustment }[],
): Promise<boolean> {
	const result = await session.saleor(StudioStockWriteDocument, {
		variables: {
			product: productId,
			variants: rows.map((row) => ({
				id: row.variantId,
				privateMetadata: [{ key: STOCK_PENDING_KEY, value: JSON.stringify(row.pending) }],
			})),
			errorPolicy: "REJECT_EVERYTHING",
		},
	});
	const data = result.ok ? result.data.productVariantBulkUpdate : null;
	return Boolean(data && data.errors.length === 0 && data.count === rows.length);
}

/** Removes markers of writes Saleor definitely refused (nothing was applied). Best effort. */
async function clearPending(session: StaffSession, productId: string, variantIds: readonly string[]) {
	if (variantIds.length === 0) return;
	await session.saleor(StudioStockWriteDocument, {
		variables: {
			product: productId,
			variants: variantIds.map((id) => ({ id, privateMetadata: [{ key: STOCK_PENDING_KEY, value: "" }] })),
			errorPolicy: "REJECT_EVERYTHING",
		},
	});
}

const RECONCILE =
	"Un ajustement précédent de cette déclinaison n'a pas été confirmé par Saleor : son résultat est incertain. Pour éviter un double comptage, le Studio bloque la déclinaison jusqu'à ce que vous ayez vérifié le stock réel.";

/* ---------------------------------------------------------------- one variant */

/**
 * « Ajuster le stock »: réapprovisionnement (+), sortie (−) or correction (= counted).
 *
 * Inside the variant's lock: re-read Saleor; an operation id already in the history means
 * this adjustment was applied (replay, or a retry after a lost answer) and nothing is written
 * again; the stock the merchant saw must still be Saleor's, otherwise the new values are
 * returned for confirmation; then quantity and history are written in one transaction.
 */
export async function adjustStock(session: StaffSession, raw: unknown): Promise<AdjustResult> {
	const input = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
	const variantId = typeof input.variantId === "string" ? input.variantId : "";
	const operationId = typeof input.operationId === "string" ? input.operationId : "";
	if (!SALEOR_ID.test(variantId)) return NOT_FOUND;
	if (!OPERATION_ID.test(operationId)) return { ok: false, message: "Rechargez la page puis réessayez." };

	return withLock(`stock:${variantId}`, async () => {
		const read = await readVariantStock(session, variantId);
		if (read.status === "forbidden") return FORBIDDEN;
		if (read.status !== "ok") return SALEOR_DOWN;
		const stock = read.data;
		if (!stock) return NOT_FOUND;
		const warehouse = resolveWarehouse(stock, input.warehouseId);
		if (!warehouse.ok) return { ok: false, message: warehouse.message, field: warehouse.field };
		const current = snapshot(stock, warehouse);
		if (hasOperation(stock.variant.history, operationId))
			return { ok: true, message: "Cet ajustement était déjà enregistré.", current, replayed: true };
		const blocked = parsePending(stock.variant.pending);
		if (blocked) return reconcileResult(blocked, current);
		if (!sameStock(input.expected, current)) {
			return {
				ok: false,
				stale: true,
				current,
				message:
					"Le stock a changé depuis l'ouverture de la fenêtre (commande, autre ajustement…). Vérifiez les nouvelles valeurs puis confirmez à nouveau.",
			};
		}
		const plan = planAdjustment(
			{ type: input.type, quantity: input.quantity, reason: input.reason, note: input.note },
			current,
		);
		if (!plan.ok) {
			audit("inventory.action.rejected", { userId: session.identity.id, action: "adjust", variantId });
			return { ok: false, message: plan.message, field: plan.field, conflict: plan.conflict, current };
		}
		const entry: HistoryEntry = {
			v: 1,
			id: operationId,
			at: new Date().toISOString(),
			type: plan.plan.type,
			reason: plan.plan.reason,
			...(plan.plan.note ? { note: plan.plan.note } : {}),
			warehouse: { id: warehouse.id, name: warehouse.name },
			product: stock.variant.product.name,
			variant: stock.variant.name,
			before: plan.plan.before,
			after: plan.plan.after,
			staff: { id: session.identity.id, name: staffName(session) },
		};
		// 1. « Outcome unknown » marker, confirmed before any stock write.
		if (
			!(await markPending(session, stock.variant.product.id, [{ variantId, pending: pendingFor(entry) }]))
		) {
			const check = await readVariantStock(session, variantId);
			const marked = check.status === "ok" && parsePending(check.data?.variant.pending)?.id === operationId;
			if (!marked) return SALEOR_DOWN; // no marker, so no stock write either
		}
		// 2. Stock + history + marker removal, in one Saleor transaction.
		const result = await session.saleor(StudioStockWriteDocument, {
			variables: {
				product: stock.variant.product.id,
				variants: [writeInput(stock, warehouse.id, plan.plan.after, entry)],
				errorPolicy: "REJECT_EVERYTHING",
			},
		});
		const after = { ...current, quantity: plan.plan.after };
		if (!result.ok) {
			// No answer: the operation id is committed with the stock, so look for it. Its
			// absence proves nothing (Saleor may still be processing): the marker stays and
			// the variant waits for the merchant's check. Never written again automatically.
			const check = await readVariantStock(session, variantId);
			if (check.status === "ok" && check.data && hasOperation(check.data.variant.history, operationId)) {
				audit("inventory.stock.adjusted", { ...auditFields(session, entry, variantId), recovered: true });
				return { ok: true, message: successMessage(entry), current: snapshot(check.data, warehouse) };
			}
			audit("inventory.stock.uncertain", { userId: session.identity.id, variantId, operationId });
			return { ok: false, uncertain: true, message: UNCERTAIN, reconcile: reconcileInfo(pendingFor(entry)) };
		}
		const data = result.data.productVariantBulkUpdate;
		const failed = data?.errors.length || data?.results.some((row) => row.errors?.length);
		if (!data || failed || data.count !== 1) {
			await clearPending(session, stock.variant.product.id, [variantId]); // refused: nothing applied
			audit("inventory.action.failed", { userId: session.identity.id, action: "adjust", variantId });
			return {
				ok: false,
				message: "Saleor a refusé cet ajustement : rien n'a été modifié. Rechargez la page.",
			};
		}
		audit("inventory.stock.adjusted", auditFields(session, entry, variantId));
		return { ok: true, message: successMessage(entry), current: after };
	});
}

function auditFields(session: StaffSession, entry: HistoryEntry, variantId: string) {
	return {
		userId: session.identity.id,
		operationId: entry.id,
		variantId,
		warehouseId: entry.warehouse.id,
		type: entry.type,
		reason: entry.reason,
		before: entry.before,
		after: entry.after,
	};
}

function successMessage(entry: HistoryEntry): string {
	const difference = entry.after - entry.before;
	const units = Math.abs(difference);
	return `${ADJUSTMENT_TYPES[entry.type].label} enregistré : ${difference > 0 ? "+" : "−"}${units} unité${units > 1 ? "s" : ""} (stock physique ${entry.before} → ${entry.after}).`;
}

/* --------------------------------------------------------- bulk replenishment */

export type RestockLine = {
	variantId: string;
	/** a-verifier: outcome unknown (or an earlier one): checked by the merchant before anything else. */
	status: "ok" | "deja" | "echec" | "a-verifier";
	before?: number;
	after?: number;
	message?: string;
};

export type RestockResult =
	| { ok: true; message: string; lines: RestockLine[] }
	| { ok: false; message: string; lines?: RestockLine[]; field?: string; uncertain?: boolean };

/** Nested locks in a fixed order (no deadlock with one-variant adjustments). */
async function withLocks<T>(keys: readonly string[], run: () => Promise<T>): Promise<T> {
	const [head, ...rest] = [...keys].sort();
	if (!head) return run();
	return withLock(head, () => withLocks(rest, run));
}

/**
 * « Réapprovisionner »: received quantities added to each variant's stock (never replacing
 * it), in one Saleor bulk write where each variant row stands alone (REJECT_FAILED_ROWS).
 * Each row carries its own operation id (`<operation>-<variant number>`): a retry with the
 * same operation skips rows already applied, so a variant is never replenished twice.
 */
export async function bulkRestock(session: StaffSession, raw: unknown): Promise<RestockResult> {
	const input = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
	const productId = typeof input.productId === "string" ? input.productId : "";
	const operationId = typeof input.operationId === "string" ? input.operationId : "";
	if (!SALEOR_ID.test(productId)) return { ok: false, message: "Produit introuvable dans cette boutique." };
	if (!OPERATION_ID.test(operationId) || operationId.length > 50)
		return { ok: false, message: "Rechargez la page puis réessayez." };
	const reasons = ADJUSTMENT_TYPES.reappro.reasons;
	const reason = typeof input.reason === "string" ? input.reason : "";
	if (!(reason in reasons)) return { ok: false, field: "reason", message: "Choisissez un motif." };
	const note = typeof input.note === "string" ? input.note.replace(/\s+/g, " ").trim().slice(0, 200) : "";
	if (reason === "autre" && !note)
		return { ok: false, field: "note", message: "Précisez le motif en quelques mots." };
	const rows = Array.isArray(input.rows) ? input.rows : null;
	if (!rows || rows.length === 0 || rows.length > 200)
		return { ok: false, message: "Indiquez les quantités reçues." };
	const wanted = new Map<string, number>();
	for (const row of rows) {
		const entry = (row ?? {}) as Record<string, unknown>;
		const quantity = typeof entry.quantity === "number" ? entry.quantity : Number.NaN;
		if (
			typeof entry.variantId !== "string" ||
			!SALEOR_ID.test(entry.variantId) ||
			wanted.has(entry.variantId)
		)
			return { ok: false, message: "Sélection de déclinaisons invalide." };
		if (!Number.isInteger(quantity) || quantity < 0 || quantity > MAX_QUANTITY)
			return { ok: false, message: `Les quantités sont des nombres entiers entre 0 et ${MAX_QUANTITY}.` };
		if (quantity > 0) wanted.set(entry.variantId, quantity);
	}
	if (wanted.size === 0) return { ok: false, message: "Indiquez au moins une quantité reçue." };

	return withLocks(
		[...wanted.keys()].map((id) => `stock:${id}`),
		async () => {
			const read = await readProductStock(session, productId);
			if (read.status === "forbidden") return FORBIDDEN;
			if (read.status !== "ok") return SALEOR_DOWN;
			const product = read.data;
			if (!product) return { ok: false, message: "Produit introuvable dans cette boutique." };
			const first = product.variants[0];
			if (!first) return { ok: false, message: "Ce produit n'a aucune déclinaison." };
			const warehouse = resolveWarehouse(first, input.warehouseId);
			if (!warehouse.ok) return { ok: false, field: warehouse.field, message: warehouse.message };

			const lines: RestockLine[] = [];
			const pending: { stock: VariantStock; entry: HistoryEntry; after: number }[] = [];
			for (const [variantId, quantity] of wanted) {
				const stock = product.variants.find((variant) => variant.variantId === variantId);
				const rowOperation = `${operationId}-${atob(variantId).split(":")[1] ?? "0"}`;
				if (!stock) {
					lines.push({
						variantId,
						status: "echec",
						message: "Cette déclinaison n'appartient pas au produit.",
					});
					continue;
				}
				const current = snapshot(stock, warehouse);
				if (hasOperation(stock.variant.history, rowOperation)) {
					lines.push({ variantId, status: "deja", after: current.quantity, message: "Déjà enregistré." });
					continue;
				}
				if (parsePending(stock.variant.pending)) {
					lines.push({
						variantId,
						status: "a-verifier",
						before: current.quantity,
						message: "À vérifier avant tout nouvel ajustement.",
					});
					continue;
				}
				const after = current.quantity + quantity;
				if (after > MAX_QUANTITY) {
					lines.push({
						variantId,
						status: "echec",
						before: current.quantity,
						message: "Quantité trop élevée.",
					});
					continue;
				}
				pending.push({
					stock,
					after,
					entry: {
						v: 1,
						id: rowOperation,
						at: new Date().toISOString(),
						type: "reappro",
						reason,
						...(note ? { note } : {}),
						warehouse: { id: warehouse.id, name: warehouse.name },
						product: product.productName,
						variant: stock.variant.name,
						before: current.quantity,
						after,
						staff: { id: session.identity.id, name: staffName(session) },
					},
				});
			}

			if (pending.length > 0) {
				// 1. « Outcome unknown » markers, confirmed before any stock write.
				let sendable = pending;
				if (
					!(await markPending(
						session,
						productId,
						pending.map((row) => ({ variantId: row.stock.variant.id, pending: pendingFor(row.entry) })),
					))
				) {
					const check = await readProductStock(session, productId);
					sendable = pending.filter((row) => {
						const fresh =
							check.status === "ok"
								? check.data?.variants.find((v) => v.variantId === row.stock.variant.id)
								: undefined;
						return parsePending(fresh?.variant.pending)?.id === row.entry.id;
					});
					for (const row of pending)
						if (!sendable.includes(row))
							lines.push({
								variantId: row.stock.variant.id,
								status: "echec",
								before: row.entry.before,
								message: "Non envoyé (Saleor indisponible).",
							});
				}
				// 2. Stock + history + marker removal per variant, each row on its own.
				const result =
					sendable.length > 0
						? await session.saleor(StudioStockWriteDocument, {
								variables: {
									product: productId,
									variants: sendable.map((row) => writeInput(row.stock, warehouse.id, row.after, row.entry)),
									errorPolicy: "REJECT_FAILED_ROWS",
								},
							})
						: null;
				if (result && !result.ok) {
					// Lost answer: a row whose operation id is in Saleor was applied; any other row
					// keeps its marker and waits for the merchant's check (never resent blindly).
					const check = await readProductStock(session, productId);
					for (const row of sendable) {
						const fresh =
							check.status === "ok"
								? check.data?.variants.find((v) => v.variantId === row.stock.variant.id)
								: undefined;
						const applied = fresh ? hasOperation(fresh.variant.history, row.entry.id) : false;
						lines.push(
							applied
								? {
										variantId: row.stock.variant.id,
										status: "ok",
										before: row.entry.before,
										after: row.after,
									}
								: {
										variantId: row.stock.variant.id,
										status: "a-verifier",
										before: row.entry.before,
										message: "Non confirmé par Saleor : à vérifier.",
									},
						);
						if (applied)
							audit("inventory.stock.restocked", {
								...auditFields(session, row.entry, row.stock.variant.id),
								recovered: true,
							});
						else
							audit("inventory.stock.uncertain", {
								userId: session.identity.id,
								variantId: row.stock.variant.id,
								operationId: row.entry.id,
							});
					}
				} else if (result) {
					const data = result.data.productVariantBulkUpdate;
					const refused: string[] = [];
					sendable.forEach((row, index) => {
						// One result per input row, in order; a rejected row has errors and no variant.
						const outcome = data?.results[index];
						const ok = Boolean(outcome?.productVariant) && !outcome?.errors?.length;
						lines.push(
							ok
								? {
										variantId: row.stock.variant.id,
										status: "ok",
										before: row.entry.before,
										after: row.after,
									}
								: {
										variantId: row.stock.variant.id,
										status: "echec",
										before: row.entry.before,
										message: "Refusé par Saleor.",
									},
						);
						if (ok) audit("inventory.stock.restocked", auditFields(session, row.entry, row.stock.variant.id));
						else refused.push(row.stock.variant.id);
					});
					await clearPending(session, productId, refused); // refused rows: nothing applied
				}
			}

			const done = lines.filter((line) => line.status === "ok" || line.status === "deja");
			const failedLines = lines.filter((line) => line.status === "echec" || line.status === "a-verifier");
			const toCheck = lines.filter((line) => line.status === "a-verifier").length;
			const units = pending
				.filter((row) =>
					lines.some((line) => line.variantId === row.stock.variant.id && line.status === "ok"),
				)
				.reduce((sum, row) => sum + (row.after - row.entry.before), 0);
			if (failedLines.length > 0) {
				audit("inventory.action.failed", {
					userId: session.identity.id,
					action: "restock",
					productId,
					failed: failedLines.length,
				});
				return {
					ok: false,
					lines,
					uncertain: toCheck > 0,
					message:
						toCheck > 0
							? `${done.length} déclinaison${done.length > 1 ? "s" : ""} enregistrée${done.length > 1 ? "s" : ""}, ${toCheck} à vérifier : Saleor n'a pas confirmé leur résultat. Ne les réapprovisionnez pas à nouveau ; vérifiez leur stock réel depuis la page Stocks (« À vérifier »).`
							: done.length > 0
								? `Réapprovisionnement partiel : ${done.length} déclinaison${done.length > 1 ? "s" : ""} enregistrée${done.length > 1 ? "s" : ""}, ${failedLines.length} en échec. Réessayez : seules les déclinaisons en échec seront envoyées.`
								: "Aucune déclinaison n'a été réapprovisionnée. Réessayez dans un instant.",
				};
			}
			return {
				ok: true,
				lines,
				message:
					units > 0
						? `Réapprovisionnement enregistré : +${units} unité${units > 1 ? "s" : ""} sur ${done.length} déclinaison${done.length > 1 ? "s" : ""}.`
						: "Ce réapprovisionnement était déjà enregistré.",
			};
		},
	);
}

/* ------------------------------------------------------------------ threshold */

export async function setLowStockThreshold(
	session: StaffSession,
	raw: unknown,
): Promise<{ ok: true; message: string } | { ok: false; message: string }> {
	if (!session.can("inventory.settings").allowed)
		return { ok: false, message: "Votre compte n'a pas l'autorisation de modifier ce réglage." };
	const checked = checkThreshold(raw);
	if (!checked.ok) return checked;
	return withLock("stock:threshold", async () => {
		const channel = await readStoreChannel(session);
		if (channel.status === "forbidden") return FORBIDDEN;
		if (channel.status !== "ok") return SALEOR_DOWN;
		if (channel.data.lowStockThreshold === checked.value)
			return { ok: true, message: "Le seuil est déjà réglé à cette valeur." };
		const result = await session.saleor(StudioLowStockThresholdUpdateDocument, {
			variables: { channel: channel.data.id, value: String(checked.value) },
		});
		if (!result.ok || result.data.updateMetadata?.errors.length) {
			audit("inventory.action.failed", { userId: session.identity.id, action: "threshold" });
			return {
				ok: false,
				message:
					result.ok || result.error.kind !== "forbidden"
						? "Le seuil n'a pas pu être enregistré. Réessayez."
						: "Saleor refuse ce réglage pour votre compte (permission « Canaux » requise).",
			};
		}
		audit("inventory.threshold.updated", {
			userId: session.identity.id,
			before: channel.data.lowStockThreshold,
			after: checked.value,
		});
		return {
			ok: true,
			message: `Seuil d'alerte enregistré : stock faible à ${checked.value} unité${checked.value > 1 ? "s" : ""} disponible${checked.value > 1 ? "s" : ""} ou moins.`,
		};
	});
}

/* ------------------------------------------------- merchant's reconciliation */

/**
 * « J'ai vérifié le stock »: lifts the « À vérifier » block of a variant whose last adjustment
 * has an unknown outcome. If its operation id is now in Saleor, it was applied; otherwise the
 * merchant states, after checking the real stock, that the stock shown is right — accepted only
 * once the minimum delay has passed. Nothing is written to the stock here.
 */
export async function acknowledgePending(session: StaffSession, raw: unknown): Promise<AdjustResult> {
	const input = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
	const variantId = typeof input.variantId === "string" ? input.variantId : "";
	if (!SALEOR_ID.test(variantId)) return NOT_FOUND;
	return withLock(`stock:${variantId}`, async () => {
		const read = await readVariantStock(session, variantId);
		if (read.status === "forbidden") return FORBIDDEN;
		if (read.status !== "ok") return SALEOR_DOWN;
		const stock = read.data;
		if (!stock) return NOT_FOUND;
		const pending = parsePending(stock.variant.pending);
		const warehouse =
			stock.channel.warehouses.find((entry) => entry.id === pending?.warehouseId) ??
			stock.channel.warehouses[0];
		if (!warehouse) return { ok: false, message: "Aucun entrepôt n'est rattaché à la boutique." };
		const current = snapshot(stock, warehouse);
		if (!pending)
			return {
				ok: true,
				current,
				// A late commit clears its own marker, in the same transaction as the stock.
				message:
					typeof input.pendingId === "string" && hasOperation(stock.variant.history, input.pendingId)
						? `Saleor avait bien enregistré l'ajustement : le stock physique est de ${current.quantity}.`
						: "Cette déclinaison n'a rien à vérifier.",
			};
		if (pending.id !== input.pendingId) return reconcileResult(pending, current);
		const applied = hasOperation(stock.variant.history, pending.id);
		const waitMs = Date.parse(pending.at) + VERIFY_AFTER_MS - Date.now();
		if (!applied && waitMs > 0)
			return {
				...reconcileResult(pending, current),
				message: `Saleor peut encore être en train d'enregistrer cet ajustement : attendez encore ${Math.ceil(waitMs / 1000)} secondes avant de confirmer la vérification.`,
			};
		await clearPending(session, stock.variant.product.id, [variantId]);
		const check = await readVariantStock(session, variantId);
		if (check.status !== "ok" || !check.data || parsePending(check.data.variant.pending))
			return {
				...reconcileResult(pending, current),
				message: "La vérification n'a pas pu être enregistrée. Réessayez.",
			};
		audit("inventory.stock.reconciled", {
			userId: session.identity.id,
			variantId,
			operationId: pending.id,
			applied,
			quantity: snapshot(check.data, warehouse).quantity,
		});
		const now = snapshot(check.data, warehouse);
		return {
			ok: true,
			current: now,
			message: applied
				? `Saleor avait bien enregistré l'ajustement : le stock physique est de ${now.quantity}.`
				: `Vérification enregistrée : l'ajustement n'a pas été appliqué et le stock physique est de ${now.quantity}. S'il ne correspond pas au stock réel, faites une « Correction d'inventaire ».`,
		};
	});
}
