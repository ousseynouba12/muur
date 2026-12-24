"use server";

import { refresh } from "next/cache";
import {
	AccountUpdateDocument,
	PasswordChangeDocument,
	AccountAddressCreateDocument,
	AccountAddressUpdateDocument,
	AccountAddressDeleteDocument,
	AccountSetDefaultAddressDocument,
	AccountRequestDeletionDocument,
	type AddressInput,
	type CountryCode,
	AddressTypeEnum,
} from "@/gql/graphql";
import { mutate } from "@/lib/saleor";
import { getFormString, getFormStringOptional } from "@/ui/components/account/form-utils";
import type {
	AccountActionErrorKey,
	AccountActionResult,
} from "@/ui/components/account/account-action-result";

/**
 * Customers never see the backend's own wording: its text is English and names internals.
 * The raw error goes to the server log; the customer gets the shop's message.
 */
function unavailable(error: { type: string; message: string }): AccountActionResult {
	console.warn("[account] request failed", error.type, error.message);
	return { success: false, errorKey: "serviceUnavailable" };
}

const PASSWORD_REFUSALS: Partial<Record<string, AccountActionErrorKey>> = {
	INVALID_PASSWORD: "currentPasswordIncorrect",
	PASSWORD_TOO_SHORT: "passwordTooWeak",
	PASSWORD_TOO_SIMILAR: "passwordTooWeak",
	PASSWORD_TOO_COMMON: "passwordTooWeak",
	PASSWORD_ENTIRELY_NUMERIC: "passwordTooWeak",
};

function refused(
	errors: ReadonlyArray<{ code?: string | null; message?: string | null; field?: string | null }>,
	fallback: AccountActionErrorKey,
): AccountActionResult {
	console.warn(
		"[account] refused",
		errors.map((error) => [error.field, error.code, error.message]),
	);
	const specific = errors.map((error) => PASSWORD_REFUSALS[error.code ?? ""]).find(Boolean);
	return { success: false, errorKey: specific ?? fallback };
}

export async function updateProfile(formData: FormData): Promise<AccountActionResult> {
	const firstName = getFormString(formData, "firstName");
	const lastName = getFormString(formData, "lastName");

	const result = await mutate(AccountUpdateDocument, {
		variables: { input: { firstName, lastName } },
	});

	if (!result.ok) {
		return unavailable(result.error);
	}

	const errors = result.data.accountUpdate?.errors;
	if (errors?.length) {
		return refused(errors, "updateProfileFailed");
	}

	revalidateAccountLayout();
	return { success: true };
}

export async function changePassword(formData: FormData): Promise<AccountActionResult> {
	const oldPassword = getFormString(formData, "oldPassword");
	const newPassword = getFormString(formData, "newPassword");
	const confirmPassword = getFormString(formData, "confirmPassword");

	if (newPassword.length < 8) {
		return { success: false, errorKey: "passwordMinLength" };
	}

	if (newPassword !== confirmPassword) {
		return { success: false, errorKey: "passwordsMismatch" };
	}

	const result = await mutate(PasswordChangeDocument, {
		variables: { oldPassword, newPassword },
	});

	if (!result.ok) {
		return unavailable(result.error);
	}

	const errors = result.data.passwordChange?.errors;
	if (errors?.length) {
		return refused(errors, "changePasswordFailed");
	}

	return { success: true };
}

export async function createAddress(formData: FormData): Promise<AccountActionResult> {
	const input = extractAddressInput(formData);

	const result = await mutate(AccountAddressCreateDocument, {
		variables: { input },
	});

	if (!result.ok) {
		return unavailable(result.error);
	}

	const errors = result.data.accountAddressCreate?.errors;
	if (errors?.length) {
		return refused(errors, "createAddressFailed");
	}

	revalidateAccountLayout();
	return { success: true };
}

export async function updateAddress(formData: FormData): Promise<AccountActionResult> {
	const id = getFormString(formData, "id");
	const input = extractAddressInput(formData);

	const result = await mutate(AccountAddressUpdateDocument, {
		variables: { id, input },
	});

	if (!result.ok) {
		return unavailable(result.error);
	}

	const errors = result.data.accountAddressUpdate?.errors;
	if (errors?.length) {
		return refused(errors, "updateAddressFailed");
	}

	revalidateAccountLayout();
	return { success: true };
}

export async function deleteAddress(formData: FormData): Promise<AccountActionResult> {
	const id = getFormString(formData, "id");

	const result = await mutate(AccountAddressDeleteDocument, {
		variables: { id },
	});

	if (!result.ok) {
		return unavailable(result.error);
	}

	const errors = result.data.accountAddressDelete?.errors;
	if (errors?.length) {
		return refused(errors, "deleteAddressFailed");
	}

	revalidateAccountLayout();
	return { success: true };
}

export async function setDefaultAddress(formData: FormData): Promise<AccountActionResult> {
	const id = getFormString(formData, "id");
	const type = getFormString(formData, "type");

	const addressType = type === "BILLING" ? AddressTypeEnum.Billing : AddressTypeEnum.Shipping;

	const result = await mutate(AccountSetDefaultAddressDocument, {
		variables: { id, type: addressType },
	});

	if (!result.ok) {
		return unavailable(result.error);
	}

	const errors = result.data.accountSetDefaultAddress?.errors;
	if (errors?.length) {
		return refused(errors, "setDefaultAddressFailed");
	}

	revalidateAccountLayout();
	return { success: true };
}

export async function requestAccountDeletion(formData: FormData): Promise<AccountActionResult> {
	const redirectUrl = getFormString(formData, "redirectUrl");
	const channel = getFormStringOptional(formData, "channel");

	const result = await mutate(AccountRequestDeletionDocument, {
		variables: { redirectUrl, channel },
	});

	if (!result.ok) {
		return unavailable(result.error);
	}

	const errors = result.data.accountRequestDeletion?.errors;
	if (errors?.length) {
		return refused(errors, "deleteAccountFailed");
	}

	return { success: true };
}

/**
 * Account UI reads profile data from the layout-level AccountProvider (client context).
 *
 * Account data is auth-gated and rendered per user at request time — it is never in the
 * shared cache. `refresh()` re-renders this user's account route (layout provider included)
 * in the action response. The previous `revalidatePath(..., "layout")` purged the shared
 * account shells for every locale × channel × visitor on each profile edit.
 */
function revalidateAccountLayout() {
	refresh();
}

function extractAddressInput(formData: FormData): AddressInput {
	return {
		firstName: getFormStringOptional(formData, "firstName"),
		lastName: getFormStringOptional(formData, "lastName"),
		companyName: getFormStringOptional(formData, "companyName"),
		streetAddress1: getFormStringOptional(formData, "streetAddress1"),
		streetAddress2: getFormStringOptional(formData, "streetAddress2"),
		city: getFormStringOptional(formData, "city"),
		postalCode: getFormStringOptional(formData, "postalCode"),
		countryArea: getFormStringOptional(formData, "countryArea"),
		country: getFormStringOptional(formData, "country") as CountryCode | undefined,
		phone: getFormStringOptional(formData, "phone"),
	};
}
