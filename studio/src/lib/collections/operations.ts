import "server-only";

import {
	StudioCollectionAddProductsDocument,
	StudioCollectionCreateDocument,
	StudioCollectionDeleteDocument,
	StudioCollectionImageRemoveDocument,
	StudioCollectionImageSetDocument,
	StudioCollectionNotifyDocument,
	StudioCollectionPublicationDocument,
	StudioCollectionRemoveProductsDocument,
	StudioCollectionReorderDocument,
	StudioCollectionUpdateDocument,
} from "@studio/gql/graphql";
import type { StaffSession } from "@studio/lib/auth/session";
import { audit } from "@studio/lib/audit";
import { idFromNumber, numberFromId } from "@studio/lib/catalogue/ids";
import { readImageUpload } from "@studio/lib/catalogue/image";
import { categoryDeletionBlockers } from "@studio/lib/categories/rules";
import { onceForRequest, withLock } from "@studio/lib/orders/lock";
import { textToRichText } from "@studio/lib/products/rules";
import { readStoreChannel } from "@studio/lib/services/channel";
import {
	homepageCollectionReferences,
	readHomepageSettings,
	readProtectedReferences,
} from "@studio/lib/services/catalogue-references";
import { defaultStorefrontContent } from "@/lib/content/defaults";
import {
	readCollectionDetail,
	readCollectionOrder,
	type CollectionDetail,
} from "@studio/lib/services/collections";
import { checkCollectionForm, movedOrder, planAdd, planMove, planRemove } from "./rules";

export type CollectionActionResult =
	| {
			ok: true;
			message: string;
			number?: number;
			/**
			 * The change is saved in Saleor but the storefront was not told (Saleor emits no
			 * event for it and the notification failed): offer « Mettre à jour la boutique ».
			 */
			syncFailed?: boolean;
	  }
	| {
			ok: false;
			message: string;
			fieldErrors?: Record<string, string>;
			stale?: boolean;
			blockers?: string[];
	  };

const SALEOR_DOWN: CollectionActionResult = {
	ok: false,
	message: "Le service est momentanément indisponible. Rien n'a été modifié ; réessayez.",
};
const NOT_FOUND: CollectionActionResult = { ok: false, message: "Collection introuvable." };
const FORBIDDEN: CollectionActionResult = {
	ok: false,
	message: "Votre compte n'a pas accès aux collections.",
};
const SYNC_FAILED =
	"La boutique n'a pas pu être prévenue de ce changement : il y apparaîtra au plus tard dans une heure. Utilisez « Mettre à jour la boutique » pour réessayer.";

type MutationError = { code: string; field?: string | null };

function describe(error: MutationError | undefined, fallback: string): string {
	const messages: Record<string, string> = {
		UNIQUE: "Ce nom est déjà utilisé par une autre collection.",
		REQUIRED: "Une information obligatoire manque.",
		NOT_FOUND: "Un élément choisi n'existe plus. Rechargez la page.",
		INVALID: "Une valeur n'est pas acceptée.",
		UNSUPPORTED_MIME_TYPE: "Format d'image non accepté (JPEG, PNG ou WebP).",
		INVALID_FILE_TYPE: "Format d'image non accepté (JPEG, PNG ou WebP).",
		FILE_SIZE_LIMIT_EXCEEDED: "Image trop lourde.",
		CANNOT_MANAGE_PRODUCT_WITHOUT_VARIANT: "Un produit sans déclinaison ne peut pas être ajouté.",
	};
	return (error && messages[error.code]) ?? fallback;
}

const rejected = (session: StaffSession, action: string, number: number | null, message: string) => {
	audit("catalogue.action.rejected", { userId: session.identity.id, action, collectionNumber: number });
	return { ok: false as const, message };
};
const failed = (session: StaffSession, action: string, number: number | null, step: string) =>
	audit("catalogue.action.failed", { userId: session.identity.id, action, collectionNumber: number, step });

async function load(
	session: StaffSession,
	number: number,
): Promise<CollectionDetail | CollectionActionResult> {
	const result = await readCollectionDetail(session, number);
	if (result.status === "forbidden") return FORBIDDEN;
	if (result.status !== "ok") return SALEOR_DOWN;
	return result.data ?? NOT_FOUND;
}
const isResult = (value: object): value is CollectionActionResult => "ok" in value && "message" in value;
const lockKey = (number: number) => idFromNumber("Collection", number);

