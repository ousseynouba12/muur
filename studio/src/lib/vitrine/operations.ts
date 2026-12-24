import "server-only";

import { createHmac, timingSafeEqual } from "node:crypto";
import {
	VitrineFileUploadDocument,
	VitrineMetadataDeleteDocument,
	VitrineMetadataUpdateDocument,
	VitrineSettlementAuditDocument,
	VitrineSettlementUpdateDocument,
} from "@studio/gql/graphql";
import { audit } from "@studio/lib/audit";
import type { Capability } from "@studio/lib/auth/permissions";
import type { StaffSession } from "@studio/lib/auth/session";
import { getStudioEnv } from "@studio/lib/env";
import { withLock } from "@studio/lib/orders/lock";
import {
	LIMITS,
	STOREFRONT_SETTINGS_KEYS,
	isSafeImageUrl,
	newRevision,
	serializeSection,
	type StorefrontSettings,
} from "@/lib/merchant-settings/storefront";
import {
	SETTLEMENT_AUDIT_MAX_ENTRIES,
	SETTLEMENT_AUDIT_METADATA_KEY,
	SETTLEMENT_METADATA_KEYS,
	diffSettlementSettings,
	toSettlementMetadataInput,
	type SettlementAuditEntry,
} from "@/lib/merchant-settings/settlement";
import {
	VITRINE_IMAGE,
	checkAbout,
	checkAnnouncement,
	checkContact,
	checkFeaturedCollections,
	checkFeaturedProducts,
	checkHero,
	checkSettlement,
	imageInfo,
	isVitrineImageLayout,
	stripImageMetadata,
	type FieldErrors,
} from "./rules";
import {
	CONTACT_KEYS,
	SETTLEMENT_KEYS,
	fingerprint,
	readVitrineCollections,
	readVitrineProductsByIds,
	readVitrineState,
	type VitrineState,
} from "./service";

export type VitrineResult =
	| { ok: true; message: string; revision: string | null; rev?: string; fingerprint?: string }
	| {
			ok: false;
			message: string;
			fieldErrors?: FieldErrors;
			/** The form is older than what Saleor holds: reload before saving. */
			stale?: boolean;
			/** Payment methods: the change needs the merchant's explicit confirmation. */
			needsConfirmation?: boolean;
			/** WhatsApp: the previous and proposed numbers to confirm (owner only). */
			whatsappChange?: { before: string; after: string; token: string };
	  };

const DENIED: VitrineResult = {
	ok: false,
	message: "Votre compte n'a pas l'autorisation de modifier cette section.",
};
const SALEOR_DOWN: VitrineResult = {
	ok: false,
	message: "Le service est momentanément indisponible. Rien n'a été enregistré : réessayez dans un instant.",
};
const STALE: VitrineResult = {
	ok: false,
	stale: true,
	message:
		"Cette section a été modifiée entre-temps (autre onglet ou autre personne). Rechargez la page pour repartir de la version enregistrée.",
};

type JsonSection = "hero" | "announcement" | "featuredCollections" | "featuredProducts" | "about";

const SECTION_LABEL: Record<JsonSection, string> = {
	hero: "Bannière principale",
	announcement: "Bandeau d'annonce",
	featuredCollections: "Collections à la une",
	featuredProducts: "À découvrir",
	about: "À propos de la marque",
};

/** Which capability edits each section (catalogue pickers need MANAGE_PRODUCTS). */
export const SECTION_CAPABILITY: Record<JsonSection, Capability> = {
	hero: "vitrine.merchandising",
	announcement: "vitrine.edit",
	featuredCollections: "vitrine.merchandising",
	featuredProducts: "vitrine.merchandising",
	about: "vitrine.edit",
};

function rejected(session: StaffSession, section: string, reason: string) {
	audit("vitrine.action.rejected", { userId: session.identity.id, section, reason });
}

async function loadState(session: StaffSession): Promise<VitrineState | VitrineResult> {
	const state = await readVitrineState(session);
	if (state.status === "forbidden") return DENIED;
	if (state.status !== "ok") return SALEOR_DOWN;
	return state.data;
}

const isResult = (value: VitrineState | VitrineResult): value is VitrineResult => "ok" in value;

