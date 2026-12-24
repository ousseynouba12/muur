/**
 * « Ma vitrine » — pure rules (no I/O): what the merchant may save, in French, and the
 * summaries of the overview. The storefront contract (keys, parsing) is shared with the
 * storefront: src/lib/merchant-settings/storefront.ts and settlement.ts.
 */
import { defaultStorefrontContent } from "@/lib/content/defaults";
import {
	HERO_IMAGE_SOURCES,
	IMAGE_POSITIONS,
	LIMITS,
	SALEOR_GLOBAL_ID,
	cleanLine,
	cleanText,
	looksLikeHtml,
	normalizeEmail,
	normalizeInstagram,
	normalizeTiktok,
	splitParagraphs,
	type HeroImageSource,
	type ImagePosition,
	type StorefrontSettings,
} from "@/lib/merchant-settings/storefront";
import {
	normalizePhoneNumber,
	validateMerchantSettlementInput,
	type MerchantSettlementSettings,
	type SettlementFieldError,
} from "@/lib/merchant-settings/settlement";

export type FieldErrors = Record<string, string>;
export type Checked<T> = { ok: true; value: T } | { ok: false; fieldErrors: FieldErrors; message: string };

const INVALID = "Certains champs sont à corriger.";
const defaults = defaultStorefrontContent;

/** Manual settlement (WhatsApp receipt, Wave / Orange Money) is the only checkout flow. */
export const MANUAL_SETTLEMENT_ONLY = defaults.payment.manualSettlement.enabled;

function done<T>(value: T, errors: FieldErrors): Checked<T> {
	return Object.keys(errors).length > 0
		? { ok: false, fieldErrors: errors, message: INVALID }
		: { ok: true, value };
}

function line(
	errors: FieldErrors,
	field: string,
	raw: unknown,
	max: number,
	{ required = false, label = "Ce champ" }: { required?: boolean; label?: string } = {},
): string {
	const value = cleanLine(raw);
	if (required && !value) errors[field] = `${label} est obligatoire.`;
	else if (value.length > max) errors[field] = `${max} caractères au maximum.`;
	else if (looksLikeHtml(value)) errors[field] = "Le HTML n'est pas accepté : écrivez du texte simple.";
	return value;
}

const record = (raw: unknown) => (raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {});

/* ------------------------------------------------------------------ banner */

export type HeroInput = {
	heading: string;
	subheading: string;
	ctaLabel: string;
	destination: { type: "collection"; collectionId: string } | { type: "all" };
	imageSource: HeroImageSource;
	/** Kept while another source is selected (switching back never loses the upload). */
	image: { url: string; token?: string; alt: string; position: ImagePosition } | null;
};

export function checkHero(raw: unknown): Checked<HeroInput> {
	const input = record(raw);
	const errors: FieldErrors = {};
	const heading = line(errors, "heading", input.heading, LIMITS.heroHeading, {
		required: true,
		label: "Le titre",
	});
	const subheading = line(errors, "subheading", input.subheading, LIMITS.heroSubheading);
	const ctaLabel = line(errors, "ctaLabel", input.ctaLabel, LIMITS.heroCtaLabel, {
		required: true,
		label: "Le texte du bouton",
	});
	const target = record(input.destination);
	let destination: HeroInput["destination"] = { type: "all" };
	if (target.type === "collection") {
		const id = typeof target.collectionId === "string" ? target.collectionId : "";
		if (!SALEOR_GLOBAL_ID.test(id)) errors.destination = "Choisissez une collection.";
		else destination = { type: "collection", collectionId: id };
	} else if (target.type !== "all") errors.destination = "Choisissez la destination du bouton.";

	const imageSource: HeroImageSource | null = HERO_IMAGE_SOURCES.includes(
		input.imageSource as HeroImageSource,
	)
		? (input.imageSource as HeroImageSource)
		: null;
	if (!imageSource) errors.imageSource = "Choisissez le visuel de la bannière.";

	let image: HeroInput["image"] = null;
	if (input.image) {
		const picture = record(input.image);
		// The description is required only for the photograph actually shown.
		const alt = line(errors, "imageAlt", picture.alt, LIMITS.imageAlt, {
			required: imageSource === "custom",
			label: "La description de l'image",
		});
		const position = IMAGE_POSITIONS.includes(picture.position as ImagePosition)
			? (picture.position as ImagePosition)
			: "center";
		if (typeof picture.url !== "string" || !picture.url)
			errors.image = "Image invalide : choisissez-la à nouveau.";
		else
			image = {
				url: picture.url,
				token: typeof picture.token === "string" ? picture.token : undefined,
				alt,
				position,
			};
	}
	if (imageSource === "custom" && !image && !errors.image)
		errors.image = "Ajoutez une photo, ou choisissez un autre visuel.";
	return done(
		{ heading, subheading, ctaLabel, destination, imageSource: imageSource ?? "signature", image },
		errors,
	);
}