/**
 * Saleor emits no webhook when a collection's publication or product order changes. An
 * update with no field modifies nothing but makes Saleor emit COLLECTION_UPDATED, which
 * the storefront's cache invalidation already handles. Called once, only after a change
 * Saleor confirmed. The storefront never writes to Saleor, so this cannot loop.
 */
async function notifyStorefront(session: StaffSession, id: string, number: number): Promise<boolean> {
	const result = await session.saleor(StudioCollectionNotifyDocument, { variables: { id } });
	const ok = result.ok && result.data.collectionUpdate?.errors.length === 0;
	if (!ok)
		audit("catalogue.collection.sync_failed", { userId: session.identity.id, collectionNumber: number });
	return ok;
}

function withSync(message: string, synced: boolean): CollectionActionResult {
	return synced
		? { ok: true, message }
		: { ok: true, message: `${message} ${SYNC_FAILED}`, syncFailed: true };
}

/* -------------------------------------------------------------- create, edit */

/** New collection: a draft everywhere (no channel listing) until it is published. */
export async function createCollection(
	session: StaffSession,
	raw: unknown,
	imageFile: unknown,
): Promise<CollectionActionResult> {
	const form = checkCollectionForm(raw, "create");
	if (!form.ok) return { ok: false, message: "Vérifiez les champs signalés.", fieldErrors: form.fieldErrors };
	const value = form.value;
	let image: { file: Blob; filename: string } | null = null;
	if (imageFile) {
		const checked = await readImageUpload(imageFile);
		if (!checked.ok) return { ok: false, message: checked.message, fieldErrors: { image: checked.message } };
		image = checked.image;
	}
	return onceForRequest(value.requestId, async () => {
		const result = await session.saleor(StudioCollectionCreateDocument, {
			variables: {
				name: value.name,
				description: textToRichText(value.description),
				image: null,
				imageAlt: image ? value.name.slice(0, 250) : null,
			},
			...(image ? { uploads: { image } } : {}),
		});
		const error = result.ok ? result.data.collectionCreate?.errors[0] : undefined;
		const id = result.ok ? result.data.collectionCreate?.collection?.id : undefined;
		const number = id ? numberFromId("Collection", id) : null;
		if (!result.ok || error || number === null) {
			failed(session, "collection-create", null, "create");
			return {
				ok: false,
				message: describe(
					error,
					"La collection n'a pas pu être créée. Vérifiez la liste avant de réessayer.",
				),
			};
		}
		audit("catalogue.collection.created", {
			userId: session.identity.id,
			collectionNumber: number,
			image: Boolean(image),
		});
		return { ok: true, message: "Collection créée en brouillon.", number };
	});
}

/** Name and description (Saleor emits COLLECTION_UPDATED itself). The slug is kept. */
export async function updateCollection(
	session: StaffSession,
	number: number,
	raw: unknown,
): Promise<CollectionActionResult> {
	const form = checkCollectionForm(raw, "update");
	if (!form.ok) return { ok: false, message: "Vérifiez les champs signalés.", fieldErrors: form.fieldErrors };
	const value = form.value;
	return withLock(lockKey(number), async () => {
		const collection = await load(session, number);
		if (isResult(collection)) return collection;
		const input: { name?: string; description?: string | null } = {};
		if (value.name !== collection.name) input.name = value.name;
		if (value.descriptionChanged && value.description !== collection.description)
			input.description = textToRichText(value.description);
		if (Object.keys(input).length === 0) return { ok: true, message: "Aucune modification à enregistrer." };
		const result = await session.saleor(StudioCollectionUpdateDocument, {
			variables: { id: collection.id, input },
		});
		const error = result.ok ? result.data.collectionUpdate?.errors[0] : undefined;
		if (!result.ok || error) {
			failed(session, "collection-update", number, "update");
			return { ok: false, message: describe(error, "Les modifications n'ont pas pu être enregistrées.") };
		}
		audit("catalogue.collection.updated", {
			userId: session.identity.id,
			collectionNumber: number,
			fields: Object.keys(input),
		});
		return { ok: true, message: "Collection enregistrée." };
	});
}