/** One `updateMetadata` call: the section's own keys plus the shared revision, nothing else. */
async function writeKeys(
	session: StaffSession,
	channelId: string,
	entries: { key: string; value: string }[],
	section: string,
): Promise<{ ok: true; revision: string } | { ok: false; result: VitrineResult }> {
	const revision = newRevision();
	const written = await session.saleor(VitrineMetadataUpdateDocument, {
		variables: {
			id: channelId,
			input: [...entries, { key: STOREFRONT_SETTINGS_KEYS.revision, value: revision }],
		},
	});
	if (!written.ok || written.data.updateMetadata?.errors.length) {
		audit("vitrine.action.failed", { userId: session.identity.id, section });
		return {
			ok: false,
			result:
				!written.ok && written.error.kind === "forbidden"
					? {
							ok: false,
							message:
								"Votre compte n'a pas l'autorisation d'enregistrer ce réglage (autorisation « Canaux » requise).",
						}
					: { ok: false, message: "L'enregistrement a échoué. Rien n'a été modifié : réessayez." },
		};
	}
	return { ok: true, revision };
}

/**
 * Save one JSON section: authorization, stale check against Saleor (under a lock), write of that
 * key only. `build` validates against the fresh state and returns the value to store.
 */
async function saveSection(
	session: StaffSession,
	capability: Capability,
	section: JsonSection,
	expectedRev: unknown,
	build: (state: VitrineState) => Promise<{ ok: true; value: Record<string, unknown> } | VitrineResult>,
): Promise<VitrineResult> {
	if (!session.can(capability).allowed) {
		rejected(session, section, "forbidden");
		return DENIED;
	}
	return withLock(`vitrine:${section}`, async () => {
		const state = await loadState(session);
		if (isResult(state)) return state;
		if ((state.settings[section]?.rev ?? "none") !== expectedRev) {
			rejected(session, section, "stale");
			return STALE;
		}
		const built = await build(state);
		if ("ok" in built && built.ok === false) return built;
		const rev = newRevision();
		const value = (built as { value: Record<string, unknown> }).value;
		const written = await writeKeys(
			session,
			state.channel.id,
			[{ key: STOREFRONT_SETTINGS_KEYS[section], value: serializeSection({ rev, ...value }) }],
			section,
		);
		if (!written.ok) return written.result;
		audit("vitrine.section.saved", { userId: session.identity.id, section });
		return { ok: true, message: `${SECTION_LABEL[section]} enregistrée.`, revision: written.revision, rev };
	});
}

/* ----------------------------------------------------------------- images */

const imageToken = (url: string) =>
	createHmac("sha256", getStudioEnv().sessionSecret).update(`vitrine-image:${url}`).digest("base64url");

function validToken(url: string, token: string | undefined): boolean {
	if (!token) return false;
	const expected = Buffer.from(imageToken(url));
	const given = Buffer.from(token);
	return expected.length === given.length && timingSafeEqual(expected, given);
}

/**
 * An image may be saved only if it is the one already saved, or one this Studio uploaded (signed
 * reference): never an arbitrary outside URL.
 */
function acceptImage(url: string, token: string | undefined, current: string | null | undefined): boolean {
	return isSafeImageUrl(url) && (url === current || validToken(url, token));
}

export type UploadResult =
	| { ok: true; url: string; token: string; width: number; height: number }
	| { ok: false; message: string };

/**
 * Hero / About photograph → Saleor's file storage. Checked from the file's own bytes (JPEG, PNG
 * or WebP, 5 MB, minimum size of that layout — `VITRINE_IMAGE`), stripped of embedded metadata (EXIF, GPS position) —
 * pixels untouched. Nothing is published: the merchant still has to save the section.
 */
