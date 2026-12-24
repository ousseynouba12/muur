import "server-only";

import {
	CustomerDetailDocument,
	StudioAddressCreateDocument,
	StudioAddressDeleteDocument,
	StudioAddressSetDefaultDocument,
	StudioAddressUpdateDocument,
	StudioCustomerCreateDocument,
	StudioCustomerPrivateMetadataDocument,
	StudioCustomerUpdateDocument,
	type AddressInput,
	type CountryCode,
} from "@studio/gql/graphql";
import type { StaffSession } from "@studio/lib/auth/session";
import { audit } from "@studio/lib/audit";
import { idFromNumber, numberFromId } from "@studio/lib/catalogue/ids";
import { onceForRequest, withLock } from "@studio/lib/orders/lock";
import {
	addNote,
	checkAddress,
	checkCustomerForm,
	checkNote,
	CONTACT_PHONE_KEY,
	isSaleorId,
	NOTES_KEY,
	parseNotes,
	removeNote,
	type CleanAddress,
} from "./rules";

export type CustomerActionResult =
	| { ok: true; message: string; number?: number }
	| { ok: false; message: string; fieldErrors?: Record<string, string> };

const SALEOR_DOWN: CustomerActionResult = {
	ok: false,
	message: "Le service est momentanément indisponible. Rien n'a été modifié ; réessayez.",
};
const NOT_FOUND: CustomerActionResult = { ok: false, message: "Client introuvable." };
const FORBIDDEN: CustomerActionResult = {
	ok: false,
	message: "Votre compte n'a pas l'autorisation de faire cette opération.",
};

type MutationError = { code: string; field?: string | null };

const ADDRESS_FIELDS = new Set([
	"firstName",
	"lastName",
	"companyName",
	"streetAddress1",
	"streetAddress2",
	"city",
	"postalCode",
	"countryArea",
	"country",
	"phone",
]);

/** Saleor's English messages are never shown: known codes and fields become French. */
function translate(errors: readonly MutationError[], fallback: string): CustomerActionResult {
	const fieldErrors: Record<string, string> = {};
	let message = fallback;
	for (const error of errors) {
		if (error.code === "UNIQUE" && error.field === "email") {
			fieldErrors.email = "Un compte existe déjà avec cette adresse e-mail.";
			message =
				"Un compte existe déjà avec cette adresse e-mail : ouvrez sa fiche plutôt que d'en créer un autre.";
			continue;
		}
		const field = error.field ?? "";
		if (ADDRESS_FIELDS.has(field)) {
			fieldErrors[field] =
				field === "phone"
					? "Numéro non valide pour ce pays."
					: field === "postalCode"
						? "Code postal invalide pour ce pays."
						: error.code === "REQUIRED"
							? "Ce champ est obligatoire pour ce pays."
							: "Valeur refusée pour ce pays.";
			message = "Vérifiez les champs signalés de l'adresse.";
		}
	}
	return { ok: false, message, ...(Object.keys(fieldErrors).length > 0 ? { fieldErrors } : {}) };
}

function addressInput(address: CleanAddress): AddressInput {
	return {
		firstName: address.firstName,
		lastName: address.lastName,
		companyName: address.companyName,
		streetAddress1: address.streetAddress1,
		streetAddress2: address.streetAddress2,
		city: address.city,
		postalCode: address.postalCode,
		countryArea: address.countryArea,
		country: address.country as CountryCode,
		phone: address.phone || null,
	};
}

const staffName = (session: StaffSession) =>
	`${session.identity.firstName} ${session.identity.lastName}`.trim() || "Équipe";

/** Audit fields: identifiers only, never names, e-mails, phones or addresses. */
const who = (session: StaffSession, number: number | null) => ({
	userId: session.identity.id,
	customerNumber: number,
});

async function loadCustomer(session: StaffSession, number: number) {
	const result = await session.saleor(CustomerDetailDocument, {
		variables: { id: idFromNumber("User", number) },
	});
	if (!result.ok) return result.error.kind === "forbidden" ? FORBIDDEN : SALEOR_DOWN;
	const user = result.data.user;
	if (!user || user.isStaff) return NOT_FOUND;
	return user;
}
const isResult = (value: object): value is CustomerActionResult => "ok" in value && "message" in value;

/* --------------------------------------------------------------------- create */

/**
 * New customer account. No redirect URL, so Saleor sends no e-mail; the account has no password
 * and stays unconfirmed until the customer sets one (« Mot de passe oublié » on the shop). The
 * optional address is saved as the default delivery address, and as billing address only when
 * the merchant says so (never assumed).
 */
