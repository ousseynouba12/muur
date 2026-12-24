/**
 * MURIDEEN « Ma vitrine » settings — the typed contract shared by the storefront (read) and
 * MURIDEEN Studio (write), next to the settlement contract (`./settlement`).
 *
 * Storage: Saleor **channel public metadata** of the channel being edited (customer-facing
 * content only; Saleor stays the single source of truth). One key per section, so saving one
 * section never rewrites another, and unknown keys are never touched:
 * - JSON sections (`{ "v": 1, "rev": "…", … }`): banner, announcement, featured collections,
 *   « À découvrir », About page. `rev` changes on every save (stale-form detection).
 * - Flat contact keys: Instagram, TikTok and contact e-mail (WhatsApp is the settlement
 *   contract's key).
 * - `revision`: changes on every Ma vitrine save; lets Studio confirm the storefront refreshed.
 *
 * A missing key means "never configured": the storefront keeps its existing default content.
 * Pure module (no I/O) — safe on the server and in the browser.
 */

export const STOREFRONT_SETTINGS_KEYS = {
	hero: "murideen.storefront.hero",
	announcement: "murideen.storefront.announcement",
	featuredCollections: "murideen.storefront.featured_collections",
	featuredProducts: "murideen.storefront.featured_products",
	about: "murideen.storefront.about",
	instagram: "murideen.contact.instagram",
	tiktok: "murideen.contact.tiktok",
	email: "murideen.contact.email",
	revision: "murideen.storefront.revision",
} as const;

export const STOREFRONT_SETTINGS_KEY_LIST = Object.values(STOREFRONT_SETTINGS_KEYS);

export const SETTINGS_VERSION = 1;

/** Limits (also shown in Studio). The announcement fits one line of the mobile bar. */
export const LIMITS = {
	heroHeading: 60,
	heroSubheading: 160,
	heroCtaLabel: 32,
	imageAlt: 160,
	announcement: 48,
	featuredCollections: 4,
	featuredProducts: 8,
	aboutTitle: 120,
	aboutIntro: 300,
	aboutBody: 6000,
	aboutParagraphs: 30,
	email: 254,
} as const;

export const IMAGE_POSITIONS = ["center", "top", "bottom", "left", "right"] as const;
export type ImagePosition = (typeof IMAGE_POSITIONS)[number];

export type StoredImage = { url: string; alt: string };

/**
 * Where the banner photograph comes from:
 * - `collection`: the current cover image of the collection the button opens (resolved at render
 *   time, never copied); the signature motif when there is none.
 * - `custom`: the uploaded photograph in `image`.
 * - `signature`: the MURIDEEN signature motif.
 */
export const HERO_IMAGE_SOURCES = ["collection", "custom", "signature"] as const;
export type HeroImageSource = (typeof HERO_IMAGE_SOURCES)[number];

export type HeroDestination = { type: "collection"; collectionId: string } | { type: "all" };

export type HeroSettings = {
	rev: string;
	heading: string;
	subheading: string;
	ctaLabel: string;
	destination: HeroDestination;
	imageSource: HeroImageSource;
	/**
	 * The uploaded photograph. Kept while another source is selected, so switching back to
	 * « Image personnalisée » never loses it; rendered only when `imageSource` is `custom`.
	 */
	image: (StoredImage & { position: ImagePosition }) | null;
};

export type AnnouncementSettings = { rev: string; enabled: boolean; message: string };

/** Ordered Saleor collection ids. Present but empty = section intentionally hidden. */
export type FeaturedCollectionsSettings = { rev: string; collectionIds: string[] };

export type FeaturedProductsSettings = {
	rev: string;
	mode: "automatic" | "manual";
	/** Manual selection, kept while `mode` is automatic so the merchant can switch back. */
	productIds: string[];
};

export type AboutSettings = {
	rev: string;
	title: string;
	intro: string;
	/** Paragraphs separated by a blank line; `**gras**` and `*italique*` only. */
	body: string;
	image: StoredImage | null;
};

export type StorefrontSettings = {
	hero?: HeroSettings;
	announcement?: AnnouncementSettings;
	featuredCollections?: FeaturedCollectionsSettings;
	featuredProducts?: FeaturedProductsSettings;
	about?: AboutSettings;
	/** Instagram username; `null` = intentionally none; `undefined` = default. */
	instagram?: string | null;
	/** TikTok username (without @); `null` / `undefined` = no TikTok link. */
	tiktok?: string | null;
	/** Public contact e-mail (not the e-mail sender); `null` = none; `undefined` = default. */
	email?: string | null;
	revision: string | null;
};

// ---------------------------------------------------------------------------
// Text, ids, URLs
// ---------------------------------------------------------------------------

/** Saleor global ids (base64 of `Type:id`). */
export const SALEOR_GLOBAL_ID = /^[A-Za-z0-9+/]{4,200}={0,2}$/;

const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;
const LOOKS_LIKE_HTML = /<\s*\/?\s*[a-z!]|&#|&[a-z]+;/i;

/** One-line text: spaces collapsed, control characters removed. */
export function cleanLine(raw: unknown): string {
	return typeof raw === "string" ? raw.replace(CONTROL, "").replace(/\s+/g, " ").trim() : "";
}

