import { beforeEach, describe, expect, it, vi } from "vitest";
import { testEnv } from "@studio/test/fixtures";

vi.mock("server-only", () => ({}));
vi.mock("@studio/lib/env", () => ({
	getStudioEnv: () => ({ ...testEnv, channel: "boutique", storefrontUrl: "http://shop.test/" }),
}));

const rules = await import("./rules");
const ops = await import("./operations");
const refs = await import("@studio/lib/services/catalogue-references");
const { STOREFRONT_SETTINGS_KEYS: K, serializeSection } = await import("@/lib/merchant-settings/storefront");
const { SETTLEMENT_METADATA_KEYS: S, SETTLEMENT_AUDIT_METADATA_KEY } =
	await import("@/lib/merchant-settings/settlement");
const { CONTACT_KEYS, SETTLEMENT_KEYS, fingerprint } = await import("./service");

const CH = "Q2hhbm5lbDox";
const col = (n: number) => btoa(`Collection:${n}`);
const prod = (n: number) => btoa(`Product:${n}`);

/* ============================================================== fake Saleor */

function fake(metadata: Record<string, string> = {}) {
	const state = {
		metadata: { ...metadata },
		privateLog: null as string | null,
		collections: new Map<string, { name: string; published: boolean; inChannel: boolean }>(),
		products: new Map<string, { name: string; published: boolean; visible: boolean }>(),
		writes: [] as { name: string; variables: Record<string, unknown> }[],
		uploads: [] as Blob[],
	};
	const listing = (published: boolean, extra: Record<string, unknown> = {}) => [
		{ channel: { id: CH }, isPublished: published, publishedAt: null, ...extra },
	];
	const product = (id: string) => {
		const p = state.products.get(id)!;
		return {
			id,
			name: p.name,
			created: "2026-12-01T10:00:00Z",
			thumbnail: null,
			channelListings: listing(p.published, { visibleInListings: p.visible }),
			pricing: {
				priceRange: {
					start: { gross: { amount: 25000, currency: "XOF" } },
					stop: { gross: { amount: 25000, currency: "XOF" } },
				},
			},
		};
	};
	const handlers: Record<string, (v: Record<string, unknown>) => unknown> = {
		VitrineSettings: (v) => ({
			channel: {
				id: CH,
				slug: "boutique",
				currencyCode: "XOF",
				metafields: Object.fromEntries(
					(v.keys as string[]).flatMap((key) =>
						state.metadata[key] !== undefined ? [[key, state.metadata[key]]] : [],
					),
				),
			},
		}),
		VitrineCollections: () => ({
			collections: {
				pageInfo: { hasNextPage: false, endCursor: null },
				edges: [...state.collections].map(([id, c]) => ({
					node: {
						id,
						name: c.name,
						slug: c.name,
						backgroundImage: null,
						cover: null,
						channelListings: c.inChannel ? listing(c.published) : [],
					},
				})),
			},
		}),
		VitrineProductsByIds: (v) => ({
			products: {
				edges: (v.ids as string[])
					.filter((id) => state.products.has(id))
					.map((id) => ({ node: product(id) })),
			},
		}),
		VitrineMetadataUpdate: (v) => {
			state.writes.push({ name: "VitrineMetadataUpdate", variables: v });
			for (const entry of v.input as { key: string; value: string }[])
				state.metadata[entry.key] = entry.value;
			return { updateMetadata: { errors: [] } };
		},
		VitrineMetadataDelete: (v) => {
			state.writes.push({ name: "VitrineMetadataDelete", variables: v });
			for (const key of v.keys as string[]) delete state.metadata[key];
			for (const entry of v.input as { key: string; value: string }[])
				state.metadata[entry.key] = entry.value;
			return { deleteMetadata: { errors: [] }, updateMetadata: { errors: [] } };
		},
		VitrineSettlementAudit: () => ({ channel: { id: CH, privateMetafield: state.privateLog } }),
		VitrineSettlementUpdate: (v) => {
			state.writes.push({ name: "VitrineSettlementUpdate", variables: v });
			for (const entry of v.input as { key: string; value: string }[])
				state.metadata[entry.key] = entry.value;
			state.privateLog = (v.audit as { value: string }[])[0]!.value;
			return { updateMetadata: { errors: [] }, updatePrivateMetadata: { errors: [] } };
		},
		VitrineFileUpload: () => ({
			fileUpload: {
				uploadedFile: {
					url: "http://localhost:8000/media/file_upload/vitrine_abc.jpg",
					contentType: "image/jpeg",
				},
				errors: [],
			},
		}),
	};
	const saleor = vi.fn(
		async (
			document: { toString(): string },
			options?: { variables?: Record<string, unknown>; uploads?: Record<string, { file: Blob }> },
		) => {
			const name = /(?:query|mutation) (\w+)/.exec(document.toString())?.[1] ?? "?";
			for (const upload of Object.values(options?.uploads ?? {})) state.uploads.push(upload.file);
			const handler = handlers[name];
			if (!handler) throw new Error(`unexpected ${name}`);
			return { ok: true, data: handler(options?.variables ?? {}) };
		},
	);
	return { state, saleor };
}