/* ------------------------------------------------------------ announcement */

export function checkAnnouncement(raw: unknown): Checked<{ enabled: boolean; message: string }> {
	const input = record(raw);
	const errors: FieldErrors = {};
	const enabled = input.enabled === true;
	const message = line(errors, "message", input.message, LIMITS.announcement);
	if (enabled && !message) errors.message = "Écrivez le message à afficher, ou désactivez le bandeau.";
	return done({ enabled, message }, errors);
}

/* -------------------------------------------------------------- selections */

function idList(errors: FieldErrors, raw: unknown, max: number, noun: string): string[] {
	if (!Array.isArray(raw)) {
		errors.selection = "Sélection invalide. Rechargez la page.";
		return [];
	}
	const ids = raw.filter((id): id is string => typeof id === "string");
	if (ids.length !== raw.length || ids.some((id) => !SALEOR_GLOBAL_ID.test(id)))
		errors.selection = "Sélection invalide. Rechargez la page.";
	else if (new Set(ids).size !== ids.length)
		errors.selection = `Une même ${noun} ne peut être choisie qu'une fois.`;
	else if (ids.length > max) errors.selection = `${max} ${noun}s au maximum.`;
	return ids;
}

export function checkFeaturedCollections(raw: unknown): Checked<{ collectionIds: string[] }> {
	const errors: FieldErrors = {};
	const collectionIds = idList(errors, record(raw).collectionIds, LIMITS.featuredCollections, "collection");
	return done({ collectionIds }, errors);
}

export function checkFeaturedProducts(
	raw: unknown,
): Checked<{ mode: "automatic" | "manual"; productIds: string[] }> {
	const input = record(raw);
	const errors: FieldErrors = {};
	const mode = input.mode === "manual" ? "manual" : input.mode === "automatic" ? "automatic" : null;
	if (!mode) errors.mode = "Choisissez un mode.";
	const productIds = idList(errors, input.productIds, LIMITS.featuredProducts, "création");
	return done({ mode: mode ?? "automatic", productIds }, errors);
}

/* ------------------------------------------------------------------- About */

export type AboutInput = {
	title: string;
	intro: string;
	body: string;
	image: { url: string; token?: string; alt: string } | null;
};

export function checkAbout(raw: unknown): Checked<AboutInput> {
	const input = record(raw);
	const errors: FieldErrors = {};
	const title = line(errors, "title", input.title, LIMITS.aboutTitle, { required: true, label: "Le titre" });
	const intro = line(errors, "intro", input.intro, LIMITS.aboutIntro);
	const body = cleanText(input.body);
	if (!body) errors.body = "Écrivez le texte de présentation.";
	else if (body.length > LIMITS.aboutBody) errors.body = `${LIMITS.aboutBody} caractères au maximum.`;
	else if (looksLikeHtml(body)) errors.body = "Le HTML n'est pas accepté : écrivez du texte simple.";
	else if (splitParagraphs(body).length > LIMITS.aboutParagraphs)
		errors.body = `${LIMITS.aboutParagraphs} paragraphes au maximum.`;
	let image: AboutInput["image"] = null;
	if (input.image) {
		const picture = record(input.image);
		const alt = line(errors, "imageAlt", picture.alt, LIMITS.imageAlt, {
			required: true,
			label: "La description de l'image",
		});
		if (typeof picture.url !== "string" || !picture.url)
			errors.image = "Image invalide : choisissez-la à nouveau.";
		else
			image = { url: picture.url, token: typeof picture.token === "string" ? picture.token : undefined, alt };
	}
	return done({ title, intro, body, image }, errors);
}

/* ----------------------------------------------------------------- Contact */

export type ContactInput = {
	instagram: string | null;
	tiktok: string | null;
	whatsapp: string | null;
	email: string | null;
};