export async function uploadVitrineImage(
	session: StaffSession,
	file: unknown,
	layout: unknown = "hero",
): Promise<UploadResult> {
	if (!session.can("vitrine.edit").allowed) return { ok: false, message: DENIED.message };
	if (!isVitrineImageLayout(layout)) return { ok: false, message: "Choisissez une image." };
	const minimum = VITRINE_IMAGE.layouts[layout];
	if (!(file instanceof Blob) || file.size === 0) return { ok: false, message: "Choisissez une image." };
	if (file.size > VITRINE_IMAGE.maxBytes)
		return { ok: false, message: "Image trop lourde (5 Mo au maximum)." };
	const bytes = new Uint8Array(await file.arrayBuffer());
	const info = imageInfo(bytes);
	if (!info) return { ok: false, message: "Format non accepté : utilisez une photo JPEG, PNG ou WebP." };
	if (info.width < minimum.minWidth || info.height < minimum.minHeight)
		return {
			ok: false,
			message: `Image trop petite (${info.width} × ${info.height} px) : au moins ${minimum.minWidth} × ${minimum.minHeight} px pour rester nette sur grand écran.`,
		};
	const clean = stripImageMetadata(bytes, info.format);
	const type = { jpeg: "image/jpeg", png: "image/png", webp: "image/webp" }[info.format];
	const extension = info.format === "jpeg" ? "jpg" : info.format;
	const result = await session.saleor(VitrineFileUploadDocument, {
		variables: { file: null },
		uploads: { file: { file: new Blob([clean], { type }), filename: `vitrine.${extension}` } },
	});
	const url = result.ok ? result.data.fileUpload?.uploadedFile?.url : undefined;
	if (!result.ok || result.data.fileUpload?.errors.length || !url || !isSafeImageUrl(url)) {
		audit("vitrine.action.failed", { userId: session.identity.id, section: "image" });
		return { ok: false, message: "L'image n'a pas pu être envoyée. Réessayez." };
	}
	audit("vitrine.image.uploaded", { userId: session.identity.id, bytes: clean.length });
	return { ok: true, url, token: imageToken(url), width: info.width, height: info.height };
}

/* --------------------------------------------------------------- sections */

/** Ids newly added must be visible in the channel; ones already saved may stay (shown as unavailable). */
function newlyUnavailable(
	ids: readonly string[],
	previous: readonly string[],
	isAvailable: (id: string) => boolean,
): string[] {
	return ids.filter((id) => !previous.includes(id) && !isAvailable(id));
}

export async function saveHero(session: StaffSession, raw: unknown): Promise<VitrineResult> {
	const input = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
	const checked = checkHero(input.value);
	if (!checked.ok) return checked;
	return saveSection(session, "vitrine.merchandising", "hero", input.rev, async (state) => {
		const value = checked.value;
		const current = state.settings.hero;
		if (value.destination.type === "collection") {
			const target = value.destination.collectionId;
			const collections = await readVitrineCollections(session, state.channel.id);
			if (collections.status !== "ok") return collections.status === "forbidden" ? DENIED : SALEOR_DOWN;
			const found = collections.data.find((collection) => collection.id === target);
			const unchanged =
				current?.destination.type === "collection" && current.destination.collectionId === target;
			if (!found || (found.availability !== "available" && !unchanged))
				return {
					ok: false,
					message:
						"Cette collection n'est pas visible sur la boutique : publiez-la ou choisissez-en une autre.",
					fieldErrors: { destination: "Collection non publiée dans la boutique." },
				};
		}
		if (value.image && !acceptImage(value.image.url, value.image.token, current?.image?.url))
			return {
				ok: false,
				message: "Image invalide : choisissez-la à nouveau.",
				fieldErrors: { image: "Image invalide." },
			};
		return {
			ok: true,
			value: {
				heading: value.heading,
				subheading: value.subheading,
				ctaLabel: value.ctaLabel,
				destination: value.destination,
				imageSource: value.imageSource,
				// Saved even when another source is shown, so « Image personnalisée » can come back.
				image: value.image
					? { url: value.image.url, alt: value.image.alt, position: value.image.position }
					: null,
			},
		};
	});
}

export async function saveAnnouncement(session: StaffSession, raw: unknown): Promise<VitrineResult> {
	const input = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
	const checked = checkAnnouncement(input.value);
	if (!checked.ok) return checked;
	return saveSection(session, "vitrine.edit", "announcement", input.rev, async () => ({
		ok: true,
		value: checked.value,
	}));
}