export async function setCollectionImage(
	session: StaffSession,
	number: number,
	file: unknown,
): Promise<CollectionActionResult> {
	const checked = await readImageUpload(file);
	if (!checked.ok) return { ok: false, message: checked.message };
	return withLock(lockKey(number), async () => {
		const collection = await load(session, number);
		if (isResult(collection)) return collection;
		const result = await session.saleor(StudioCollectionImageSetDocument, {
			variables: { id: collection.id, image: null, alt: collection.name.slice(0, 250) },
			uploads: { image: checked.image },
		});
		const error = result.ok ? result.data.collectionUpdate?.errors[0] : undefined;
		if (!result.ok || error) {
			failed(session, "collection-image", number, "upload");
			return { ok: false, message: describe(error, "L'image n'a pas pu être enregistrée. Réessayez.") };
		}
		audit("catalogue.media.changed", {
			userId: session.identity.id,
			collectionNumber: number,
			change: collection.image ? "replaced" : "added",
		});
		return { ok: true, message: collection.image ? "Image remplacée." : "Image ajoutée." };
	});
}

export async function removeCollectionImage(
	session: StaffSession,
	number: number,
): Promise<CollectionActionResult> {
	return withLock(lockKey(number), async () => {
		const collection = await load(session, number);
		if (isResult(collection)) return collection;
		if (!collection.image) return { ok: true, message: "La collection n'a déjà plus d'image." };
		const result = await session.saleor(StudioCollectionImageRemoveDocument, {
			variables: { id: collection.id, none: null },
		});
		const error = result.ok ? result.data.collectionUpdate?.errors[0] : undefined;
		if (!result.ok || error) {
			failed(session, "collection-image", number, "remove");
			return { ok: false, message: describe(error, "L'image n'a pas pu être retirée. Réessayez.") };
		}
		audit("catalogue.media.changed", {
			userId: session.identity.id,
			collectionNumber: number,
			change: "removed",
		});
		return { ok: true, message: "Image retirée." };
	});
}

/* ---------------------------------------------------------------- publication */

/**
 * Publishes or unpublishes in the Studio channel only (other channels' listings are never
 * sent). Re-read afterwards: success is reported only when Saleor shows the new status.
 */
export async function setCollectionPublication(
	session: StaffSession,
	number: number,
	publish: boolean,
): Promise<CollectionActionResult> {
	return withLock(lockKey(number), async () => {
		const [collection, channel] = await Promise.all([load(session, number), readStoreChannel(session)]);
		if (isResult(collection)) return collection;
		if (channel.status === "forbidden") return FORBIDDEN;
		if (channel.status !== "ok") return SALEOR_DOWN;
		const target = publish ? "publiee" : "brouillon";
		if (collection.status === target)
			return {
				ok: true,
				message: publish ? "La collection est déjà publiée." : "La collection est déjà en brouillon.",
			};
		const result = await session.saleor(StudioCollectionPublicationDocument, {
			variables: { id: collection.id, channel: channel.data.id, published: publish },
		});
		const error = result.ok ? result.data.collectionChannelListingUpdate?.errors[0] : undefined;
		if (!result.ok || error) {
			failed(session, publish ? "collection-publish" : "collection-unpublish", number, "listing");
			return { ok: false, message: describe(error, "La publication n'a pas pu être modifiée. Réessayez.") };
		}
		const after = await load(session, number);
		if (isResult(after) || after.status !== target) {
			failed(session, publish ? "collection-publish" : "collection-unpublish", number, "verify");
			return {
				ok: false,
				message:
					"Le changement n'a pas été confirmé. Rechargez la page pour vérifier le statut avant de réessayer.",
			};
		}
		audit(publish ? "catalogue.collection.published" : "catalogue.collection.unpublished", {
			userId: session.identity.id,
			collectionNumber: number,
		});
		const synced = await notifyStorefront(session, collection.id, number);
		const onHomepage = publish
			? []
			: homepageCollectionReferences(
					collection,
					defaultStorefrontContent.surfaces.homepage,
					(await readHomepageSettings(session)) ?? { revision: null },
				);
		return withSync(
			publish
				? "Collection publiée."
				: onHomepage.length > 0
					? `Collection repassée en brouillon. Elle était choisie sur la page d'accueil (${onHomepage.map((reference) => `« ${reference.label} »`).join(", ")}) : elle n'y apparaît plus.`
					: "Collection repassée en brouillon.",
			synced,
		);
	});
}