const CONTENT_EDITOR = ["vitrine.view", "vitrine.edit"];
const EDITOR = [...CONTENT_EDITOR, "vitrine.merchandising"];
const OWNER = [...EDITOR, "vitrine.contact", "settlement.view", "settlement.manage", "studio.access"];
const session = (saleor: unknown, capabilities = OWNER, reason = "missing_permission") =>
	({
		identity: {
			id: "VXNlcjox",
			permissions: new Set(["MANAGE_PAGES", "MANAGE_CHANNELS", "MANAGE_PRODUCTS"]),
		},
		can: (capability: string) =>
			capabilities.includes(capability) ? { allowed: true } : { allowed: false, reason },
		saleor,
	}) as never;

let audits: string[] = [];
beforeEach(() => {
	audits = [];
	vi.spyOn(console, "info").mockImplementation((line: unknown) => void audits.push(String(line)));
	vi.spyOn(console, "log").mockImplementation((line: unknown) => void audits.push(String(line)));
});

/* ===================================================================== rules */

describe("rules", () => {
	it("banner: required texts, limits, no HTML, destination and image description", () => {
		const ok = rules.checkHero({
			heading: "Libre",
			subheading: "",
			ctaLabel: "Voir",
			destination: { type: "all" },
			imageSource: "signature",
			image: null,
		});
		expect(ok.ok).toBe(true);
		const bad = rules.checkHero({
			heading: "",
			subheading: "<b>x</b>",
			ctaLabel: "x".repeat(33),
			destination: { type: "collection", collectionId: "nope!" },
			image: { url: "https://x.test/a.jpg", alt: "", position: "diagonal" },
		});
		expect(bad.ok).toBe(false);
		if (!bad.ok)
			expect(Object.keys(bad.fieldErrors).sort()).toEqual([
				"ctaLabel",
				"destination",
				"heading",
				"imageSource",
				"subheading",
			]);
	});

	it("banner visual: three sources; a custom photo needs a description, and is kept under another source", () => {
		const base = {
			heading: "Libre",
			subheading: "",
			ctaLabel: "Voir",
			destination: { type: "collection", collectionId: col(1) },
		};
		const photo = { url: "https://x.test/a.jpg", alt: "", position: "top" };
		const empty = rules.checkHero({ ...base, imageSource: "custom", image: null });
		expect(empty.ok || empty.fieldErrors).toEqual({ image: expect.stringMatching(/Ajoutez une photo/) });
		const noAlt = rules.checkHero({ ...base, imageSource: "custom", image: photo });
		expect(noAlt.ok || Object.keys(noAlt.fieldErrors)).toEqual(["imageAlt"]);
		// Another source shown: the photo (even without its description yet) is kept, not dropped.
		const kept = rules.checkHero({ ...base, imageSource: "collection", image: photo });
		expect(kept).toMatchObject({
			ok: true,
			value: { imageSource: "collection", image: { url: photo.url, position: "top" } },
		});
	});

	it("announcement: a message is required when enabled; one mobile line at most", () => {
		expect(rules.checkAnnouncement({ enabled: true, message: " " }).ok).toBe(false);
		expect(rules.checkAnnouncement({ enabled: false, message: "" }).ok).toBe(true);
		expect(rules.checkAnnouncement({ enabled: true, message: "x".repeat(49) }).ok).toBe(false);
	});

	it("selections: real ids only, no duplicates, 4 collections and 8 creations at most", () => {
		expect(rules.checkFeaturedCollections({ collectionIds: [col(1), col(1)] })).toMatchObject({ ok: false });
		expect(rules.checkFeaturedCollections({ collectionIds: [1, 2, 3, 4, 5].map(col) })).toMatchObject({
			ok: false,
		});
		expect(rules.checkFeaturedCollections({ collectionIds: ["<x>"] })).toMatchObject({ ok: false });
		expect(rules.checkFeaturedCollections({ collectionIds: [] })).toEqual({
			ok: true,
			value: { collectionIds: [] },
		});
		expect(
			rules.checkFeaturedProducts({ mode: "manual", productIds: [1, 2, 3, 4, 5, 6, 7, 8, 9].map(prod) }),
		).toMatchObject({ ok: false });
		expect(rules.checkFeaturedProducts({ mode: "automatic", productIds: [prod(1)] })).toMatchObject({
			ok: true,
		});
	});

	it("contact: WhatsApp required while manual settlement is the only checkout; others optional and validated", () => {
		const none = rules.checkContact({ instagram: "", whatsapp: "", email: "" });
		expect(none.ok).toBe(false);
		if (!none.ok) expect(none.fieldErrors.whatsapp).toMatch(/preuve de leur paiement/);
		expect(rules.checkContact({ instagram: "", whatsapp: "77 000 00 01", email: "" })).toEqual({
			ok: true,
			value: { instagram: null, tiktok: null, whatsapp: "221770000001", email: null },
		});
		const bad = rules.checkContact({
			instagram: "javascript:x",
			tiktok: "https://evil.example/@muriideen",
			whatsapp: "12",
			email: "x@",
		});
		expect(bad.ok).toBe(false);
		if (!bad.ok)
			expect(Object.keys(bad.fieldErrors).sort()).toEqual(["email", "instagram", "tiktok", "whatsapp"]);
		expect(
			rules.checkContact({ tiktok: "https://www.tiktok.com/@Muri.ideen?lang=fr", whatsapp: "770000001" }),
		).toMatchObject({
			ok: true,
			value: { tiktok: "muri.ideen" },
		});
	});

	it("payment methods: Senegalese mobiles, holder required when enabled, at least one method", () => {
		const method = (enabled: boolean, phone = "", holderName = "") => ({ enabled, phone, holderName });
		expect(rules.checkSettlement({ wave: method(false), orangeMoney: method(false) }, null)).toMatchObject({
			ok: false,
			message: expect.stringMatching(/au moins un moyen/),
		});
		const bad = rules.checkSettlement(
			{ wave: method(true, "33 822 00 00", ""), orangeMoney: method(false) },
			null,
		);
		expect(bad.ok).toBe(false);
		if (!bad.ok) expect(Object.keys(bad.fieldErrors).sort()).toEqual(["wave.holderName", "wave.phone"]);
		expect(
			rules.checkSettlement(
				{ wave: method(true, "77 000 00 01", "Test Fictif"), orangeMoney: method(false) },
				"221770000009",
			),
		).toMatchObject({
			ok: true,
			value: {
				whatsapp: "221770000009",
				wave: { enabled: true, phone: "221770000001", holderName: "Test Fictif" },
			},
		});
	});

	it("images: size read from the file header; hidden metadata (EXIF, text chunks) removed, pixels kept", () => {
		const u32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
		const chunk = (type: string, data: number[]) => [
			...u32(data.length),
			...[...type].map((c) => c.charCodeAt(0)),
			...data,
			0,
			0,
			0,
			0,
		];
		const png = new Uint8Array([
			0x89,
			0x50,
			0x4e,
			0x47,
			0x0d,
			0x0a,
			0x1a,
			0x0a,
			...chunk("IHDR", [...u32(1600), ...u32(900), 8, 2, 0, 0, 0]),
			...chunk("tEXt", [...[..."GPS"].map((c) => c.charCodeAt(0)), 0, 49]),
			...chunk("IDAT", [1, 2, 3]),
			...chunk("IEND", []),
		]);
		expect(rules.imageInfo(png)).toEqual({ format: "png", width: 1600, height: 900 });
		const cleanPng = rules.stripImageMetadata(png, "png");
		expect(String.fromCharCode(...cleanPng)).not.toContain("tEXt");
		expect(String.fromCharCode(...cleanPng)).toContain("IDAT");

		const exif = [
			0xff,
			0xe1,
			0x00,
			0x0c,
			...[..."Exif"].map((c) => c.charCodeAt(0)),
			0,
			0,
			0x47,
			0x50,
			0x53,
			0x21,
		];
		const sof = [0xff, 0xc0, 0x00, 0x11, 8, 0x03, 0x84, 0x06, 0x40, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1];
		const jpeg = new Uint8Array([
			0xff,
			0xd8,
			...exif,
			...sof,
			0xff,
			0xda,
			0x00,
			0x04,
			1,
			2,
			9,
			9,
			9,
			0xff,
			0xd9,
		]);
		expect(rules.imageInfo(jpeg)).toEqual({ format: "jpeg", width: 1600, height: 900 });
		const cleanJpeg = rules.stripImageMetadata(jpeg, "jpeg");
		expect(String.fromCharCode(...cleanJpeg)).not.toContain("Exif");
		expect(rules.imageInfo(cleanJpeg)).toEqual({ format: "jpeg", width: 1600, height: 900 });
		expect(Array.from(cleanJpeg.slice(-7))).toEqual([1, 2, 9, 9, 9, 0xff, 0xd9]);
		expect(rules.imageInfo(new Uint8Array(40))).toBeNull();
	});

	it("overview summaries never show payment numbers", () => {
		const settlement = {
			whatsapp: "221770000009",
			wave: { enabled: true, phone: "221770000001", holderName: "Test" },
			orangeMoney: { enabled: false, phone: null, holderName: null },
		};
		const context = { settings: { revision: null }, settlement, collectionName: () => null };
		expect(rules.summarize("reglement", context)).toBe("Wave activé");
		expect(rules.summarize("contact", context)).toBe("Instagram · WhatsApp");
		expect(rules.summarize("a-decouvrir", context)).toMatch(/Mode automatique/);
		expect(
			rules.summarize("collections", {
				...context,
				settings: {
					revision: null,
					featuredCollections: { rev: "1", collectionIds: [col(1), col(2), col(3)] },
				},
			}),
		).toBe("3 collections sur 4");
		for (const slug of [
			"banniere",
			"annonce",
			"collections",
			"a-decouvrir",
			"a-propos",
			"contact",
			"reglement",
		])
			expect(rules.summarize(slug, context)).not.toMatch(/77|221/);
	});
});