export async function saveFeaturedCollections(session: StaffSession, raw: unknown): Promise<VitrineResult> {
	const input = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
	const checked = checkFeaturedCollections(input.value);
	if (!checked.ok) return checked;
	return saveSection(session, "vitrine.merchandising", "featuredCollections", input.rev, async (state) => {
		const collections = await readVitrineCollections(session, state.channel.id);
		if (collections.status !== "ok") return collections.status === "forbidden" ? DENIED : SALEOR_DOWN;
		const byId = new Map(collections.data.map((collection) => [collection.id, collection]));
		const refused = newlyUnavailable(
			checked.value.collectionIds,
			state.settings.featuredCollections?.collectionIds ?? [],
			(id) => byId.get(id)?.availability === "available",
		);
		if (refused.length > 0)
			return {
				ok: false,
				message: `${refused.map((id) => `« ${byId.get(id)?.name ?? "Collection supprimée"} »`).join(", ")} n'est pas visible sur la boutique : publiez-la d'abord ou retirez-la.`,
				fieldErrors: { selection: "Collection non publiée." },
			};
		return { ok: true, value: checked.value };
	});
}

export async function saveFeaturedProducts(session: StaffSession, raw: unknown): Promise<VitrineResult> {
	const input = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
	const checked = checkFeaturedProducts(input.value);
	if (!checked.ok) return checked;
	return saveSection(session, "vitrine.merchandising", "featuredProducts", input.rev, async (state) => {
		const previous = state.settings.featuredProducts?.productIds ?? [];
		const added = checked.value.productIds.filter((id) => !previous.includes(id));
		if (added.length > 0) {
			const read = await readVitrineProductsByIds(session, state.channel, added);
			if (read.status !== "ok") return read.status === "forbidden" ? DENIED : SALEOR_DOWN;
			const refused = [
				...read.data.products
					.filter((product) => product.availability !== "available")
					.map((product) => `« ${product.name} »`),
				...read.data.missing.map(() => "une création introuvable"),
			];
			if (refused.length > 0)
				return {
					ok: false,
					message: `${refused.join(", ")} : non visible sur la boutique. Publiez-la d'abord ou retirez-la de la sélection.`,
					fieldErrors: { selection: "Création non visible." },
				};
		}
		return { ok: true, value: checked.value };
	});
}

export async function saveAbout(session: StaffSession, raw: unknown): Promise<VitrineResult> {
	const input = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
	const checked = checkAbout(input.value);
	if (!checked.ok) return checked;
	return saveSection(session, "vitrine.edit", "about", input.rev, async (state) => {
		const value = checked.value;
		if (value.image && !acceptImage(value.image.url, value.image.token, state.settings.about?.image?.url))
			return {
				ok: false,
				message: "Image invalide : choisissez-la à nouveau.",
				fieldErrors: { image: "Image invalide." },
			};
		return {
			ok: true,
			value: {
				title: value.title,
				intro: value.intro,
				body: value.body,
				image: value.image ? { url: value.image.url, alt: value.image.alt } : null,
			},
		};
	});
}

/** « Revenir au contenu par défaut »: removes that section's key only. */
export async function resetSection(session: StaffSession, raw: unknown): Promise<VitrineResult> {
	const input = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
	const section = input.section;
	if (
		section !== "hero" &&
		section !== "announcement" &&
		section !== "featuredCollections" &&
		section !== "featuredProducts" &&
		section !== "about"
	)
		return { ok: false, message: "Section inconnue." };
	if (!session.can(SECTION_CAPABILITY[section]).allowed) {
		rejected(session, section, "forbidden");
		return DENIED;
	}
	return withLock(`vitrine:${section}`, async () => {
		const state = await loadState(session);
		if (isResult(state)) return state;
		if ((state.settings[section]?.rev ?? "none") !== input.rev) return STALE;
		if (!state.settings[section])
			return { ok: true, message: "Cette section affiche déjà le contenu par défaut.", revision: null };
		const revision = newRevision();
		const result = await session.saleor(VitrineMetadataDeleteDocument, {
			variables: {
				id: state.channel.id,
				keys: [STOREFRONT_SETTINGS_KEYS[section]],
				input: [{ key: STOREFRONT_SETTINGS_KEYS.revision, value: revision }],
			},
		});
		if (
			!result.ok ||
			result.data.deleteMetadata?.errors.length ||
			result.data.updateMetadata?.errors.length
		) {
			audit("vitrine.action.failed", { userId: session.identity.id, section });
			return { ok: false, message: "La réinitialisation a échoué. Rien n'a été modifié : réessayez." };
		}
		audit("vitrine.section.reset", { userId: session.identity.id, section });
		return { ok: true, message: "Contenu par défaut rétabli.", revision, rev: "none" };
	});
}

/* ---------------------------------------------------------------- contact */