export function checkContact(raw: unknown): Checked<ContactInput> {
	const input = record(raw);
	const errors: FieldErrors = {};
	const rawInstagram = cleanLine(input.instagram);
	const instagram = rawInstagram ? normalizeInstagram(rawInstagram) : null;
	if (rawInstagram && !instagram)
		errors.instagram =
			"Nom de compte Instagram invalide (par exemple @muriideen ou instagram.com/muriideen).";
	const rawTiktok = cleanLine(input.tiktok);
	const tiktok = rawTiktok ? normalizeTiktok(rawTiktok) : null;
	if (rawTiktok && !tiktok)
		errors.tiktok = "Nom de compte TikTok invalide (par exemple @muriideen ou tiktok.com/@muriideen).";
	const rawWhatsapp = cleanLine(input.whatsapp);
	const whatsapp = rawWhatsapp ? normalizePhoneNumber(rawWhatsapp) : null;
	if (rawWhatsapp && !whatsapp)
		errors.whatsapp = "Numéro invalide (par exemple 77 123 45 67 ou +221 77 123 45 67).";
	else if (!rawWhatsapp && MANUAL_SETTLEMENT_ONLY)
		errors.whatsapp =
			"Le numéro WhatsApp est obligatoire : vos clientes et clients y envoient la preuve de leur paiement Wave ou Orange Money.";
	const rawEmail = cleanLine(input.email);
	const email = rawEmail ? normalizeEmail(rawEmail) : null;
	if (rawEmail && !email) errors.email = "Adresse e-mail invalide.";
	return done({ instagram, tiktok, whatsapp, email }, errors);
}

/* ------------------------------------------------------ Moyens de règlement */

const SETTLEMENT_MESSAGES: Record<SettlementFieldError, string> = {
	invalid_phone: "Numéro invalide.",
	invalid_senegal_mobile: "Numéro sénégalais invalide (mobile, par exemple 77 123 45 67).",
	required_when_enabled: "Obligatoire quand ce moyen de règlement est activé.",
	invalid_holder_name: "Nom invalide (60 caractères au maximum, sans < ni >).",
};

export type SettlementInput = Omit<MerchantSettlementSettings, "whatsapp">;

/** Payment methods only: WhatsApp belongs to « Contact et réseaux » and is kept as saved. */
export function checkSettlement(raw: unknown, whatsapp: string | null): Checked<MerchantSettlementSettings> {
	const input = record(raw);
	const method = (value: unknown) => {
		const entry = record(value);
		return {
			enabled: entry.enabled === true,
			phone: typeof entry.phone === "string" ? entry.phone : "",
			holderName: typeof entry.holderName === "string" ? entry.holderName : "",
		};
	};
	const result = validateMerchantSettlementInput({
		whatsapp,
		wave: method(input.wave),
		orangeMoney: method(input.orangeMoney),
	});
	const errors: FieldErrors = {};
	if (!result.ok)
		for (const [field, code] of Object.entries(result.errors))
			if (code) errors[field] = SETTLEMENT_MESSAGES[code];
	if (result.ok && MANUAL_SETTLEMENT_ONLY && !result.value.wave.enabled && !result.value.orangeMoney.enabled)
		return {
			ok: false,
			fieldErrors: { methods: "Activez au moins un moyen de règlement." },
			message:
				"Activez au moins un moyen de règlement : sans Wave ni Orange Money, vos clientes et clients ne pourraient plus payer leurs commandes.",
		};
	return result.ok ? { ok: true, value: result.value } : { ok: false, fieldErrors: errors, message: INVALID };
}

/* ------------------------------------------------------------------ images */

/**
 * Upload rules per layout (pixels of the file itself):
 * - Banner: the photo fills a wide desktop column and a 4:3 frame on phones → 1200 × 600.
 * - About: shown full width at 16:9 on desktop, 4:5 on phones. 1080 px wide (the common
 *   portrait-photo format, e.g. 1080 × 1350) stays sharp enough there; 600 px high covers the
 *   16:9 crop of a 1080 px-wide photo.
 */
export const VITRINE_IMAGE = {
	maxBytes: 5 * 1024 * 1024,
	layouts: {
		hero: { minWidth: 1200, minHeight: 600 },
		about: { minWidth: 1080, minHeight: 600 },
	},
} as const;

export type VitrineImageLayout = keyof typeof VITRINE_IMAGE.layouts;

export const isVitrineImageLayout = (value: unknown): value is VitrineImageLayout =>
	value === "hero" || value === "about";

