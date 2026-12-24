/**
 * Customer rules (pure). Saleor is the only record: accounts (global), the native account ↔
 * order link, Saleor's payment totals per order. Nothing here matches people by name, e-mail or
 * phone: an order belongs to a customer only when Saleor links it to the account.
 */
import { searchable, SALEOR_ID } from "@studio/lib/catalogue/ids";

export const CONTACT_PHONE_KEY = "murideen.contact.phone";
export const NOTES_KEY = "murideen.customer.notes";
/** Notes kept per customer (oldest dropped) and their length: about 100 KB at most. */
export const NOTES_MAX = 100;
export const NOTE_LENGTH = 1000;

/* -------------------------------------------------------------------- phones */

/**
 * E.164 (+221771234567) from what a merchant types. Senegalese numbers may be typed without the
 * country code (77 123 45 67, 33 822 00 00). Anything else needs its + country code.
 */
export function normalizePhone(raw: string | null | undefined): string | null {
	if (!raw) return null;
	let text = raw.trim().replace(/[\s.\-()/]/g, "");
	if (text.startsWith("00")) text = `+${text.slice(2)}`;
	if (/^\+\d{8,15}$/.test(text)) return text.startsWith("+2210") ? null : text;
	if (/^[37]\d{8}$/.test(text)) return `+221${text}`;
	return null;
}

/** "+221 77 123 45 67" for Senegal, "+33 6 12 34 56 78"-like grouping otherwise. */
export function formatPhone(e164: string): string {
	const senegal = /^\+221(\d{2})(\d{3})(\d{2})(\d{2})$/.exec(e164);
	if (senegal) return `+221 ${senegal[1]} ${senegal[2]} ${senegal[3]} ${senegal[4]}`;
	// Other countries: country code (1 to 3 digits, guessed from the length), then pairs, an odd
	// leading digit apart (+33 6 12 34 56 78).
	const digits = e164.slice(1);
	const codeLength =
		digits.startsWith("1") || digits.startsWith("7")
			? 1
			: /^(2[0-9]|3[578]|42|50|59|67|68|69|8[0578]|96|97|99)/.test(digits)
				? 3
				: 2;
	const code = digits.slice(0, codeLength);
	const rest = digits.slice(codeLength);
	const head = rest.length % 2 === 1 ? [rest[0]!] : [];
	const pairs = rest.slice(head.length).match(/\d{2}/g) ?? [];
	return `+${code} ${[...head, ...pairs].join(" ")}`;
}

/** WhatsApp click-to-chat link (opens WhatsApp; nothing is sent automatically). */
export function whatsappLink(e164: string | null): string | null {
	return e164 ? `https://wa.me/${e164.slice(1)}` : null;
}

/* ------------------------------------------------------------------ identity */

export function fullName(person: { firstName?: string | null; lastName?: string | null }): string {
	return [person.firstName, person.lastName]
		.map((part) => part?.trim())
		.filter(Boolean)
		.join(" ");
}

export function initials(person: {
	firstName?: string | null;
	lastName?: string | null;
	email?: string | null;
}): string {
	const letters = [person.firstName, person.lastName]
		.map((part) => part?.trim()?.[0] ?? "")
		.join("")
		.toLocaleUpperCase("fr");
	return letters || (person.email?.[0]?.toLocaleUpperCase("fr") ?? "?");
}

/* ------------------------------------------------------------------- figures */

/** Orders that count as purchases: placed and not cancelled (drafts and expired ones excluded). */
const NOT_QUALIFYING = new Set(["CANCELED", "EXPIRED", "DRAFT"]);
export const qualifies = (status: string) => !NOT_QUALIFYING.has(status);

export type CustomerOrderInput = { created: string; status: string; held?: number | null };

export type CustomerStats = {
	/** Placed orders, cancelled / expired / draft ones excluded. */
	orders: number;
	/** Date of the last placed order. */
	lastOrderAt: string | null;
	/**
	 * Money actually received and kept (Saleor's charged − refunded) over every order of the
	 * channel, cancelled ones included (money still held counts until refunded).
	 */
	spent: number;
	recurring: boolean;
};

export function customerStats(orders: readonly CustomerOrderInput[]): CustomerStats {
	const placed = orders.filter((order) => qualifies(order.status));
	const lastOrderAt = placed.reduce<string | null>(
		(latest, order) => (!latest || order.created > latest ? order.created : latest),
		null,
	);
	const spent = orders.reduce((sum, order) => sum + (order.held ?? 0), 0);
	return { orders: placed.length, lastOrderAt, spent, recurring: placed.length >= 2 };
}