export async function createCustomer(session: StaffSession, raw: unknown): Promise<CustomerActionResult> {
	if (!session.can("customers.edit").allowed) return FORBIDDEN;
	const form = checkCustomerForm(raw, "create");
	if (!form.ok) return { ok: false, message: "Vérifiez les champs signalés.", fieldErrors: form.fieldErrors };
	const input = (raw ?? {}) as { address?: unknown; withAddress?: unknown; billingToo?: unknown };
	let address: CleanAddress | null = null;
	if (input.withAddress === true) {
		const checked = checkAddress(input.address);
		if (!checked.ok)
			return {
				ok: false,
				message: "Vérifiez les champs signalés de l'adresse.",
				fieldErrors: checked.fieldErrors,
			};
		address = checked.value;
	}
	const value = form.value;
	return onceForRequest(
		value.requestId ? `customer-create:${session.identity.id}:${value.requestId}` : null,
		async () => {
			const result = await session.saleor(StudioCustomerCreateDocument, {
				variables: {
					input: {
						email: value.email,
						firstName: value.firstName,
						lastName: value.lastName,
						isActive: true,
						...(value.phone ? { privateMetadata: [{ key: CONTACT_PHONE_KEY, value: value.phone }] } : {}),
						...(address ? { defaultShippingAddress: addressInput(address) } : {}),
						...(address && input.billingToo === true ? { defaultBillingAddress: addressInput(address) } : {}),
					},
				},
			});
			if (!result.ok) return result.error.kind === "forbidden" ? FORBIDDEN : SALEOR_DOWN;
			const errors = result.data.customerCreate?.errors ?? [];
			const id = result.data.customerCreate?.user?.id;
			const number = id ? numberFromId("User", id) : null;
			if (errors.length > 0 || number === null) {
				audit("customers.action.failed", {
					...who(session, null),
					action: "create",
					codes: errors.map((e) => e.code),
				});
				return translate(errors, "Le client n'a pas pu être créé. Vérifiez la liste avant de réessayer.");
			}
			audit("customers.created", { ...who(session, number), address: Boolean(address) });
			return { ok: true, message: "Client créé. Aucun e-mail ne lui a été envoyé.", number };
		},
	);
}

/* ----------------------------------------------------------------------- edit */

/** First name, last name and contact phone. The e-mail is never sent (read-only in Studio). */
export async function updateCustomer(
	session: StaffSession,
	number: number,
	raw: unknown,
): Promise<CustomerActionResult> {
	if (!session.can("customers.edit").allowed) return FORBIDDEN;
	const form = checkCustomerForm(raw, "update");
	if (!form.ok) return { ok: false, message: "Vérifiez les champs signalés.", fieldErrors: form.fieldErrors };
	const value = form.value;
	return withLock(`customer:${number}`, async () => {
		const user = await loadCustomer(session, number);
		if (isResult(user)) return user;
		const result = await session.saleor(StudioCustomerUpdateDocument, {
			variables: {
				id: user.id,
				input: {
					firstName: value.firstName,
					lastName: value.lastName,
					privateMetadata: [{ key: CONTACT_PHONE_KEY, value: value.phone ?? "" }],
				},
			},
		});
		if (!result.ok) return result.error.kind === "forbidden" ? FORBIDDEN : SALEOR_DOWN;
		const errors = result.data.customerUpdate?.errors ?? [];
		if (errors.length > 0) {
			audit("customers.action.failed", {
				...who(session, number),
				action: "update",
				codes: errors.map((e) => e.code),
			});
			return translate(errors, "Les modifications n'ont pas pu être enregistrées.");
		}
		audit("customers.updated", { ...who(session, number), phone: value.phone ? "set" : "cleared" });
		return { ok: true, message: "Fiche client enregistrée." };
	});
}

/* ---------------------------------------------------------- account status */

/**
 * Deactivates (or reactivates) the account: the customer can no longer sign in, and new orders
 * with this e-mail stay unlinked guest orders. Nothing is deleted: orders, payments and
 * refunds are untouched.
 */
