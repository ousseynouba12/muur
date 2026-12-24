"use server";

import { revalidatePath } from "next/cache";
import { authorize, type StaffSession } from "@studio/lib/auth/session";
import type { Capability } from "@studio/lib/auth/permissions";
import { parseCatalogueNumber } from "@studio/lib/catalogue/ids";
import {
	addCustomerNote,
	createCustomer,
	deleteAddress,
	removeCustomerNote,
	saveAddress,
	setCustomerActive,
	setDefaultAddress,
	updateCustomer,
	type CustomerActionResult,
} from "@studio/lib/customers/operations";

/**
 * Customer mutations. Each action authorizes on the server with its own capability and takes the
 * customer by number only; the operation re-reads Saleor. Errors never echo personal data.
 */
const DENIED: Record<string, string> = {
	unauthenticated: "Votre session a expiré. Reconnectez-vous puis réessayez.",
	missing_permission: "Votre compte n'a pas l'autorisation de faire cette opération.",
	missing_role: "Votre compte n'a pas l'autorisation de faire cette opération.",
	reauthentication_required: "Confirmez votre mot de passe dans « Mon compte » puis réessayez.",
};

async function run(
	capability: Capability,
	rawNumber: unknown,
	task: (session: StaffSession, number: number) => Promise<CustomerActionResult>,
): Promise<CustomerActionResult> {
	const auth = await authorize(capability);
	if (!auth.ok) return { ok: false, message: DENIED[auth.reason] ?? DENIED.missing_permission! };
	const number = parseCatalogueNumber(rawNumber);
	if (number === null) return { ok: false, message: "Client introuvable." };
	try {
		const result = await task(auth.session, number);
		revalidatePath("/clients", "layout");
		return result;
	} catch (error) {
		console.error("[studio] customer action failed:", error instanceof Error ? error.name : "unknown");
		return {
			ok: false,
			message: "Une erreur inattendue est survenue. Rechargez la page pour vérifier avant de réessayer.",
		};
	}
}

export async function createCustomerAction(input: unknown): Promise<CustomerActionResult> {
	const auth = await authorize("customers.edit");
	if (!auth.ok) return { ok: false, message: DENIED[auth.reason] ?? DENIED.missing_permission! };
	try {
		const result = await createCustomer(auth.session, input);
		revalidatePath("/clients", "layout");
		return result;
	} catch (error) {
		console.error("[studio] customer action failed:", error instanceof Error ? error.name : "unknown");
		return {
			ok: false,
			message: "Une erreur inattendue est survenue. Vérifiez la liste des clients avant de réessayer.",
		};
	}
}

export async function updateCustomerAction(number: string, input: unknown) {
	return run("customers.edit", number, (session, n) => updateCustomer(session, n, input));
}

export async function setCustomerActiveAction(number: string, active: unknown) {
	return run("customers.deactivate", number, (session, n) => setCustomerActive(session, n, active === true));
}

export async function saveAddressAction(
	number: string,
	addressId: unknown,
	input: unknown,
	defaults: unknown,
) {
	return run("customers.edit", number, (session, n) =>
		saveAddress(session, n, addressId ?? null, input, defaults),
	);
}

export async function setDefaultAddressAction(number: string, addressId: unknown, type: unknown) {
	return run("customers.edit", number, (session, n) => setDefaultAddress(session, n, addressId, type));
}

export async function deleteAddressAction(number: string, addressId: unknown) {
	return run("customers.edit", number, (session, n) => deleteAddress(session, n, addressId));
}

export async function addCustomerNoteAction(number: string, text: unknown, requestId: unknown) {
	return run("customers.notes", number, (session, n) => addCustomerNote(session, n, text, requestId));
}

export async function removeCustomerNoteAction(number: string, noteId: unknown) {
	return run("customers.notes", number, (session, n) => removeCustomerNote(session, n, noteId));
}