export type ImageFormat = "jpeg" | "png" | "webp";

/** Format and pixel size read from the file's own header (never from its name or type). */
export function imageInfo(bytes: Uint8Array): { format: ImageFormat; width: number; height: number } | null {
	const u16 = (at: number) => (bytes[at]! << 8) | bytes[at + 1]!;
	const u32 = (at: number) =>
		((bytes[at]! << 24) | (bytes[at + 1]! << 16) | (bytes[at + 2]! << 8) | bytes[at + 3]!) >>> 0;
	const le24 = (at: number) => bytes[at]! | (bytes[at + 1]! << 8) | (bytes[at + 2]! << 16);
	const ascii = (from: number, to: number) => String.fromCharCode(...bytes.slice(from, to));
	if (bytes.length < 30) return null;
	if (bytes[0] === 0x89 && ascii(1, 4) === "PNG" && ascii(12, 16) === "IHDR")
		return { format: "png", width: u32(16), height: u32(20) };
	if (bytes[0] === 0xff && bytes[1] === 0xd8) {
		let at = 2;
		while (at + 9 < bytes.length) {
			if (bytes[at] !== 0xff) return null;
			const marker = bytes[at + 1]!;
			if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
				at += 2;
				continue;
			}
			const length = u16(at + 2);
			// SOF0–SOF15 except DHT (C4), JPG (C8) and DAC (CC).
			if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker))
				return { format: "jpeg", width: u16(at + 7), height: u16(at + 5) };
			at += 2 + length;
		}
		return null;
	}
	if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") {
		const chunk = ascii(12, 16);
		if (chunk === "VP8X") return { format: "webp", width: le24(24) + 1, height: le24(27) + 1 };
		if (chunk === "VP8 ")
			return { format: "webp", width: u16le(bytes, 26) & 0x3fff, height: u16le(bytes, 28) & 0x3fff };
		if (chunk === "VP8L") {
			const b = bytes;
			const width = 1 + (((b[22]! & 0x3f) << 8) | b[21]!);
			const height = 1 + (((b[24]! & 0x0f) << 10) | (b[23]! << 2) | ((b[22]! & 0xc0) >> 6));
			return { format: "webp", width, height };
		}
	}
	return null;
}

const u16le = (bytes: Uint8Array, at: number) => bytes[at]! | (bytes[at + 1]! << 8);

/**
 * Remove embedded metadata (EXIF — including GPS position —, XMP, comments, text chunks) from a
 * photograph before it is stored publicly. Pixels are untouched (no re-encoding, no quality loss).
 * The JPEG orientation tag goes with EXIF: browsers then show the pixels as stored.
 */
export function stripImageMetadata(bytes: Uint8Array, format: ImageFormat): Uint8Array {
	if (format === "jpeg") {
		const parts: Uint8Array[] = [bytes.slice(0, 2)];
		let at = 2;
		while (at + 4 <= bytes.length && bytes[at] === 0xff) {
			const marker = bytes[at + 1]!;
			if (marker === 0xda) break; // start of scan: the rest is image data
			const length = (bytes[at + 2]! << 8) | bytes[at + 3]!;
			const end = at + 2 + length;
			// APP1 (EXIF/XMP), APP2–APP15 except APP2 ICC colour profile and APP14 Adobe, COM.
			const isIcc = marker === 0xe2 && String.fromCharCode(...bytes.slice(at + 4, at + 15)) === "ICC_PROFILE";
			const drop = (marker >= 0xe1 && marker <= 0xef && !isIcc && marker !== 0xee) || marker === 0xfe;
			if (!drop) parts.push(bytes.slice(at, end));
			at = end;
		}
		parts.push(bytes.slice(at));
		return concat(parts);
	}
	if (format === "png") {
		const parts: Uint8Array[] = [bytes.slice(0, 8)];
		let at = 8;
		while (at + 12 <= bytes.length) {
			const length =
				((bytes[at]! << 24) | (bytes[at + 1]! << 16) | (bytes[at + 2]! << 8) | bytes[at + 3]!) >>> 0;
			const type = String.fromCharCode(...bytes.slice(at + 4, at + 8));
			const end = at + 12 + length;
			if (!["eXIf", "tEXt", "iTXt", "zTXt", "tIME"].includes(type)) parts.push(bytes.slice(at, end));
			at = end;
			if (type === "IEND") break;
		}
		return concat(parts);
	}
	// WebP (extended): drop the EXIF and XMP chunks, clear their flags, fix the RIFF size.
	if (String.fromCharCode(...bytes.slice(12, 16)) !== "VP8X") return bytes;
	const parts: Uint8Array[] = [];
	let at = 12;
	while (at + 8 <= bytes.length) {
		const type = String.fromCharCode(...bytes.slice(at, at + 4));
		const size = u16le(bytes, at + 4) | (u16le(bytes, at + 6) << 16);
		const end = at + 8 + size + (size % 2);
		if (type !== "EXIF" && type !== "XMP ") parts.push(bytes.slice(at, end));
		at = end;
	}
	const body = concat(parts);
	body[8] = body[8]! & ~0x0c; // VP8X flags: EXIF (0x08) and XMP (0x04) bits
	const out = concat([bytes.slice(0, 12), body]);
	const riffSize = out.length - 8;
	out[4] = riffSize & 0xff;
	out[5] = (riffSize >> 8) & 0xff;
	out[6] = (riffSize >> 16) & 0xff;
	out[7] = (riffSize >> 24) & 0xff;
	return out;
}

