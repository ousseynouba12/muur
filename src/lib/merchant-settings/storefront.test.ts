import { describe, expect, it } from "vitest";
import { defaultStorefrontContent } from "@/lib/content/defaults";
import { applyStorefrontSettings } from "@/lib/content/apply-storefront-settings";
import {
	STOREFRONT_SETTINGS_KEYS as K,
	isSafeImageUrl,
	normalizeEmail,
	normalizeInstagram,
	normalizeTiktok,
	parseHero,
	parseInline,
	parseStorefrontSettings,
	serializeSection,
	splitParagraphs,
} from "./storefront";

const COL = "Q29sbGVjdGlvbjox";
const COL2 = "Q29sbGVjdGlvbjoy";
const PROD = "UHJvZHVjdDo3";

describe("« Ma vitrine » settings contract", () => {
	it("missing keys mean « never configured »: the storefront keeps its default content", () => {
		const settings = parseStorefrontSettings({});
		expect(settings).toEqual({
			hero: undefined,
			announcement: undefined,
			featuredCollections: undefined,
			featuredProducts: undefined,
			about: undefined,
			instagram: undefined,
			tiktok: undefined,
			email: undefined,
			revision: null,
		});
		expect(applyStorefrontSettings(defaultStorefrontContent, settings)).toEqual({
			...defaultStorefrontContent,
			settingsRevision: null,
		});
	});

	it("parses saved sections tolerantly (invalid → not configured, never broken markup)", () => {
		const settings = parseStorefrontSettings({
			[K.hero]: serializeSection({
				rev: "r1",
				heading: "  Libre  ",
				subheading: "x".repeat(500),
				ctaLabel: "Voir",
				destination: { type: "collection", collectionId: COL },
				image: { url: "javascript:alert(1)", alt: "a" },
			}),
			[K.announcement]: "{not json",
			[K.featuredCollections]: serializeSection({
				rev: "r2",
				collectionIds: [
					COL,
					COL,
					"bad id!",
					COL2,
					"Q29sbGVjdGlvbjoz",
					"Q29sbGVjdGlvbjo0",
					"Q29sbGVjdGlvbjo1",
				],
			}),
			[K.featuredProducts]: serializeSection({ rev: "r3", mode: "manual", productIds: [PROD] }),
			[K.about]: JSON.stringify({ v: 2, title: "future version" }),
		});
		expect(settings.hero).toMatchObject({
			heading: "Libre",
			destination: { type: "collection", collectionId: COL },
			image: null,
			imageSource: "signature",
		});
		expect(settings.hero!.subheading).toHaveLength(160);
		expect(settings.announcement).toBeUndefined();
		// Deduplicated, invalid ids dropped, at most 4.
		expect(settings.featuredCollections!.collectionIds).toEqual([
			COL,
			COL2,
			"Q29sbGVjdGlvbjoz",
			"Q29sbGVjdGlvbjo0",
		]);
		expect(settings.featuredProducts).toEqual({ rev: "r3", mode: "manual", productIds: [PROD] });
		expect(settings.about).toBeUndefined();
	});

	it("overlays only the saved sections; an empty selection stays empty (section hidden)", () => {
		const content = applyStorefrontSettings(
			defaultStorefrontContent,
			parseStorefrontSettings({
				[K.announcement]: serializeSection({ rev: "a", enabled: false, message: "Soldes" }),
				[K.featuredCollections]: serializeSection({ rev: "b", collectionIds: [] }),
				[K.featuredProducts]: serializeSection({ rev: "c", mode: "automatic", productIds: [PROD] }),
				[K.hero]: serializeSection({
					rev: "d",
					heading: "Nouvelle saison",
					subheading: "",
					ctaLabel: "Tout voir",
					destination: { type: "all" },
					image: {
						url: "https://media.example.com/file_upload/hero.jpg",
						alt: "Abaya bordeaux",
						position: "top",
					},
				}),
				[K.instagram]: "",
				[K.email]: "Contact@Muriideen.SN",
				[K.revision]: "rev-9",
			}),
		);
		expect(content.settingsRevision).toBe("rev-9");
		expect(content.chrome.announcementBar).toMatchObject({ enabled: false, message: "Soldes" });
		expect(content.surfaces.homepage.featuredCollections.collectionIds).toEqual([]);
		// Manual picks are kept while automatic mode is on.
		expect(content.surfaces.homepage.featuredProducts).toMatchObject({
			mode: "automatic",
			productIds: [PROD],
		});
		expect(content.surfaces.homepage.hero).toMatchObject({
			heading: "Nouvelle saison",
			subheading: "",
			ctaTarget: "all",
			backgroundImage: "https://media.example.com/file_upload/hero.jpg",
			mobileImage: null,
			imageAlt: "Abaya bordeaux",
			imagePosition: "top",
			// Not edited by Ma vitrine: the default eyebrow stays.
			eyebrow: defaultStorefrontContent.surfaces.homepage.hero.eyebrow,
		});
		expect(content.contact).toMatchObject({ instagram: null, email: "contact@muriideen.sn" });
		// Untouched sections keep their defaults.
		expect(content.surfaces.about).toEqual(defaultStorefrontContent.surfaces.about);
	});

	it("banner visual source: saved banners keep what they showed; the collection image is resolved at render time", () => {
		const photo = { url: "https://media.example.com/file_upload/hero.jpg", alt: "Abaya", position: "left" };
		const hero = (extra: Record<string, unknown>) =>
			serializeSection({
				rev: "h",
				heading: "H",
				subheading: "",
				ctaLabel: "Voir",
				destination: { type: "collection", collectionId: COL },
				...extra,
			});
		// Saved before image sources existed: a photo stays a custom photo, none stays the motif.
		expect(parseHero(hero({ image: photo }))?.imageSource).toBe("custom");
		expect(parseHero(hero({ image: null }))?.imageSource).toBe("signature");
		// « Image personnalisée » without a usable photo cannot render: the motif.
		expect(parseHero(hero({ imageSource: "custom", image: null }))?.imageSource).toBe("signature");
		expect(parseHero(hero({ imageSource: "sideways", image: null }))?.imageSource).toBe("signature");

		const overlay = (extra: Record<string, unknown>) =>
			applyStorefrontSettings(defaultStorefrontContent, parseStorefrontSettings({ [K.hero]: hero(extra) }))
				.surfaces.homepage.hero;
		// Collection image: nothing copied — the homepage reads the collection's cover; the kept photo is not shown.
		expect(overlay({ imageSource: "collection", image: photo })).toMatchObject({
			useCollectionImage: true,
			backgroundImage: null,
			imageAlt: "",
			imagePosition: "center",
			collectionId: COL,
		});
		expect(overlay({ imageSource: "signature", image: photo })).toMatchObject({
			useCollectionImage: false,
			backgroundImage: null,
		});
		expect(overlay({ imageSource: "custom", image: photo })).toMatchObject({
			useCollectionImage: false,
			backgroundImage: photo.url,
			imageAlt: "Abaya",
			imagePosition: "left",
		});
	});

	it("TikTok: username or profile URL; empty hides the link; no default account", () => {
		expect(normalizeTiktok("@Muri.Ideen")).toBe("muri.ideen");
		expect(normalizeTiktok("https://www.tiktok.com/@muriideen?lang=fr")).toBe("muriideen");
		expect(normalizeTiktok("tiktok.com/@muri_ideen/")).toBe("muri_ideen");
		for (const bad of [
			"javascript:alert(1)",
			"https://evil.example/@muriideen",
			"https://tiktok.com.evil.example/@muriideen",
			"https://www.tiktok.com/muriideen",
			"https://www.tiktok.com/@muriideen/video/123",
			"a",
			"x".repeat(25),
			"muriideen.",
			"a b",
		])
			expect(normalizeTiktok(bad)).toBeNull();
		const contact = (metadata: Record<string, string>) =>
			applyStorefrontSettings(defaultStorefrontContent, parseStorefrontSettings(metadata)).contact;
		expect(contact({}).tiktok).toBeUndefined();
		expect(contact({ [K.tiktok]: "muriideen" }).tiktok).toBe("https://www.tiktok.com/@muriideen");
		expect(contact({ [K.tiktok]: "" }).tiktok).toBeNull();
		expect(contact({ [K.tiktok]: "https://evil.example/x" }).tiktok).toBeNull();
	});

	it("About text: paragraphs, line breaks, **bold** and *italic* only — never HTML", () => {
		expect(splitParagraphs("Un.\n\n\n\nDeux\nsuite")).toEqual(["Un.", "Deux\nsuite"]);
		expect(parseInline("Une **maison** *libre*\n<script>x</script>")).toEqual([
			{ text: "Une " },
			{ text: "maison", bold: true },
			{ text: " " },
			{ text: "libre", italic: true },
			{ lineBreak: true },
			{ text: "<script>x</script>" },
		]);
		expect(parseInline("**pas fermé")).toEqual([{ text: "**pas fermé" }]);
	});

	it("normalizes contact channels and refuses unsafe values", () => {
		expect(normalizeInstagram("@Muriideen")).toBe("muriideen");
		expect(normalizeInstagram("https://www.instagram.com/muriideen/?hl=fr")).toBe("muriideen");
		expect(normalizeInstagram("instagram.com/muri.ideen")).toBe("muri.ideen");
		for (const bad of [
			"javascript:alert(1)",
			"https://evil.example/muriideen",
			"a..b",
			".abc",
			"x".repeat(31),
			"a b",
		])
			expect(normalizeInstagram(bad)).toBeNull();
		expect(normalizeEmail(" Bonjour@Muriideen.SN ")).toBe("bonjour@muriideen.sn");
		expect(normalizeEmail("pas-une-adresse")).toBeNull();
		expect(normalizeEmail("a@b")).toBeNull();
		expect(isSafeImageUrl("https://cdn.example.com/a.jpg")).toBe(true);
		expect(isSafeImageUrl("data:image/png;base64,AAAA")).toBe(false);
		expect(isSafeImageUrl("https://user:pass@cdn.example.com/a.jpg")).toBe(false);
	});
});