/* ---------------------------------------------------------------- list views */

export const CUSTOMER_VIEWS = {
	recurrents: { label: "Récurrents" },
	"sans-commande": { label: "Sans commande" },
} as const;
export type CustomerView = keyof typeof CUSTOMER_VIEWS;
export const CUSTOMER_PAGE_SIZES = [25, 50, 100] as const;
export const DEFAULT_CUSTOMER_PAGE_SIZE = 25;

export type CustomerListParams = {
	q?: string;
	vue?: CustomerView;
	page?: number;
	par?: (typeof CUSTOMER_PAGE_SIZES)[number];
};

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

export function parseCustomerListParams(
	raw: Record<string, string | string[] | undefined>,
): CustomerListParams {
	const vue = first(raw.vue);
	const page = Number(first(raw.page));
	const par = Number(first(raw.par));
	return {
		q: first(raw.q)?.trim().slice(0, 100) || undefined,
		vue: vue && vue in CUSTOMER_VIEWS ? (vue as CustomerView) : undefined,
		page: Number.isInteger(page) && page > 1 && page < 100_000 ? page : undefined,
		par: (CUSTOMER_PAGE_SIZES as readonly number[]).includes(par)
			? (par as CustomerListParams["par"])
			: undefined,
	};
}

export function customerListHref(
	params: CustomerListParams,
	changes: Partial<Record<keyof CustomerListParams, string | number | undefined>> = {},
): string {
	const merged: Record<string, string | number | undefined> = { ...params, ...changes };
	if ("vue" in changes || "q" in changes || "par" in changes) merged.page = changes.page;
	const query = new URLSearchParams();
	for (const key of ["q", "vue", "par", "page"] as const) {
		const value = merged[key];
		if (value !== undefined && value !== "") query.set(key, String(value));
	}
	const search = query.toString();
	return search ? `/clients?${search}` : "/clients";
}

export type SearchableCustomer = {
	firstName: string;
	lastName: string;
	email: string;
	phone: string | null;
	stats: { orders: number; recurring: boolean } | null;
};

/**
 * Name and e-mail (accents and case ignored, word by word) or phone (digits, with or without
 * the country code). Views need the order figures; without them they show nothing.
 */
export function filterCustomers<T extends SearchableCustomer>(
	rows: readonly T[],
	params: CustomerListParams,
): T[] {
	const text = params.q ? searchable(params.q) : "";
	const words = text.split(/\s+/).filter(Boolean);
	const digits = (params.q ?? "").replace(/\D/g, "");
	return rows.filter((row) => {
		if (params.vue === "recurrents" && !row.stats?.recurring) return false;
		if (params.vue === "sans-commande" && (!row.stats || row.stats.orders > 0)) return false;
		if (!text) return true;
		const haystack = searchable(`${row.firstName} ${row.lastName} ${row.email}`);
		if (words.every((word) => haystack.includes(word))) return true;
		if (digits.length >= 4 && row.phone) {
			const phone = row.phone.replace(/\D/g, "");
			return phone.includes(digits) || phone.includes(digits.replace(/^0+/, ""));
		}
		return false;
	});
}

/* --------------------------------------------------------------------- notes */

export type CustomerNote = {
	v: 1;
	id: string;
	at: string;
	author: { id: string; name: string };
	text: string;
};

export function parseNotes(raw: string | null | undefined): CustomerNote[] {
	if (!raw) return [];
	try {
		const value = JSON.parse(raw) as unknown;
		return Array.isArray(value)
			? value.filter(
					(note): note is CustomerNote =>
						Boolean(note) &&
						typeof note === "object" &&
						(note as CustomerNote).v === 1 &&
						typeof (note as CustomerNote).text === "string",
				)
			: [];
	} catch {
		return [];
	}
}

export function checkNote(raw: unknown): { ok: true; text: string } | { ok: false; message: string } {
	const text = typeof raw === "string" ? raw.replace(/\r\n?/g, "\n").trim() : "";
	if (!text) return { ok: false, message: "Écrivez la note." };
	if (text.length > NOTE_LENGTH) return { ok: false, message: `${NOTE_LENGTH} caractères au maximum.` };
	return { ok: true, text };
}

/** Newest first, bounded (the oldest notes beyond the limit are dropped). */
export function addNote(raw: string | null | undefined, note: CustomerNote): string {
	return JSON.stringify(
		[note, ...parseNotes(raw).filter((existing) => existing.id !== note.id)].slice(0, NOTES_MAX),
	);
}