/** Reads the private change log (field names only) and appends one entry. */
async function appendPrivateLog(
	session: StaffSession,
	state: VitrineState,
	changed: string[],
): Promise<{ ok: true; value: string } | { ok: false }> {
	const audited = await session.saleor(VitrineSettlementAuditDocument, {
		variables: { slug: state.channel.slug },
	});
	if (!audited.ok) return { ok: false };
	let log: SettlementAuditEntry[] = [];
	if (audited.data.channel?.privateMetafield) {
		try {
			const parsed: unknown = JSON.parse(audited.data.channel.privateMetafield);
			if (Array.isArray(parsed)) log = parsed as SettlementAuditEntry[];
		} catch {
			log = [];
		}
	}
	log = [...log, { at: new Date().toISOString(), actor: session.identity.id, changed }].slice(
		-SETTLEMENT_AUDIT_MAX_ENTRIES,
	);
	return { ok: true, value: JSON.stringify(log) };
}

const REAUTH_MESSAGE =
	"Par sécurité, confirmez votre mot de passe dans « Mon compte » (valable 5 minutes), puis enregistrez à nouveau.";

/**
 * « Contact et réseaux » (owner). The WhatsApp number receives customers' payment proofs, so
 * changing it is treated like a payment setting: owner with a recent sign-in, explicit
 * confirmation of the previous and proposed numbers, and an entry in the private change log.
 */
export async function saveContact(session: StaffSession, raw: unknown): Promise<VitrineResult> {
	if (!session.can("vitrine.contact").allowed) {
		rejected(session, "contact", "forbidden");
		return DENIED;
	}
	const input = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
	const checked = checkContact(input.value);
	if (!checked.ok) return checked;
	return withLock("vitrine:contact", async () => {
		const state = await loadState(session);
		if (isResult(state)) return state;
		if (fingerprint(state.raw, CONTACT_KEYS) !== input.fingerprint) {
			rejected(session, "contact", "stale");
			return STALE;
		}
		const value = checked.value;
		const whatsappChanged = (state.settlement.whatsapp ?? null) !== value.whatsapp;
		let privateLog: string | null = null;
		if (whatsappChanged) {
			const sensitive = session.can("settlement.manage");
			if (!sensitive.allowed) {
				rejected(session, "contact.whatsapp", sensitive.reason);
				return {
					ok: false,
					message: sensitive.reason === "reauthentication_required" ? REAUTH_MESSAGE : DENIED.message,
					fieldErrors: { whatsapp: "Confirmation de votre mot de passe requise pour changer ce numéro." },
				};
			}
			// The merchant must have seen and confirmed exactly this new number.
			if (input.confirmed !== true || input.confirmedWhatsapp !== (value.whatsapp ?? ""))
				return {
					ok: false,
					needsConfirmation: true,
					message: "Confirmez le nouveau numéro WhatsApp avant de l'enregistrer.",
					whatsappChange: {
						before: state.settlement.whatsapp ? formatPhone(state.settlement.whatsapp) : "—",
						after: value.whatsapp ? formatPhone(value.whatsapp) : "—",
						token: value.whatsapp ?? "",
					},
				};
			const log = await appendPrivateLog(session, state, ["whatsapp"]);
			if (!log.ok) return SALEOR_DOWN;
			privateLog = log.value;
		}
		const revision = newRevision();
		const entries = [
			{ key: SETTLEMENT_METADATA_KEYS.whatsapp, value: value.whatsapp ?? "" },
			{ key: STOREFRONT_SETTINGS_KEYS.instagram, value: value.instagram ?? "" },
			{ key: STOREFRONT_SETTINGS_KEYS.tiktok, value: value.tiktok ?? "" },
			{ key: STOREFRONT_SETTINGS_KEYS.email, value: value.email ?? "" },
		];
		let loggedPrivately = false;
		if (privateLog !== null) {
			const written = await session.saleor(VitrineSettlementUpdateDocument, {
				variables: {
					id: state.channel.id,
					input: [...entries, { key: STOREFRONT_SETTINGS_KEYS.revision, value: revision }],
					audit: [{ key: SETTLEMENT_AUDIT_METADATA_KEY, value: privateLog }],
				},
			});
			if (!written.ok || written.data.updateMetadata?.errors.length) {
				audit("vitrine.action.failed", { userId: session.identity.id, section: "contact" });
				return { ok: false, message: "L'enregistrement a échoué. Rien n'a été modifié : réessayez." };
			}
			loggedPrivately = !written.data.updatePrivateMetadata?.errors.length;
		} else {
			const written = await writeKeys(session, state.channel.id, entries, "contact");
			if (!written.ok) return written.result;
		}
		const changed = entries
			.filter((entry) => (state.raw[entry.key] ?? "") !== entry.value)
			.map((entry) => entry.key.split(".").pop());
		audit("vitrine.section.saved", { userId: session.identity.id, section: "contact", changed });
		// Sensitive change: its own event (never the numbers themselves).
		if (whatsappChanged)
			audit("vitrine.whatsapp.updated", { userId: session.identity.id, privateLog: loggedPrivately });
		const raw = { ...state.raw, ...Object.fromEntries(entries.map((entry) => [entry.key, entry.value])) };
		return {
			ok: true,
			message: whatsappChanged
				? "Contact et réseaux enregistrés. Le nouveau numéro WhatsApp s'applique aux prochaines commandes."
				: "Contact et réseaux enregistrés.",
			revision,
			fingerprint: fingerprint(raw, CONTACT_KEYS),
		};
	});
}