export async function setCustomerActive(
	session: StaffSession,
	number: number,
	active: boolean,
): Promise<CustomerActionResult> {
	if (!session.can("customers.deactivate").allowed) return FORBIDDEN;
	return withLock(`customer:${number}`, async () => {
		const user = await loadCustomer(session, number);
		if (isResult(user)) return user;
		if (user.isActive === active)
			return { ok: true, message: active ? "Le compte est déjà actif." : "Le compte est déjà désactivé." };
		const result = await session.saleor(StudioCustomerUpdateDocument, {
			variables: { id: user.id, input: { isActive: active } },
		});
		if (!result.ok) return result.error.kind === "forbidden" ? FORBIDDEN : SALEOR_DOWN;
		if (result.data.customerUpdate?.errors.length) {
			audit("customers.action.failed", {
				...who(session, number),
				action: active ? "reactivate" : "deactivate",
			});
			return { ok: false, message: "Le compte n'a pas pu être modifié. Réessayez." };
		}
		audit(active ? "customers.reactivated" : "customers.deactivated", who(session, number));
		return {
			ok: true,
			message: active
				? "Compte réactivé : le client peut de nouveau se connecter."
				: "Compte désactivé : le client ne peut plus se connecter. Ses commandes sont conservées.",
		};
	});
}

/* ----------------------------------------------------------------- addresses */

/**
 * Saved addresses (Saleor validates them per country). An order keeps its own copy of the
 * addresses used: editing or deleting a saved address never changes an existing order.
 */
export async function saveAddress(
	session: StaffSession,
	number: number,
	addressId: unknown,
	raw: unknown,
	defaults: unknown,
): Promise<CustomerActionResult> {
	if (!session.can("customers.edit").allowed) return FORBIDDEN;
	const checked = checkAddress(raw);
	if (!checked.ok)
		return {
			ok: false,
			message: "Vérifiez les champs signalés de l'adresse.",
			fieldErrors: checked.fieldErrors,
		};
	if (addressId !== null && !isSaleorId(addressId)) return { ok: false, message: "Adresse introuvable." };
	const wanted = (defaults ?? {}) as { shipping?: unknown; billing?: unknown };
	return withLock(`customer:${number}`, async () => {
		const user = await loadCustomer(session, number);
		if (isResult(user)) return user;
		if (addressId !== null && !(user.addresses ?? []).some((entry) => entry.id === addressId))
			return { ok: false, message: "Cette adresse n'appartient pas à ce client." };
		let payload: { address?: { id: string } | null; errors: MutationError[] } | null | undefined;
		if (addressId === null) {
			const result = await session.saleor(StudioAddressCreateDocument, {
				variables: { userId: user.id, input: addressInput(checked.value) },
			});
			if (!result.ok) return result.error.kind === "forbidden" ? FORBIDDEN : SALEOR_DOWN;
			payload = result.data.addressCreate;
		} else {
			const result = await session.saleor(StudioAddressUpdateDocument, {
				variables: { id: addressId, input: addressInput(checked.value) },
			});
			if (!result.ok) return result.error.kind === "forbidden" ? FORBIDDEN : SALEOR_DOWN;
			payload = result.data.addressUpdate;
		}
		if (!payload || payload.errors.length > 0 || !payload.address) {
			audit("customers.action.failed", {
				...who(session, number),
				action: "address",
				codes: payload?.errors.map((error) => error.code),
			});
			return translate(payload?.errors ?? [], "L'adresse n'a pas pu être enregistrée.");
		}
		const savedId = payload.address.id;
		const failures: string[] = [];
		for (const [type, wantedFlag] of [
			["SHIPPING", wanted.shipping],
			["BILLING", wanted.billing],
		] as const) {
			if (wantedFlag !== true) continue;
			const set = await session.saleor(StudioAddressSetDefaultDocument, {
				variables: { userId: user.id, addressId: savedId, type },
			});
			if (!set.ok || set.data.addressSetDefault?.errors.length)
				failures.push(type === "SHIPPING" ? "livraison" : "facturation");
		}
		audit("customers.address.changed", {
			...who(session, number),
			change: addressId === null ? "added" : "updated",
		});
		if (failures.length > 0)
			return {
				ok: false,
				message: `Adresse enregistrée, mais elle n'a pas pu devenir l'adresse par défaut (${failures.join(", ")}). Réessayez depuis la fiche.`,
			};
		return {
			ok: true,
			message:
				addressId === null
					? "Adresse ajoutée."
					: "Adresse modifiée. Les commandes passées gardent leur propre adresse.",
		};
	});
}