export function removeNote(raw: string | null | undefined, id: string): string {
	return JSON.stringify(parseNotes(raw).filter((note) => note.id !== id));
}

/* -------------------------------------------------------------- browser input */

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const text = (value: unknown, max: number) =>
	typeof value === "string"
		? value
				.replace(/\s+/g, " ")
				.trim()
				.slice(0, max + 1)
		: "";

export type CleanCustomer = {
	firstName: string;
	lastName: string;
	email: string;
	phone: string | null;
	requestId: string | null;
};

/** Create (with e-mail) or edit (names and phone only: the e-mail is read-only after creation). */
export function checkCustomerForm(
	raw: unknown,
	mode: "create" | "update",
): { ok: true; value: CleanCustomer } | { ok: false; fieldErrors: Record<string, string> } {
	const input = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
	const firstName = text(input.firstName, 150);
	const lastName = text(input.lastName, 150);
	const email = text(input.email, 254).toLowerCase();
	const phoneRaw = text(input.phone, 40);
	const phone = phoneRaw ? normalizePhone(phoneRaw) : null;
	const fieldErrors: Record<string, string> = {};
	if (!firstName) fieldErrors.firstName = "Indiquez le prénom.";
	else if (firstName.length > 150) fieldErrors.firstName = "150 caractères au maximum.";
	if (!lastName) fieldErrors.lastName = "Indiquez le nom.";
	else if (lastName.length > 150) fieldErrors.lastName = "150 caractères au maximum.";
	if (mode === "create") {
		if (!email) fieldErrors.email = "Indiquez l'adresse e-mail : elle est obligatoire pour un compte client.";
		else if (email.length > 254 || !EMAIL.test(email)) fieldErrors.email = "Adresse e-mail invalide.";
	}
	if (phoneRaw && !phone)
		fieldErrors.phone =
			"Numéro invalide : 9 chiffres pour le Sénégal (77 123 45 67), sinon l'indicatif + pays.";
	if (Object.keys(fieldErrors).length > 0) return { ok: false, fieldErrors };
	const requestId =
		typeof input.requestId === "string" && /^[A-Za-z0-9-]{16,64}$/.test(input.requestId)
			? input.requestId
			: null;
	return { ok: true, value: { firstName, lastName, email, phone, requestId } };
}

export type CleanAddress = {
	firstName: string;
	lastName: string;
	companyName: string;
	streetAddress1: string;
	streetAddress2: string;
	city: string;
	postalCode: string;
	countryArea: string;
	country: string;
	phone: string;
};

/** Address fields as typed (Saleor validates them per country; its answer is translated). */
export function checkAddress(
	raw: unknown,
): { ok: true; value: CleanAddress } | { ok: false; fieldErrors: Record<string, string> } {
	const input = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
	const value: CleanAddress = {
		firstName: text(input.firstName, 256),
		lastName: text(input.lastName, 256),
		companyName: text(input.companyName, 256),
		streetAddress1: text(input.streetAddress1, 256),
		streetAddress2: text(input.streetAddress2, 256),
		city: text(input.city, 256),
		postalCode: text(input.postalCode, 20),
		countryArea: text(input.countryArea, 128),
		country: text(input.country, 2).toUpperCase(),
		phone: "",
	};
	const fieldErrors: Record<string, string> = {};
	if (!value.firstName) fieldErrors.firstName = "Indiquez le prénom.";
	if (!value.lastName) fieldErrors.lastName = "Indiquez le nom.";
	if (!value.streetAddress1) fieldErrors.streetAddress1 = "Indiquez l'adresse.";
	if (!value.city) fieldErrors.city = "Indiquez la ville.";
	if (!/^[A-Z]{2}$/.test(value.country)) fieldErrors.country = "Choisissez le pays.";
	for (const [key, field] of Object.entries(value))
		if (field.length > (key === "postalCode" ? 20 : 256)) fieldErrors[key] = "Trop long.";
	const phoneRaw = text(input.phone, 40);
	if (phoneRaw) {
		const phone = normalizePhone(phoneRaw);
		if (!phone)
			fieldErrors.phone =
				"Numéro invalide : 9 chiffres pour le Sénégal (77 123 45 67), sinon l'indicatif + pays.";
		else value.phone = phone;
	}
	return Object.keys(fieldErrors).length > 0 ? { ok: false, fieldErrors } : { ok: true, value };
}

export const isSaleorId = (value: unknown): value is string =>
	typeof value === "string" && SALEOR_ID.test(value);