/* ---------------------------------------------------- moyens de règlement */

export type SettlementChange = { field: string; label: string; before: string; after: string };

const FIELD_LABEL: Record<string, string> = {
	"wave.enabled": "Wave",
	"wave.phone": "Numéro Wave",
	"wave.holderName": "Titulaire du compte Wave",
	"orangeMoney.enabled": "Orange Money",
	"orangeMoney.phone": "Numéro Orange Money",
	"orangeMoney.holderName": "Titulaire du compte Orange Money",
};

export async function saveSettlement(
	session: StaffSession,
	raw: unknown,
): Promise<VitrineResult & { changes?: SettlementChange[] }> {
	const allowed = session.can("settlement.manage");
	if (!allowed.allowed) {
		rejected(session, "settlement", allowed.reason);
		return {
			ok: false,
			message: allowed.reason === "reauthentication_required" ? REAUTH_MESSAGE : DENIED.message,
		};
	}
	const input = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
	return withLock("vitrine:settlement", async () => {
		const state = await loadState(session);
		if (isResult(state)) return state;
		if (fingerprint(state.raw, SETTLEMENT_KEYS) !== input.fingerprint) {
			rejected(session, "settlement", "stale");
			return STALE;
		}
		const checked = checkSettlement(input.value, state.settlement.whatsapp);
		if (!checked.ok) return checked;
		const changed = diffSettlementSettings(state.settlement, checked.value).filter(
			(field) => field !== "whatsapp",
		);
		if (changed.length === 0)
			return {
				ok: true,
				message: "Aucun changement à enregistrer.",
				revision: null,
				fingerprint: input.fingerprint as string,
			};
		// Sensitive: the merchant must have seen and confirmed exactly these changes.
		if (
			input.confirmed !== true ||
			JSON.stringify([...changed].sort()) !==
				JSON.stringify([...((input.confirmedFields as string[]) ?? [])].sort())
		)
			return {
				ok: false,
				needsConfirmation: true,
				message: "Confirmez les changements avant de les enregistrer.",
			};

		const log = await appendPrivateLog(session, state, changed);
		if (!log.ok) return SALEOR_DOWN;

		const revision = newRevision();
		const entries = [
			// WhatsApp is « Contact et réseaux »: never rewritten from here.
			...toSettlementMetadataInput(checked.value).filter(
				(entry) => entry.key !== SETTLEMENT_METADATA_KEYS.whatsapp,
			),
			{ key: STOREFRONT_SETTINGS_KEYS.revision, value: revision },
		];
		const written = await session.saleor(VitrineSettlementUpdateDocument, {
			variables: {
				id: state.channel.id,
				input: entries,
				audit: [{ key: SETTLEMENT_AUDIT_METADATA_KEY, value: log.value }],
			},
		});
		if (!written.ok || written.data.updateMetadata?.errors.length) {
			audit("vitrine.action.failed", { userId: session.identity.id, section: "settlement" });
			return {
				ok: false,
				message:
					!written.ok && written.error.kind === "forbidden"
						? "Votre compte n'a pas l'autorisation d'enregistrer ce réglage (autorisation « Canaux » requise)."
						: "L'enregistrement a échoué. Les moyens de règlement n'ont pas changé : réessayez.",
			};
		}
		// Field names only — never the numbers or names themselves.
		audit("vitrine.settlement.updated", {
			userId: session.identity.id,
			changed,
			privateLog: !written.data.updatePrivateMetadata?.errors.length,
		});
		const raw = { ...state.raw, ...Object.fromEntries(entries.map((entry) => [entry.key, entry.value])) };
		return {
			ok: true,
			message: "Moyens de règlement enregistrés. Ils s'appliquent aux prochaines commandes.",
			revision,
			fingerprint: fingerprint(raw, SETTLEMENT_KEYS),
		};
	});
}