/** Multi-line text: line breaks kept (at most one blank line in a row). */
export function cleanText(raw: unknown): string {
	if (typeof raw !== "string") return "";
	return raw
		.replace(/\r\n?/g, "\n")
		.replace(CONTROL, "")
		.split("\n")
		.map((line) => line.replace(/[ \t]+/g, " ").trim())
		.join("\n")
		.replace(/\n{3,}/g, "\n\n")
		.trim();
}

export const looksLikeHtml = (text: string) => LOOKS_LIKE_HTML.test(text);

/** Only absolute http(s) URLs without credentials are ever rendered. */
export function isSafeImageUrl(raw: unknown): raw is string {
	if (typeof raw !== "string" || raw.length > 2000) return false;
	try {
		const url = new URL(raw);
		return (url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password;
	} catch {
		return false;
	}
}

// ---------------------------------------------------------------------------
// Contact
// ---------------------------------------------------------------------------

const INSTAGRAM_HANDLE = /^(?!.*\.\.)(?!\.)(?!.*\.$)[A-Za-z0-9._]{1,30}$/;

/** `@muriideen`, `muriideen`, `instagram.com/muriideen`, `https://www.instagram.com/muriideen/?hl=fr`. */
export function normalizeInstagram(raw: unknown): string | null {
	let value = cleanLine(raw);
	if (!value) return null;
	const url = /^(?:https?:\/\/)?(?:www\.|m\.)?instagram\.com\/([^/?#]+)\/?(?:[?#].*)?$/i.exec(value);
	if (url) value = url[1]!;
	else if (/[/:]/.test(value)) return null;
	value = value.replace(/^@/, "");
	return INSTAGRAM_HANDLE.test(value) ? value.toLowerCase() : null;
}

export const instagramUrl = (handle: string) => `https://www.instagram.com/${handle}/`;

/** TikTok usernames: 2–24 letters, digits, `_` or `.`, not ending with `.`. */
const TIKTOK_HANDLE = /^(?!.*\.$)[A-Za-z0-9._]{2,24}$/;

/** `@muriideen`, `muriideen`, `tiktok.com/@muriideen`, `https://www.tiktok.com/@muriideen?lang=fr`. */
export function normalizeTiktok(raw: unknown): string | null {
	let value = cleanLine(raw);
	if (!value) return null;
	const url = /^(?:https?:\/\/)?(?:www\.|m\.)?tiktok\.com\/@([^/?#]+)\/?(?:[?#].*)?$/i.exec(value);
	if (url) value = url[1]!;
	else if (/[/:]/.test(value)) return null;
	value = value.replace(/^@/, "");
	return TIKTOK_HANDLE.test(value) ? value.toLowerCase() : null;
}

export const tiktokUrl = (handle: string) => `https://www.tiktok.com/@${handle}`;

const EMAIL =
	/^[^\s@<>()[\]\\,;:"]+@[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)+$/;

export function normalizeEmail(raw: unknown): string | null {
	const value = cleanLine(raw).toLowerCase();
	return value && value.length <= LIMITS.email && EMAIL.test(value) ? value : null;
}

// ---------------------------------------------------------------------------
// About page text: paragraphs, line breaks, **bold**, *italic* — never HTML
// ---------------------------------------------------------------------------

export type RichInline = { text: string; bold?: boolean; italic?: boolean } | { lineBreak: true };

/** Split the About text into paragraphs (blank-line separated). */
export function splitParagraphs(body: string): string[] {
	return cleanText(body)
		.split(/\n\s*\n/)
		.map((paragraph) => paragraph.trim())
		.filter(Boolean);
}

/**
 * Inline formatting of one paragraph: `**bold**`, `*italic*`, line breaks. Everything else is
 * plain text (rendered escaped). Unbalanced markers stay as typed.
 */
export function parseInline(paragraph: string): RichInline[] {
	const out: RichInline[] = [];
	const lines = paragraph.split("\n");
	lines.forEach((line, index) => {
		if (index > 0) out.push({ lineBreak: true });
		const pattern = /\*\*([^*\n]+)\*\*|\*([^*\n]+)\*/g;
		let last = 0;
		for (let match = pattern.exec(line); match; match = pattern.exec(line)) {
			if (match.index > last) out.push({ text: line.slice(last, match.index) });
			if (match[1] !== undefined) out.push({ text: match[1], bold: true });
			else out.push({ text: match[2]!, italic: true });
			last = match.index + match[0].length;
		}
		if (last < line.length) out.push({ text: line.slice(last) });
	});
	return out;
}

// ---------------------------------------------------------------------------
// Read (storefront): tolerant — anything invalid counts as "not configured"
// ---------------------------------------------------------------------------

function readJson(raw: string | undefined): Record<string, unknown> | null {
	if (!raw) return null;
	try {
		const parsed: unknown = JSON.parse(raw);
		return parsed &&
			typeof parsed === "object" &&
			!Array.isArray(parsed) &&
			(parsed as { v?: unknown }).v === 1
			? (parsed as Record<string, unknown>)
			: null;
	} catch {
		return null;
	}
}

const text = (value: unknown, max: number) => cleanLine(value).slice(0, max);
const rev = (value: unknown) =>
	typeof value === "string" && /^[A-Za-z0-9-]{1,64}$/.test(value) ? value : "0";

function ids(value: unknown, max: number): string[] {
	if (!Array.isArray(value)) return [];
	const unique = [
		...new Set(value.filter((id): id is string => typeof id === "string" && SALEOR_GLOBAL_ID.test(id))),
	];
	return unique.slice(0, max);
}

function image(value: unknown): StoredImage | null {
	if (!value || typeof value !== "object") return null;
	const entry = value as Record<string, unknown>;
	return isSafeImageUrl(entry.url) ? { url: entry.url, alt: text(entry.alt, LIMITS.imageAlt) } : null;
}

export function parseHero(raw: string | undefined): HeroSettings | undefined {
	const data = readJson(raw);
	if (!data) return undefined;
	const destination = data.destination as Record<string, unknown> | undefined;
	const stored = image(data.image);
	const position = (data.image as Record<string, unknown> | undefined)?.position;
	// Saved before image sources existed: a photograph meant « custom », none meant the motif.
	const imageSource: HeroImageSource = HERO_IMAGE_SOURCES.includes(data.imageSource as HeroImageSource)
		? (data.imageSource as HeroImageSource)
		: stored
			? "custom"
			: "signature";
	return {
		rev: rev(data.rev),
		heading: text(data.heading, LIMITS.heroHeading),
		subheading: text(data.subheading, LIMITS.heroSubheading),
		ctaLabel: text(data.ctaLabel, LIMITS.heroCtaLabel),
		destination:
			destination?.type === "collection" &&
			typeof destination.collectionId === "string" &&
			SALEOR_GLOBAL_ID.test(destination.collectionId)
				? { type: "collection", collectionId: destination.collectionId }
				: { type: "all" },
		imageSource: imageSource === "custom" && !stored ? "signature" : imageSource,
		image: stored
			? {
					...stored,
					position: IMAGE_POSITIONS.includes(position as ImagePosition)
						? (position as ImagePosition)
						: "center",
				}
			: null,
	};
}

export function parseAnnouncement(raw: string | undefined): AnnouncementSettings | undefined {
	const data = readJson(raw);
	if (!data) return undefined;
	const message = text(data.message, LIMITS.announcement);
	return { rev: rev(data.rev), enabled: data.enabled === true && message.length > 0, message };
}

export function parseFeaturedCollections(raw: string | undefined): FeaturedCollectionsSettings | undefined {
	const data = readJson(raw);
	return data
		? { rev: rev(data.rev), collectionIds: ids(data.collectionIds, LIMITS.featuredCollections) }
		: undefined;
}

export function parseFeaturedProducts(raw: string | undefined): FeaturedProductsSettings | undefined {
	const data = readJson(raw);
	if (!data) return undefined;
	return {
		rev: rev(data.rev),
		mode: data.mode === "manual" ? "manual" : "automatic",
		productIds: ids(data.productIds, LIMITS.featuredProducts),
	};
}

export function parseAbout(raw: string | undefined): AboutSettings | undefined {
	const data = readJson(raw);
	if (!data) return undefined;
	return {
		rev: rev(data.rev),
		title: text(data.title, LIMITS.aboutTitle),
		intro: text(data.intro, LIMITS.aboutIntro),
		body: cleanText(data.body).slice(0, LIMITS.aboutBody),
		image: image(data.image),
	};
}

/** Parse channel public metadata (`metafields(keys: STOREFRONT_SETTINGS_KEY_LIST)`). */
export function parseStorefrontSettings(
	metadata: Readonly<Record<string, string | undefined>> | null | undefined,
): StorefrontSettings {
	const m = metadata ?? {};
	const k = STOREFRONT_SETTINGS_KEYS;
	const flat = (key: string, normalize: (raw: unknown) => string | null) =>
		m[key] === undefined ? undefined : normalize(m[key]);
	return {
		hero: parseHero(m[k.hero]),
		announcement: parseAnnouncement(m[k.announcement]),
		featuredCollections: parseFeaturedCollections(m[k.featuredCollections]),
		featuredProducts: parseFeaturedProducts(m[k.featuredProducts]),
		about: parseAbout(m[k.about]),
		instagram: flat(k.instagram, normalizeInstagram),
		tiktok: flat(k.tiktok, normalizeTiktok),
		email: flat(k.email, normalizeEmail),
		revision: m[k.revision] ? rev(m[k.revision]) : null,
	};
}

// ---------------------------------------------------------------------------
// Write (Studio, server-side) — serialization only; validation lives in Studio
// ---------------------------------------------------------------------------

export function newRevision(): string {
	const random =
		typeof crypto !== "undefined" && "randomUUID" in crypto
			? crypto.randomUUID()
			: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
	return random.replace(/[^A-Za-z0-9-]/g, "").slice(0, 64);
}

export const serializeSection = (section: Record<string, unknown>) =>
	JSON.stringify({ v: SETTINGS_VERSION, ...section });