export async function setDefaultAddress(
	session: StaffSession,
	number: number,
	addressId: unknown,
	type: unknown,
): Promise<CustomerActionResult> {
	if (!session.can("customers.edit").allowed) return FORBIDDEN;
	if (!isSaleorId(addressId) || (type !== "SHIPPING" && type !== "BILLING"))
		return { ok: false, message: "Adresse introuvable." };
	return withLock(`customer:${number}`, async () => {
		const user = await loadCustomer(session, number);
		if (isResult(user)) return user;
		if (!(user.addresses ?? []).some((entry) => entry.id === addressId))
			return { ok: false, message: "Cette adresse n'appartient pas à ce client." };
		const result = await session.saleor(StudioAddressSetDefaultDocument, {
			variables: { userId: user.id, addressId, type },
		});
		if (!result.ok || result.data.addressSetDefault?.errors.length) return SALEOR_DOWN;
		audit("customers.address.changed", {
			...who(session, number),
			change: type === "SHIPPING" ? "default-shipping" : "default-billing",
		});
		return {
			ok: true,
			message:
				type === "SHIPPING"
					? "Adresse de livraison par défaut modifiée."
					: "Adresse de facturation par défaut modifiée.",
		};
	});
}

export async function deleteAddress(
	session: StaffSession,
	number: number,
	addressId: unknown,
): Promise<CustomerActionResult> {
	if (!session.can("customers.edit").allowed) return FORBIDDEN;
	if (!isSaleorId(addressId)) return { ok: false, message: "Adresse introuvable." };
	return withLock(`customer:${number}`, async () => {
		const user = await loadCustomer(session, number);
		if (isResult(user)) return user;
		if (!(user.addresses ?? []).some((entry) => entry.id === addressId))
			return { ok: false, message: "Cette adresse n'appartient pas à ce client." };
		const result = await session.saleor(StudioAddressDeleteDocument, { variables: { id: addressId } });
		if (!result.ok || result.data.addressDelete?.errors.length) return SALEOR_DOWN;
		audit("customers.address.changed", { ...who(session, number), change: "deleted" });
		return {
			ok: true,
			message: "Adresse supprimée de la fiche. Les commandes passées gardent leur propre adresse.",
		};
	});
}

/* --------------------------------------------------------------------- notes */

/**
 * Internal notes: the account's private metadata (staff with MANAGE_USERS only; never on the
 * shop, the customer's account or in e-mails — Saleor empties private metadata in e-mail
 * payloads). Bounded to the 100 latest notes.
 */
export async function addCustomerNote(
	session: StaffSession,
	number: number,
	raw: unknown,
	requestId: unknown,
): Promise<CustomerActionResult> {
	if (!session.can("customers.notes").allowed) return FORBIDDEN;
	const checked = checkNote(raw);
	if (!checked.ok) return { ok: false, message: checked.message, fieldErrors: { note: checked.message } };
	const id =
		typeof requestId === "string" && /^[A-Za-z0-9-]{16,64}$/.test(requestId)
			? requestId
			: crypto.randomUUID();
	return withLock(`customer:${number}`, async () => {
		const user = await loadCustomer(session, number);
		if (isResult(user)) return user;
		if (parseNotes(user.notes).some((note) => note.id === id))
			return { ok: true, message: "Note déjà enregistrée." };
		const value = addNote(user.notes, {
			v: 1,
			id,
			at: new Date().toISOString(),
			author: { id: session.identity.id, name: staffName(session) },
			text: checked.text,
		});
		const result = await session.saleor(StudioCustomerPrivateMetadataDocument, {
			variables: { id: user.id, input: [{ key: NOTES_KEY, value }] },
		});
		if (!result.ok || result.data.updatePrivateMetadata?.errors.length) return SALEOR_DOWN;
		audit("customers.note.added", who(session, number));
		return { ok: true, message: "Note ajoutée." };
	});
}

/** Removes a note (its author, or the owner). */
export async function removeCustomerNote(
	session: StaffSession,
	number: number,
	noteId: unknown,
): Promise<CustomerActionResult> {
	if (!session.can("customers.notes").allowed) return FORBIDDEN;
	if (typeof noteId !== "string" || noteId.length > 64) return { ok: false, message: "Note introuvable." };
	return withLock(`customer:${number}`, async () => {
		const user = await loadCustomer(session, number);
		if (isResult(user)) return user;
		const note = parseNotes(user.notes).find((entry) => entry.id === noteId);
		if (!note) return { ok: true, message: "Cette note n'existe plus." };
		if (note.author.id !== session.identity.id && !session.roles.has("owner"))
			return {
				ok: false,
				message: "Seule la personne qui a écrit la note (ou la propriétaire) peut la supprimer.",
			};
		const result = await session.saleor(StudioCustomerPrivateMetadataDocument, {
			variables: { id: user.id, input: [{ key: NOTES_KEY, value: removeNote(user.notes, noteId) }] },
		});
		if (!result.ok || result.data.updatePrivateMetadata?.errors.length) return SALEOR_DOWN;
		audit("customers.note.removed", who(session, number));
		return { ok: true, message: "Note supprimée." };
	});
}