/** « Mettre à jour la boutique »: the notification alone (safe to repeat; changes nothing). */
export async function resyncCollection(
	session: StaffSession,
	number: number,
): Promise<CollectionActionResult> {
	return withLock(lockKey(number), async () => {
		const collection = await load(session, number);
		if (isResult(collection)) return collection;
		const synced = await notifyStorefront(session, collection.id, number);
		return synced
			? { ok: true, message: "La boutique a été prévenue : elle se met à jour dans quelques secondes." }
			: { ok: false, message: "La boutique n'a toujours pas pu être prévenue. Réessayez dans un instant." };
	});
}

/* --------------------------------------------------------------------- delete */

/**
 * Deletes the collection only: its products stay as they are (Saleor removes the links, not
 * the products). Refused while a menu or a published content page (homepage
 * merchandising) still points to it, re-checked right before deleting.
 */
export async function deleteCollection(
	session: StaffSession,
	number: number,
): Promise<CollectionActionResult> {
	return withLock(lockKey(number), async () => {
		const collection = await load(session, number);
		if (isResult(collection)) return collection;
		const references = await readProtectedReferences(session, {
			kind: "collection",
			id: collection.id,
			slug: collection.slug,
		});
		if (references.status === "forbidden") return FORBIDDEN;
		if (references.status !== "ok") return SALEOR_DOWN;
		// Same wording as categories ("Elle figure dans le menu…"): only references can block.
		const blockers = categoryDeletionBlockers({
			totalProducts: 0,
			subcategories: 0,
			references: references.data,
		});
		if (blockers.length > 0) {
			audit("catalogue.action.rejected", {
				userId: session.identity.id,
				action: "collection-delete",
				collectionNumber: number,
				blockers: blockers.length,
			});
			return { ok: false, message: "Cette collection ne peut pas être supprimée pour l'instant.", blockers };
		}
		const result = await session.saleor(StudioCollectionDeleteDocument, { variables: { id: collection.id } });
		const error = result.ok ? result.data.collectionDelete?.errors[0] : undefined;
		if (!result.ok || error) {
			failed(session, "collection-delete", number, "delete");
			return {
				ok: false,
				message: describe(
					error,
					"La suppression n'a pas abouti. Rechargez la page pour vérifier avant de réessayer.",
				),
			};
		}
		audit("catalogue.collection.deleted", {
			userId: session.identity.id,
			collectionNumber: number,
			products: collection.products.length,
		});
		return {
			ok: true,
			message: `Collection « ${collection.name} » supprimée. Ses ${collection.products.length} produits sont inchangés.`,
		};
	});
}

/* ------------------------------------------------------------ products inside */

/** Gives Saleor's positions to products added without one (they go last, in Saleor's order). */
async function settlePositions(session: StaffSession, id: string, anyProductId: string): Promise<boolean> {
	const result = await session.saleor(StudioCollectionReorderDocument, {
		variables: { id, moves: [{ productId: anyProductId, sortOrder: 0 }] },
	});
	return result.ok && result.data.collectionReorderProducts?.errors.length === 0;
}

/**
 * Adds products (several at once). Already present products are skipped (no duplicates).
 * New products then receive their position, at the end of the collection.
 */
export async function addCollectionProducts(
	session: StaffSession,
	number: number,
	productIds: unknown,
): Promise<CollectionActionResult> {
	return withLock(lockKey(number), async () => {
		const collection = await load(session, number);
		if (isResult(collection)) return collection;
		const plan = planAdd(
			productIds,
			collection.products.map((product) => product.id),
		);
		if (!plan.ok) return rejected(session, "collection-add", number, plan.message);
		if (plan.toAdd.length === 0) return { ok: true, message: "Ces produits sont déjà dans la collection." };
		const result = await session.saleor(StudioCollectionAddProductsDocument, {
			variables: { collection: collection.id, products: plan.toAdd },
		});
		const error = result.ok ? result.data.collectionAddProducts?.errors[0] : undefined;
		if (!result.ok || error) {
			failed(session, "collection-add", number, "add");
			return {
				ok: false,
				message: describe(
					error,
					"Les produits n'ont pas pu être ajoutés. Rechargez la page pour vérifier avant de réessayer.",
				),
			};
		}
		audit("catalogue.collection.products_changed", {
			userId: session.identity.id,
			collectionNumber: number,
			added: plan.toAdd.length,
		});
		const added = `${plan.toAdd.length === 1 ? "Produit ajouté" : `${plan.toAdd.length} produits ajoutés`} en fin de collection.${plan.already > 0 ? ` ${plan.already} déjà présent(s), ignoré(s).` : ""}`;
		const settled = await settlePositions(session, collection.id, plan.toAdd[0]!);
		if (!settled) {
			failed(session, "collection-add", number, "positions");
			return {
				ok: true,
				message: `${added} Leur place n'a pas encore pu être fixée : utilisez « Mettre à jour la boutique ».`,
				syncFailed: true,
			};
		}
		// The order changed after Saleor's product events: tell the storefront once more.
		return withSync(added, await notifyStorefront(session, collection.id, number));
	});
}