/** The before / after values shown in the confirmation dialog (computed on the server). */
export async function previewSettlementChanges(
	session: StaffSession,
	raw: unknown,
): Promise<{ ok: true; changes: SettlementChange[] } | VitrineResult> {
	if (!session.can("settlement.view").allowed) return DENIED;
	const state = await loadState(session);
	if (isResult(state)) return state;
	const input = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
	const checked = checkSettlement(input.value, state.settlement.whatsapp);
	if (!checked.ok) return checked;
	const show = (settings: typeof checked.value, field: string) => {
		const [method, key] = field.split(".") as ["wave" | "orangeMoney", "enabled" | "phone" | "holderName"];
		const value = settings[method][key];
		if (key === "enabled") return value ? "Activé" : "Désactivé";
		if (!value) return "—";
		return key === "phone" ? formatPhone(String(value)) : String(value);
	};
	const changes = diffSettlementSettings(state.settlement, checked.value)
		.filter((field) => field !== "whatsapp")
		.map((field) => ({
			field,
			label: FIELD_LABEL[field] ?? field,
			before: show(state.settlement, field),
			after: show(checked.value, field),
		}));
	return { ok: true, changes };
}

function formatPhone(digits: string): string {
	const n = digits.slice(3);
	return digits.startsWith("221") && n.length === 9
		? `+221 ${n.slice(0, 2)} ${n.slice(2, 5)} ${n.slice(5, 7)} ${n.slice(7)}`
		: `+${digits}`;
}

/* --------------------------------------------------------------- refresh */

export type RefreshStatus = "current" | "pending" | "unreachable" | "unknown";

/**
 * Does the storefront already serve this revision? Reads the storefront's own refresh check
 * (`/api/storefront-settings`), which answers from the cached content the pages render.
 */
export async function checkStorefrontRefresh(
	session: StaffSession,
	revision: unknown,
): Promise<RefreshStatus> {
	if (!session.can("vitrine.view").allowed && !session.can("settlement.view").allowed) return "unknown";
	if (typeof revision !== "string" || !/^[A-Za-z0-9-]{1,64}$/.test(revision)) return "unknown";
	const base = getStudioEnv().storefrontUrl;
	if (!base) return "unknown";
	try {
		const url = new URL("/api/storefront-settings", base);
		url.searchParams.set("channel", getStudioEnv().channel);
		const response = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(4000) });
		if (!response.ok) return "unreachable";
		const body = (await response.json()) as { revision?: unknown };
		return body.revision === revision ? "current" : "pending";
	} catch {
		return "unreachable";
	}
}

/**
 * « Actualiser la boutique »: writes only a new revision marker. Saleor then sends its
 * CHANNEL_METADATA_UPDATED webhook again; no setting is rewritten.
 */
export async function retryStorefrontRefresh(session: StaffSession): Promise<VitrineResult> {
	const canEdit = (["vitrine.edit", "vitrine.contact", "settlement.manage"] as const).some(
		(capability) => session.can(capability).allowed,
	);
	if (!canEdit) return DENIED;
	return withLock("vitrine:revision", async () => {
		const state = await loadState(session);
		if (isResult(state)) return state;
		const written = await writeKeys(session, state.channel.id, [], "refresh");
		if (!written.ok) return written.result;
		audit("vitrine.refresh.requested", { userId: session.identity.id });
		return { ok: true, message: "Actualisation demandée à la boutique.", revision: written.revision };
	});
}

export type { StorefrontSettings };
export const VITRINE_LIMITS = LIMITS;