function concat(parts: Uint8Array[]): Uint8Array {
	const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
	let at = 0;
	for (const part of parts) {
		out.set(part, at);
		at += part.length;
	}
	return out;
}

/* ------------------------------------------------------- overview summaries */

export type VitrineSummaryContext = {
	settings: StorefrontSettings;
	settlement: MerchantSettlementSettings;
	collectionName: (id: string) => string | null;
};

const plural = (count: number, word: string) => `${count} ${word}${count > 1 ? "s" : ""}`;

export function summarize(
	slug: string,
	{ settings, settlement, collectionName }: VitrineSummaryContext,
): string {
	switch (slug) {
		case "banniere": {
			const hero = settings.hero;
			if (!hero) return `Contenu par défaut · « ${defaults.surfaces.homepage.hero.heading} »`;
			const target =
				hero.destination.type === "all"
					? "Toutes les créations"
					: (collectionName(hero.destination.collectionId) ?? "Collection indisponible");
			const visual = {
				collection: "image de la collection",
				custom: "image personnalisée",
				signature: "motif signature",
			}[hero.imageSource];
			return `« ${hero.heading} » · ${target} · ${visual}`;
		}
		case "annonce": {
			const bar = settings.announcement;
			if (!bar)
				return defaults.chrome.announcementBar.enabled
					? `Par défaut · « ${defaults.chrome.announcementBar.message} »`
					: "Désactivé";
			return bar.enabled ? `« ${bar.message} »` : "Désactivé";
		}
		case "collections": {
			const selection = settings.featuredCollections;
			if (!selection) return "Automatique (contenu par défaut)";
			if (selection.collectionIds.length === 0) return "Section masquée (aucune collection)";
			return `${selection.collectionIds.length} collection${selection.collectionIds.length > 1 ? "s" : ""} sur ${LIMITS.featuredCollections}`;
		}
		case "a-decouvrir": {
			const selection = settings.featuredProducts;
			if (!selection || selection.mode === "automatic") return "Mode automatique · les 8 dernières créations";
			return `Mode manuel · ${plural(selection.productIds.length, "création")} sur ${LIMITS.featuredProducts}`;
		}
		case "a-propos":
			return settings.about
				? `Page indépendante · « ${settings.about.title} »`
				: "Page indépendante · contenu par défaut";
		case "contact": {
			const instagram =
				settings.instagram === undefined ? Boolean(defaults.contact.instagram) : Boolean(settings.instagram);
			const email = settings.email === undefined ? Boolean(defaults.contact.email) : Boolean(settings.email);
			const channels = [
				instagram && "Instagram",
				settings.tiktok && "TikTok",
				settlement.whatsapp && "WhatsApp",
				email && "E-mail",
			].filter(Boolean);
			return channels.length > 0 ? channels.join(" · ") : "Aucun moyen de contact";
		}
		case "reglement": {
			const methods = [
				settlement.wave.enabled && "Wave",
				settlement.orangeMoney.enabled && "Orange Money",
			].filter(Boolean);
			return methods.length > 0
				? `${methods.join(" · ")} activé${methods.length > 1 ? "s" : ""}`
				: "Aucun moyen de règlement actif";
		}
		default:
			return "";
	}
}