/* ================================================================ operations */

describe("saving a section", () => {
	it("writes that section's key and the revision only — unknown keys and other sections untouched", async () => {
		const { state, saleor } = fake({
			"other.app.key": "keep",
			[K.announcement]: serializeSection({ rev: "a1", enabled: true, message: "Hello" }),
		});
		state.collections.set(col(1), { name: "Ramadan", published: true, inChannel: true });
		const result = await ops.saveFeaturedCollections(session(saleor), {
			value: { collectionIds: [col(1)] },
			rev: "none",
		});
		expect(result).toMatchObject({ ok: true, message: "Collections à la une enregistrée." });
		expect(state.writes).toHaveLength(1);
		const keys = (state.writes[0]!.variables.input as { key: string }[]).map((entry) => entry.key);
		expect(keys).toEqual([K.featuredCollections, K.revision]);
		expect(state.metadata["other.app.key"]).toBe("keep");
		expect(JSON.parse(state.metadata[K.featuredCollections]!)).toMatchObject({
			v: 1,
			collectionIds: [col(1)],
		});
	});

	it("refuses a form older than what Saleor holds (stale), without writing", async () => {
		const { state, saleor } = fake({
			[K.announcement]: serializeSection({ rev: "newer", enabled: true, message: "A" }),
		});
		const result = await ops.saveAnnouncement(session(saleor), {
			value: { enabled: true, message: "B" },
			rev: "older",
		});
		expect(result).toMatchObject({ ok: false, stale: true });
		expect(state.writes).toEqual([]);
	});

	it("refuses staff without the right, on the server", async () => {
		const { state, saleor } = fake();
		expect(
			await ops.saveAnnouncement(session(saleor, ["vitrine.view"]), {
				value: { enabled: false, message: "" },
				rev: "none",
			}),
		).toMatchObject({ ok: false });
		// Content rights without catalogue access (MANAGE_PRODUCTS): no banner or catalogue selections.
		const hero = {
			heading: "x",
			subheading: "",
			ctaLabel: "y",
			destination: { type: "all" },
			imageSource: "signature",
			image: null,
		};
		expect(await ops.saveHero(session(saleor, CONTENT_EDITOR), { value: hero, rev: "none" })).toMatchObject({
			ok: false,
		});
		expect(
			await ops.saveFeaturedCollections(session(saleor, CONTENT_EDITOR), {
				value: { collectionIds: [] },
				rev: "none",
			}),
		).toMatchObject({ ok: false });
		expect(
			await ops.saveContact(session(saleor, EDITOR), {
				value: { instagram: "", whatsapp: "770000001", email: "" },
				fingerprint: "x",
			}),
		).toMatchObject({ ok: false });
		expect(await ops.saveSettlement(session(saleor, EDITOR), {})).toMatchObject({ ok: false });
		expect(saleor).not.toHaveBeenCalled();
		expect(state.writes).toEqual([]);
	});

	it("announcement and About need no catalogue access", async () => {
		const { state, saleor } = fake();
		expect(
			await ops.saveAnnouncement(session(saleor, CONTENT_EDITOR), {
				value: { enabled: true, message: "Soldes" },
				rev: "none",
			}),
		).toMatchObject({ ok: true });
		expect(state.writes).toHaveLength(1);
	});

	it("collections: a newly added draft is refused; one already saved may stay (it just does not show)", async () => {
		const { state, saleor } = fake({
			[K.featuredCollections]: serializeSection({ rev: "c1", collectionIds: [col(2)] }),
		});
		state.collections.set(col(1), { name: "Brouillon", published: false, inChannel: true });
		state.collections.set(col(2), { name: "Ancienne", published: false, inChannel: true });
		state.collections.set(col(3), { name: "Été", published: true, inChannel: true });
		expect(
			await ops.saveFeaturedCollections(session(saleor), { value: { collectionIds: [col(1)] }, rev: "c1" }),
		).toMatchObject({
			ok: false,
			message: expect.stringMatching(/« Brouillon » n'est pas visible/),
		});
		expect(
			await ops.saveFeaturedCollections(session(saleor), {
				value: { collectionIds: [col(3), col(2)] },
				rev: "c1",
			}),
		).toMatchObject({ ok: true });
		// Order kept exactly.
		expect(JSON.parse(state.metadata[K.featuredCollections]!).collectionIds).toEqual([col(3), col(2)]);
	});

	it("« À découvrir »: manual picks must be visible when added; switching to automatic keeps them", async () => {
		const { state, saleor } = fake();
		state.products.set(prod(1), { name: "Abaya", published: true, visible: true });
		state.products.set(prod(2), { name: "Caché", published: true, visible: false });
		expect(
			await ops.saveFeaturedProducts(session(saleor), {
				value: { mode: "manual", productIds: [prod(2)] },
				rev: "none",
			}),
		).toMatchObject({ ok: false });
		const saved = await ops.saveFeaturedProducts(session(saleor), {
			value: { mode: "manual", productIds: [prod(1)] },
			rev: "none",
		});
		expect(saved.ok).toBe(true);
		const rev = saved.ok ? saved.rev : "";
		expect(
			await ops.saveFeaturedProducts(session(saleor), {
				value: { mode: "automatic", productIds: [prod(1)] },
				rev,
			}),
		).toMatchObject({ ok: true });
		expect(JSON.parse(state.metadata[K.featuredProducts]!)).toMatchObject({
			mode: "automatic",
			productIds: [prod(1)],
		});
	});

	it("banner: only an image this Studio uploaded (signed) or the one already saved can be saved", async () => {
		const { state, saleor } = fake();
		const base = {
			heading: "Libre",
			subheading: "",
			ctaLabel: "Voir",
			destination: { type: "all" },
			imageSource: "custom",
		};
		const outside = await ops.saveHero(session(saleor), {
			value: {
				...base,
				image: {
					url: "https://tracker.example/pixel.jpg",
					token: "forged",
					alt: "Photo",
					position: "center",
				},
			},
			rev: "none",
		});
		expect(outside).toMatchObject({ ok: false, fieldErrors: { image: expect.any(String) } });
		const big = new Uint8Array(64);
		big.set([
			0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 6, 0x40, 0,
			0, 3, 0x84,
		]);
		const upload = await ops.uploadVitrineImage(session(saleor), new Blob([big], { type: "image/png" }));
		expect(upload).toMatchObject({ ok: true, width: 1600, height: 900 });
		if (!upload.ok) return;
		const saved = await ops.saveHero(session(saleor), {
			value: {
				...base,
				image: { url: upload.url, token: upload.token, alt: "Abaya bordeaux", position: "top" },
			},
			rev: "none",
		});
		expect(saved.ok).toBe(true);
		expect(JSON.parse(state.metadata[K.hero]!).image).toEqual({
			url: upload.url,
			alt: "Abaya bordeaux",
			position: "top",
		});
		expect(state.metadata[K.hero]).not.toContain("base64");
		// Switching to the signature motif keeps the saved photo (no new upload or signature needed).
		const switched = await ops.saveHero(session(saleor), {
			value: {
				...base,
				imageSource: "signature",
				image: { url: upload.url, alt: "Abaya bordeaux", position: "top" },
			},
			rev: saved.ok ? saved.rev : "",
		});
		expect(switched.ok).toBe(true);
		expect(JSON.parse(state.metadata[K.hero]!)).toMatchObject({
			imageSource: "signature",
			image: { url: upload.url },
		});
	});

	it("images: wrong format or too small refused before anything is stored", async () => {
		const { state, saleor } = fake();
		expect(
			await ops.uploadVitrineImage(session(saleor), new Blob(["GIF89a........................"])),
		).toMatchObject({ ok: false });
		const small = new Uint8Array(64);
		small.set([
			0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 2, 0, 0, 0,
			1, 0,
		]);
		expect(await ops.uploadVitrineImage(session(saleor), new Blob([small]))).toMatchObject({
			ok: false,
			message: expect.stringMatching(/trop petite/),
		});
		expect(state.uploads).toEqual([]);
	});

	it("images: minimum size per layout — banner 1200 × 600, About 1080 × 600", async () => {
		const { saleor } = fake();
		const png = (width: number, height: number) => {
			const bytes = new Uint8Array(64);
			bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
			new DataView(bytes.buffer).setUint32(16, width);
			new DataView(bytes.buffer).setUint32(20, height);
			return new Blob([bytes], { type: "image/png" });
		};
		// A 1080 × 1350 portrait photo: fine for the About page, too narrow for the banner.
		expect(await ops.uploadVitrineImage(session(saleor), png(1080, 1350), "hero")).toMatchObject({
			ok: false,
			message: expect.stringMatching(/1200 × 600/),
		});
		expect(await ops.uploadVitrineImage(session(saleor), png(1080, 1350), "about")).toMatchObject({
			ok: true,
		});
		expect(await ops.uploadVitrineImage(session(saleor), png(1000, 1350), "about")).toMatchObject({
			ok: false,
		});
		expect(await ops.uploadVitrineImage(session(saleor), png(1600, 900), "elsewhere")).toMatchObject({
			ok: false,
		});
	});

	it("« Revenir au contenu par défaut » removes that key only", async () => {
		const { state, saleor } = fake({
			[K.hero]: serializeSection({
				rev: "h1",
				heading: "x",
				subheading: "",
				ctaLabel: "y",
				destination: { type: "all" },
				image: null,
			}),
			[K.about]: serializeSection({ rev: "a1", title: "t", intro: "", body: "b", image: null }),
		});
		expect(await ops.resetSection(session(saleor), { section: "hero", rev: "h1" })).toMatchObject({
			ok: true,
		});
		expect(state.metadata[K.hero]).toBeUndefined();
		expect(state.metadata[K.about]).toBeDefined();
	});
});

describe("contact and payment methods", () => {
	it("contact: owner only, stale-checked, four keys plus the revision; no extra step while WhatsApp is unchanged", async () => {
		const { state, saleor } = fake({ [S.whatsapp]: "221770000009" });
		const print = fingerprint(state.metadata, CONTACT_KEYS);
		const result = await ops.saveContact(session(saleor), {
			value: {
				instagram: "@Muriideen",
				tiktok: "tiktok.com/@muriideen",
				whatsapp: "77 000 00 09",
				email: "contact@example.com",
			},
			fingerprint: print,
		});
		expect(result).toMatchObject({ ok: true });
		expect((state.writes[0]!.variables.input as { key: string }[]).map((entry) => entry.key).sort()).toEqual(
			[S.whatsapp, K.instagram, K.tiktok, K.email, K.revision].sort(),
		);
		expect(state.metadata).toMatchObject({
			[K.instagram]: "muriideen",
			[K.tiktok]: "muriideen",
			[K.email]: "contact@example.com",
		});
		expect(state.privateLog).toBeNull();
		expect(
			await ops.saveContact(session(saleor), {
				value: { instagram: "", whatsapp: "770000009", email: "" },
				fingerprint: print,
			}),
		).toMatchObject({ stale: true });
	});

	it("WhatsApp (receives payment proofs): owner with a recent sign-in, confirmation of previous → proposed, private log", async () => {
		const { state, saleor } = fake({ [S.whatsapp]: "221770000009" });
		const print = fingerprint(state.metadata, CONTACT_KEYS);
		const value = { instagram: "", tiktok: "", whatsapp: "77 000 00 08", email: "" };
		// Owner whose sign-in is older than 5 minutes: refused on the server.
		const contactOnly = OWNER.filter((capability) => capability !== "settlement.manage");
		expect(
			await ops.saveContact(session(saleor, contactOnly, "reauthentication_required"), {
				value,
				fingerprint: print,
			}),
		).toMatchObject({
			ok: false,
			message: expect.stringMatching(/Mon compte/),
			fieldErrors: { whatsapp: expect.any(String) },
		});
		// Not confirmed, or confirmed for another number: the previous and proposed numbers come back.
		const ask = {
			ok: false,
			needsConfirmation: true,
			whatsappChange: { before: "+221 77 000 00 09", after: "+221 77 000 00 08", token: "221770000008" },
		};
		expect(await ops.saveContact(session(saleor), { value, fingerprint: print })).toMatchObject(ask);
		expect(
			await ops.saveContact(session(saleor), {
				value,
				fingerprint: print,
				confirmed: true,
				confirmedWhatsapp: "221770000007",
			}),
		).toMatchObject(ask);
		expect(state.writes).toEqual([]);
		const saved = await ops.saveContact(session(saleor), {
			value,
			fingerprint: print,
			confirmed: true,
			confirmedWhatsapp: "221770000008",
		});
		expect(saved).toMatchObject({ ok: true, message: expect.stringMatching(/prochaines commandes/) });
		expect(state.metadata[S.whatsapp]).toBe("221770000008");
		expect(state.writes[0]!.name).toBe("VitrineSettlementUpdate");
		expect(JSON.parse(state.privateLog!)).toEqual([
			{ at: expect.any(String), actor: "VXNlcjox", changed: ["whatsapp"] },
		]);
		expect(audits.join("\n")).toMatch(/vitrine\.whatsapp\.updated/);
		expect(audits.join("\n")).not.toMatch(/770000008|770000009/);
	});

	it("payment methods: explicit confirmation of the exact changes; WhatsApp never rewritten; log without numbers", async () => {
		const { state, saleor } = fake({
			[S.whatsapp]: "221770000009",
			[S.waveEnabled]: "true",
			[S.wavePhone]: "221770000001",
			[S.waveHolder]: "Ancien Titulaire",
			[S.orangeMoneyEnabled]: "false",
		});
		const print = fingerprint(state.metadata, SETTLEMENT_KEYS);
		const value = {
			wave: { enabled: true, phone: "77 000 00 02", holderName: "Nouveau Titulaire" },
			orangeMoney: { enabled: false, phone: "", holderName: "" },
		};
		const preview = await ops.previewSettlementChanges(session(saleor), { value });
		expect(preview).toMatchObject({
			ok: true,
			changes: [
				{ field: "wave.phone", before: "+221 77 000 00 01", after: "+221 77 000 00 02" },
				{ field: "wave.holderName", before: "Ancien Titulaire", after: "Nouveau Titulaire" },
			],
		});
		expect(await ops.saveSettlement(session(saleor), { value, fingerprint: print })).toMatchObject({
			ok: false,
			needsConfirmation: true,
		});
		expect(
			await ops.saveSettlement(session(saleor), {
				value,
				fingerprint: print,
				confirmed: true,
				confirmedFields: ["wave.phone"],
			}),
		).toMatchObject({
			needsConfirmation: true,
		});
		expect(state.writes).toEqual([]);
		const saved = await ops.saveSettlement(session(saleor), {
			value,
			fingerprint: print,
			confirmed: true,
			confirmedFields: ["wave.holderName", "wave.phone"],
		});
		expect(saved).toMatchObject({ ok: true, message: expect.stringMatching(/prochaines commandes/) });
		const written = (state.writes[0]!.variables.input as { key: string }[]).map((entry) => entry.key);
		expect(written).not.toContain(S.whatsapp);
		expect(state.metadata[S.wavePhone]).toBe("221770000002");
		expect(JSON.parse(state.privateLog!)).toEqual([
			{ at: expect.any(String), actor: "VXNlcjox", changed: ["wave.phone", "wave.holderName"] },
		]);
		expect((state.writes[0]!.variables.audit as { key: string }[])[0]!.key).toBe(
			SETTLEMENT_AUDIT_METADATA_KEY,
		);
		// Application log: field names only.
		expect(audits.join("\n")).not.toMatch(/770000002|Nouveau Titulaire/);
	});

	it("payment methods: a stale sign-in asks to confirm the password first", async () => {
		const { saleor } = fake();
		const caps = OWNER.filter((capability) => capability !== "settlement.manage");
		expect(await ops.saveSettlement(session(saleor, caps, "reauthentication_required"), {})).toMatchObject({
			ok: false,
			message: expect.stringMatching(/Mon compte/),
		});
	});

	it("« Actualiser la boutique » writes the revision marker only", async () => {
		const { state, saleor } = fake({ [S.wavePhone]: "221770000001" });
		expect(await ops.retryStorefrontRefresh(session(saleor))).toMatchObject({ ok: true });
		expect((state.writes[0]!.variables.input as { key: string }[]).map((entry) => entry.key)).toEqual([
			K.revision,
		]);
	});
});

describe("catalogue protections read the saved configuration", () => {
	it("collections named by the banner or the featured selection; products picked in « À découvrir »", () => {
		const settings = {
			revision: null,
			hero: {
				rev: "1",
				heading: "",
				subheading: "",
				ctaLabel: "",
				destination: { type: "collection" as const, collectionId: col(1) },
				imageSource: "collection" as const,
				image: null,
			},
			featuredCollections: { rev: "2", collectionIds: [col(1), col(2)] },
			featuredProducts: { rev: "3", mode: "automatic" as const, productIds: [prod(5)] },
		};
		const home = { hero: { collectionSlug: "" }, featuredCollections: { collectionSlugs: [] } };
		expect(
			refs.homepageCollectionReferences({ id: col(1), slug: "ramadan" }, home, settings).map((r) => r.href),
		).toEqual(["/vitrine/banniere", "/vitrine/collections"]);
		expect(refs.homepageCollectionReferences({ id: col(3), slug: "ete" }, home, settings)).toEqual([]);
		// Still protected while automatic mode is on (the manual selection is kept).
		expect(refs.homepageProductReferences(prod(5), settings)).toEqual([
			{ kind: "homepage", label: "À découvrir", href: "/vitrine/a-decouvrir" },
		]);
		expect(refs.homepageProductReferences(prod(6), settings)).toEqual([]);
	});
});