/** Removes products from this collection only: they keep their category and other collections. */
export async function removeCollectionProducts(
	session: StaffSession,
	number: number,
	productIds: unknown,
): Promise<CollectionActionResult> {
	return withLock(lockKey(number), async () => {
		const collection = await load(session, number);
		if (isResult(collection)) return collection;
		const plan = planRemove(
			productIds,
			collection.products.map((product) => product.id),
		);
		if (!plan.ok) return rejected(session, "collection-remove", number, plan.message);
		const result = await session.saleor(StudioCollectionRemoveProductsDocument, {
			variables: { collection: collection.id, products: plan.toRemove },
		});
		const error = result.ok ? result.data.collectionRemoveProducts?.errors[0] : undefined;
		if (!result.ok || error) {
			failed(session, "collection-remove", number, "remove");
			return {
				ok: false,
				message: describe(
					error,
					"Les produits n'ont pas pu être retirés. Rechargez la page pour vérifier avant de réessayer.",
				),
			};
		}
		audit("catalogue.collection.products_changed", {
			userId: session.identity.id,
			collectionNumber: number,
			removed: plan.toRemove.length,
		});
		return {
			ok: true,
			message: `${plan.toRemove.length === 1 ? "Produit retiré" : `${plan.toRemove.length} produits retirés`} de la collection (ils ne sont pas supprimés).`,
		};
	});
}

/**
 * One step up or down with Saleor's native ordering, from the order the merchant saw.
 * Positions are settled first; if Saleor's order then differs from what the merchant saw,
 * nothing moves and the page shows the current order.
 */
export async function moveCollectionProduct(
	session: StaffSession,
	number: number,
	productId: unknown,
	direction: unknown,
	expectedIds: unknown,
): Promise<CollectionActionResult> {
	return withLock(lockKey(number), async () => {
		const collection = await load(session, number);
		if (isResult(collection)) return collection;
		const id = collection.id;
		const first = collection.products[0];
		if (first && !(await settlePositions(session, id, first.id))) return SALEOR_DOWN;
		const current = await readCollectionOrder(session, id);
		if (!current) return SALEOR_DOWN;
		const plan = planMove({ currentIds: current, expectedIds, productId, direction });
		if (!plan.ok) return { ok: false, message: plan.message, stale: plan.stale };
		const result = await session.saleor(StudioCollectionReorderDocument, {
			variables: { id, moves: [{ productId: plan.productId, sortOrder: plan.delta }] },
		});
		const error = result.ok ? result.data.collectionReorderProducts?.errors[0] : undefined;
		if (!result.ok || error) {
			failed(session, "collection-reorder", number, "move");
			return { ok: false, message: describe(error, "Le produit n'a pas pu être déplacé. Réessayez.") };
		}
		const after = await readCollectionOrder(session, id);
		const expected = movedOrder(current, plan.productId, plan.delta);
		if (!after || after.some((entry, index) => entry !== expected[index])) {
			failed(session, "collection-reorder", number, "verify");
			return {
				ok: false,
				message: "Le nouvel ordre n'a pas été confirmé. La page affiche maintenant l'ordre actuel.",
				stale: true,
			};
		}
		audit("catalogue.collection.reordered", { userId: session.identity.id, collectionNumber: number });
		return withSync("Ordre enregistré.", await notifyStorefront(session, id, number));
	});
}
