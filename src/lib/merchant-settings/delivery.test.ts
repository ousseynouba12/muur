import { describe, expect, it } from "vitest";
import {
	allDestinations,
	canonicalDestination,
	checkArea,
	checkPickup,
	decideShippingMethod,
	excludedShippingMethods,
	nationalOfferConsistent,
	formatDeliveryDelayFr,
	isQuoteMethod,
	methodInfo,
	quoteMethodKeys,
	normalizeDestination,
	parseDeliverySettings,
	serializeDeliverySettings,
	shippingMethodKey,
	thresholdBounds,
	type DeliverySettings,
} from "./delivery";

const gid = (type: string, pk: number) => btoa(`${type}:${pk}`);
const SETTINGS: DeliverySettings = {
	rev: "r1",
	areas: [
		{
			id: "a",
			methodId: gid("ShippingMethodType", 10),
			freeMethodId: gid("ShippingMethodType", 11),
			destinations: ["Plateau", "Médina"],
		},
		{ id: "b", methodId: gid("ShippingMethodType", 20), freeMethodId: null, destinations: ["Pikine"] },
		{
			id: "c",
			methodId: gid("ShippingMethodType", 30),
			freeMethodId: null,
			destinations: ["Thiès"],
			offered: false,
		},
	],
	pickup: { enabled: false, warehouseId: null, name: "", hours: "", instructions: "" },
};

describe("delivery destinations", () => {
	it("compares destinations without case, accents, punctuation or extra spaces", () => {
		expect(normalizeDestination("  DAKAR – Plateau ")).toBe("dakar plateau");
		expect(normalizeDestination("Médina")).toBe(normalizeDestination("MEDINA"));
		expect(normalizeDestination("Point-E")).toBe(normalizeDestination("point e"));
	});

	it("maps Saleor's capitalised city back to the merchant's spelling", () => {
		expect(canonicalDestination(["Médina", "Plateau"], "MÉDINA")).toBe("Médina");
		expect(canonicalDestination(["Médina"], "Dakar")).toBeNull();
	});

	it("lists only offered areas' destinations, once each", () => {
		expect(allDestinations(SETTINGS)).toEqual(["Plateau", "Médina", "Pikine"]);
	});
});

describe("delivery settings storage", () => {
	it("treats a missing key as « nothing configured » and a damaged one as unreadable", () => {
		expect(parseDeliverySettings(undefined)?.areas).toEqual([]);
		expect(parseDeliverySettings("{nope")).toBeNull();
		expect(parseDeliverySettings(JSON.stringify({ v: 2, areas: [] }))).toBeNull();
		expect(parseDeliverySettings(JSON.stringify({ v: 1, areas: [{ id: "x" }] }))).toBeNull();
	});

	it("round-trips and defaults « offered » to true", () => {
		const parsed = parseDeliverySettings(serializeDeliverySettings(SETTINGS))!;
		expect(parsed.areas.map((area) => area.offered)).toEqual([true, true, false]);
		expect(parsed.areas[0]!.destinations).toEqual(["Plateau", "Médina"]);
	});

	it("enables pickup only with a warehouse", () => {
		const parsed = parseDeliverySettings(JSON.stringify({ v: 1, areas: [], pickup: { enabled: true } }))!;
		expect(parsed.pickup.enabled).toBe(false);
	});

	it("reads both Saleor id forms of one shipping method", () => {
		expect(shippingMethodKey(gid("ShippingMethod", 22))).toBe("22");
		expect(shippingMethodKey(gid("ShippingMethodType", 22))).toBe("22");
		expect(shippingMethodKey(gid("Warehouse", 22))).toBeNull();
		expect(shippingMethodKey("not base64 !")).toBeNull();
	});
});

describe("shipping method decisions (webhook and server checks)", () => {
	it("leaves channels without delivery areas unchanged", () => {
		const empty = parseDeliverySettings(null);
		expect(decideShippingMethod(empty, gid("ShippingMethod", 99), "NEW YORK")).toEqual({ allowed: true });
	});

	it("allows an area only for its own destinations, whatever the id form or spelling", () => {
		expect(decideShippingMethod(SETTINGS, gid("ShippingMethod", 10), "PLATEAU").allowed).toBe(true);
		expect(decideShippingMethod(SETTINGS, gid("ShippingMethod", 11), "médina").allowed).toBe(true);
		expect(decideShippingMethod(SETTINGS, gid("ShippingMethod", 10), "PIKINE")).toEqual({
			allowed: false,
			reason: "destination",
		});
		expect(decideShippingMethod(SETTINGS, gid("ShippingMethod", 10), "")).toEqual({
			allowed: false,
			reason: "destination",
		});
	});

	it("refuses methods outside the areas and fails closed on unreadable settings", () => {
		expect(decideShippingMethod(SETTINGS, gid("ShippingMethod", 22), "PLATEAU")).toEqual({
			allowed: false,
			reason: "unmanaged",
		});
		expect(decideShippingMethod(null, gid("ShippingMethod", 10), "PLATEAU")).toEqual({
			allowed: false,
			reason: "config",
		});
	});

	it("answers Saleor with the methods to exclude", () => {
		const body = excludedShippingMethods(
			SETTINGS,
			[gid("ShippingMethod", 10), gid("ShippingMethod", 20), gid("ShippingMethod", 22)],
			"Pikine",
		);
		expect(body.excluded_methods.map((entry) => entry.id)).toEqual([
			gid("ShippingMethod", 10),
			gid("ShippingMethod", 22),
		]);
		expect(body.excluded_methods.every((entry) => entry.reason.length > 0)).toBe(true);
	});
});

describe("free delivery threshold", () => {
	it("leaves no gap or overlap in XOF and in two-decimal currencies", () => {
		expect(thresholdBounds(25000, "XOF")).toEqual({ paidMaximum: 24999, freeMinimum: 25000 });
		expect(thresholdBounds(50, "EUR")).toEqual({ paidMaximum: 49.99, freeMinimum: 50 });
	});
});

describe("delivery time wording", () => {
	it.each([
		[0, 0, "Le jour même"],
		[0, 1, "Le jour même ou le lendemain"],
		[1, 1, "Le lendemain"],
		[2, 2, "En 2 jours"],
		[2, 3, "2 à 3 jours"],
		[null, null, ""],
	])("%s–%s days", (min, max, text) => {
		expect(formatDeliveryDelayFr({ min, max })).toBe(text);
	});
});

describe("area validation", () => {
	const valid = {
		name: "Dakar centre",
		destinations: ["Plateau", "plateau ", "Médina"],
		pricing: "fixed" as const,
		countries: [] as string[],
		acceptOthers: false,
		fee: 1500,
		freeFrom: 25000,
		minDays: 1,
		maxDays: 1,
	};

	it("accepts a complete area and drops duplicate destinations", () => {
		const result = checkArea(valid, []);
		expect(result.ok && result.value.destinations).toEqual(["Plateau", "Médina"]);
	});

	it("refuses a destination already served by another area (accents and case ignored)", () => {
		const result = checkArea({ ...valid, destinations: ["MEDINA"] }, [
			{ name: "Banlieue", destinations: ["Médina"] },
		]);
		expect(!result.ok && result.errors.destinations).toMatch(/déjà desservie par la zone « Banlieue »/);
	});

	it("refuses bad fees, thresholds and delays with French messages", () => {
		const result = checkArea(
			{
				name: "",
				destinations: [],
				pricing: "fixed",
				countries: [],
				acceptOthers: false,
				fee: -1,
				freeFrom: 0,
				minDays: 3,
				maxDays: 1,
			},
			[],
		);
		expect(result.ok).toBe(false);
		if (!result.ok) {
			expect(Object.keys(result.errors).sort()).toEqual(
				["destinations", "fee", "freeFrom", "days", "name"].sort(),
			);
		}
		const freeArea = checkArea({ ...valid, fee: 0 }, []);
		expect(!freeArea.ok && freeArea.errors.freeFrom).toMatch(/déjà gratuite/);
		const decimals = checkArea({ ...valid, fee: 1500.5 }, []);
		expect(decimals.ok).toBe(false);
	});

	it("refuses two areas with the same name", () => {
		const result = checkArea(valid, [{ name: "DAKAR CENTRE", destinations: ["Fann"] }]);
		expect(!result.ok && result.errors.name).toMatch(/Une autre zone/);
	});
});

describe("pickup validation", () => {
	const base = {
		enabled: true,
		name: "Atelier",
		hours: "10 h – 19 h",
		instructions: "",
		streetAddress1: "Rue 1",
		streetAddress2: "",
		city: "Dakar",
		phone: "",
	};

	it("requires name, address, city and hours only when pickup is offered", () => {
		expect(checkPickup(base).ok).toBe(true);
		const missing = checkPickup({ ...base, name: "", hours: "", streetAddress1: "", city: "" });
		expect(!missing.ok && Object.keys(missing.errors).sort()).toEqual([
			"city",
			"hours",
			"name",
			"streetAddress1",
		]);
		expect(
			checkPickup({ ...base, enabled: false, name: "", hours: "", streetAddress1: "", city: "" }).ok,
		).toBe(true);
	});
});

describe("delivery on request and international areas", () => {
	const QUOTE: DeliverySettings = {
		rev: "r2",
		home: "SN",
		areas: [
			{ id: "dk", methodId: gid("ShippingMethodType", 10), freeMethodId: null, destinations: ["Plateau"] },
			{
				id: "q",
				methodId: gid("ShippingMethodType", 40),
				freeMethodId: null,
				quoteMethodId: gid("ShippingMethodType", 41),
				pricing: "quote",
				destinations: ["Ngor"],
				acceptOthers: true,
			},
			{
				id: "int",
				methodId: gid("ShippingMethodType", 50),
				freeMethodId: null,
				quoteMethodId: gid("ShippingMethodType", 51),
				pricing: "quote",
				destinations: [],
				countries: ["FR", "CI"],
			},
		],
		pickup: { enabled: false, warehouseId: null, name: "", hours: "", instructions: "" },
	};
	const at = (city: string, country = "SN") => ({ city, country });

	it("round-trips the new fields and drops invalid ones", () => {
		const parsed = parseDeliverySettings(serializeDeliverySettings(QUOTE))!;
		expect(parsed.home).toBe("SN");
		expect(parsed.areas[1]).toMatchObject({
			pricing: "quote",
			acceptOthers: true,
			quoteMethodId: QUOTE.areas[1]!.quoteMethodId,
		});
		expect(parsed.areas[2]!.countries).toEqual(["FR", "CI"]);
		const odd = parseDeliverySettings(
			JSON.stringify({
				v: 1,
				areas: [
					{
						id: "x",
						methodId: "m",
						destinations: [],
						pricing: "fixed",
						acceptOthers: true,
						quoteMethodId: "q",
						countries: ["fr", "nope", 3],
					},
				],
			}),
		)!;
		expect(odd.areas[0]).toMatchObject({
			pricing: "fixed",
			acceptOthers: false,
			quoteMethodId: null,
			countries: ["FR"],
		});
	});

	it("never offers the hidden pricing twin at checkout", () => {
		expect(methodInfo(QUOTE, gid("ShippingMethod", 41))?.role).toBe("quote-price");
		expect(decideShippingMethod(QUOTE, gid("ShippingMethod", 41), at("Ngor"))).toEqual({
			allowed: false,
			reason: "unmanaged",
		});
		expect(decideShippingMethod(QUOTE, gid("ShippingMethod", 51), at("Paris", "FR")).allowed).toBe(false);
	});

	it("serves listed localities, and unlisted ones only through « autres destinations »", () => {
		expect(decideShippingMethod(QUOTE, gid("ShippingMethod", 40), at("NGOR")).allowed).toBe(true);
		expect(decideShippingMethod(QUOTE, gid("ShippingMethod", 40), at("Kédougou")).allowed).toBe(true);
		// Never overrides an eligible fixed-price area, nor serves an empty city or a foreign address.
		expect(decideShippingMethod(QUOTE, gid("ShippingMethod", 40), at("PLATEAU")).allowed).toBe(false);
		expect(decideShippingMethod(QUOTE, gid("ShippingMethod", 40), at("")).allowed).toBe(false);
		expect(decideShippingMethod(QUOTE, gid("ShippingMethod", 40), at("Paris", "FR")).allowed).toBe(false);
		// The fixed area keeps its own destinations only.
		expect(decideShippingMethod(QUOTE, gid("ShippingMethod", 10), at("Kédougou")).allowed).toBe(false);
		const off: DeliverySettings = {
			...QUOTE,
			areas: QUOTE.areas.map((a) => (a.id === "q" ? { ...a, acceptOthers: false } : a)),
		};
		expect(decideShippingMethod(off, gid("ShippingMethod", 40), at("Kédougou")).allowed).toBe(false);
	});

	it("matches international areas by country only", () => {
		expect(decideShippingMethod(QUOTE, gid("ShippingMethod", 50), at("Lyon", "FR")).allowed).toBe(true);
		expect(decideShippingMethod(QUOTE, gid("ShippingMethod", 50), at("Abidjan", "CI")).allowed).toBe(true);
		expect(decideShippingMethod(QUOTE, gid("ShippingMethod", 50), at("Madrid", "ES")).allowed).toBe(false);
		expect(decideShippingMethod(QUOTE, gid("ShippingMethod", 50), at("Plateau", "SN")).allowed).toBe(false);
		// A domestic area refuses a foreign address even for a listed city name.
		expect(decideShippingMethod(QUOTE, gid("ShippingMethod", 10), at("Plateau", "FR")).allowed).toBe(false);
		expect(allDestinations(QUOTE)).toEqual(["Plateau", "Ngor"]);
	});

	it("identifies request methods (fee to be confirmed)", () => {
		expect(quoteMethodKeys(QUOTE)).toEqual(["40", "50"]);
		expect(isQuoteMethod(QUOTE, gid("ShippingMethod", 40))).toBe(true);
		expect(isQuoteMethod(QUOTE, gid("ShippingMethod", 10))).toBe(false);
		expect(isQuoteMethod(QUOTE, gid("ShippingMethod", 41))).toBe(false);
		expect(isQuoteMethod(null, gid("ShippingMethod", 40))).toBe(false);
	});

	it("validates quote, international and « autres destinations » areas", () => {
		const base = {
			name: "Livraison internationale",
			destinations: ["ignored"],
			pricing: "quote" as const,
			countries: ["fr", "CI"],
			acceptOthers: false,
			fee: Number.NaN,
			freeFrom: 30000,
			minDays: null,
			maxDays: null,
		};
		const ok = checkArea(base, [], { home: "SN" });
		expect(ok.ok && ok.value).toMatchObject({
			fee: 0,
			freeFrom: null,
			destinations: [],
			countries: ["FR", "CI"],
		});
		const home = checkArea({ ...base, countries: ["SN"] }, [], { home: "SN" });
		expect(!home.ok && home.errors.countries).toMatch(/pays de la boutique/);
		const taken = checkArea(base, [{ name: "Europe", destinations: [], countries: ["FR"] }], { home: "SN" });
		expect(!taken.ok && taken.errors.countries).toMatch(/déjà desservi par la zone « Europe »/);
		const others = checkArea(
			{ ...base, name: "Autres", countries: [], destinations: [], acceptOthers: true },
			[],
			{ home: "SN" },
		);
		expect(others.ok && others.value.acceptOthers).toBe(true);
		const twice = checkArea(
			{ ...base, name: "Autres", countries: [], destinations: [], acceptOthers: true },
			[{ name: "Brousse", destinations: [], acceptOthers: true }],
			{ home: "SN" },
		);
		expect(!twice.ok && twice.errors.acceptOthers).toMatch(/déjà/);
		const fixedOthers = checkArea(
			{ ...base, pricing: "fixed", fee: 1000, countries: [], destinations: ["Ngor"], acceptOthers: true },
			[],
			{ home: "SN" },
		);
		expect(!fixedOthers.ok && fixedOthers.errors.acceptOthers).toBeTruthy();
		const halfDelay = checkArea({ ...base, minDays: 3, maxDays: null }, [], { home: "SN" });
		expect(!halfDelay.ok && halfDelay.errors.days).toBeTruthy();
	});
});

describe("national free delivery in the delivery rule", () => {
	const key = (n: number) => btoa(`ShippingMethodType:${n}`);
	const checkoutId = (n: number) => btoa(`ShippingMethod:${n}`);
	const settings = {
		rev: "r",
		home: "SN",
		pickup: { enabled: false, warehouseId: null, name: "", hours: "", instructions: "" },
		freeDelivery: { enabled: true, threshold: 25000, since: null },
		areas: [
			{
				id: "dakar",
				methodId: key(1),
				freeMethodId: key(2),
				destinations: ["Plateau"],
				pricing: "fixed" as const,
				countries: [],
			},
			{
				id: "regions",
				methodId: key(3),
				freeMethodId: key(4),
				quoteMethodId: key(5),
				destinations: ["Saint-Louis"],
				pricing: "quote" as const,
				acceptOthers: true,
				countries: [],
			},
			{
				id: "intl",
				methodId: key(6),
				freeMethodId: null,
				quoteMethodId: key(7),
				destinations: [],
				pricing: "quote" as const,
				countries: ["FR"],
			},
		],
	};
	const below = { lines: [{ requiresShipping: true, total: 24999 }] };
	const reached = { lines: [{ requiresShipping: true, total: 25000 }] };
	const plateau = { city: "PLATEAU", country: "SN" };
	const decide = (id: number, address: object, cart?: object, offered?: string[]) =>
		decideShippingMethod(settings, checkoutId(id), address, cart as never, offered);

	it("fixed area: the fee below the threshold, the free twin from it (never both)", () => {
		expect(decide(1, plateau, below).allowed).toBe(true);
		expect(decide(2, plateau, below)).toEqual({ allowed: false, reason: "not-eligible" });
		expect(decide(1, plateau, reached)).toEqual({ allowed: false, reason: "free-applies" });
		expect(decide(2, plateau, reached).allowed).toBe(true);
	});

	it("listed quote locality goes direct with free delivery; an unlisted one stays a request", () => {
		const listed = { city: "SAINT-LOUIS", country: "SN" };
		const unlisted = { city: "KEDOUGOU", country: "SN" };
		expect(decide(4, listed, reached).allowed).toBe(true);
		expect(decide(3, listed, reached)).toEqual({ allowed: false, reason: "free-applies" });
		expect(decide(3, listed, below).allowed).toBe(true);
		expect(decide(4, unlisted, reached)).toEqual({ allowed: false, reason: "not-eligible" });
		expect(decide(3, unlisted, reached).allowed).toBe(true);
	});

	it("international delivery is independent", () => {
		expect(decide(6, { city: "PARIS", country: "FR" }, reached).allowed).toBe(true);
		expect(decide(2, { city: "PLATEAU", country: "FR" }, reached).allowed).toBe(false);
	});

	it("unknown lines are never free; policy off: fees only", () => {
		expect(decide(2, plateau, { lines: null }).allowed).toBe(false);
		expect(decide(1, plateau, { lines: null }).allowed).toBe(true);
		const off = { ...settings, freeDelivery: { enabled: false, threshold: 25000, since: null } };
		expect(decideShippingMethod(off, checkoutId(2), plateau, reached).allowed).toBe(false);
		expect(decideShippingMethod(off, checkoutId(1), plateau, reached).allowed).toBe(true);
	});

	it("a free twin missing from Saleor's offer never leaves the customer without delivery", () => {
		expect(decide(1, plateau, reached, [checkoutId(1)]).allowed).toBe(true);
		expect(decide(1, plateau, reached, [checkoutId(1), checkoutId(2)]).allowed).toBe(false);
	});

	it("without a cart (Studio coverage check) only the area coverage is decided", () => {
		expect(decide(2, plateau).allowed).toBe(true);
		expect(decide(1, plateau).allowed).toBe(true);
	});

	it("never configured: the Phase 7B per-area rules are unchanged", () => {
		const legacy = { ...settings, freeDelivery: undefined };
		expect(decideShippingMethod(legacy, checkoutId(2), plateau, below).allowed).toBe(true);
	});

	it("the shipping filter answer follows the same rule", () => {
		const ids = [checkoutId(1), checkoutId(2), checkoutId(3), checkoutId(4)];
		expect(
			excludedShippingMethods(settings, ids, plateau, reached).excluded_methods.map((m) => m.id),
		).toEqual([checkoutId(1), checkoutId(3), checkoutId(4)]);
	});
});

describe("national offer consistency (never advertise an inconsistent policy)", () => {
	const key = (n: number) => btoa(`ShippingMethodType:${n}`);
	const listed = (n: number, price: number, minimum: number | null = 0, maximum: number | null = null) => ({
		id: btoa(`ShippingMethod:${n}`),
		price,
		minimum,
		maximum,
	});
	const settings = {
		rev: "r",
		home: "SN",
		pickup: { enabled: false, warehouseId: null, name: "", hours: "", instructions: "" },
		freeDelivery: { enabled: true, threshold: 25000, since: null },
		areas: [
			{
				id: "a",
				methodId: key(1),
				freeMethodId: key(2),
				destinations: ["Plateau"],
				pricing: "fixed" as const,
				countries: [],
			},
			{
				id: "b",
				methodId: key(3),
				freeMethodId: key(4),
				destinations: ["Thiès"],
				pricing: "fixed" as const,
				countries: [],
			},
			{
				id: "i",
				methodId: key(5),
				freeMethodId: null,
				destinations: [],
				pricing: "quote" as const,
				countries: ["FR"],
			},
		],
	};
	it("consistent when every listed domestic fee has its unbounded free twin at 0", () => {
		expect(
			nationalOfferConsistent(settings, [listed(1, 1500), listed(2, 0), listed(3, 3500), listed(4, 0)]),
		).toBe(true);
	});
	it("inconsistent when a twin is missing, priced or bounded, or a fee keeps a bound", () => {
		expect(nationalOfferConsistent(settings, [listed(1, 1500), listed(2, 0), listed(3, 3500)])).toBe(false);
		expect(
			nationalOfferConsistent(settings, [listed(1, 1500), listed(2, 500), listed(3, 3500), listed(4, 0)]),
		).toBe(false);
		expect(
			nationalOfferConsistent(settings, [
				listed(1, 1500),
				listed(2, 0, 25000),
				listed(3, 3500),
				listed(4, 0),
			]),
		).toBe(false);
		expect(
			nationalOfferConsistent(settings, [
				listed(1, 1500, 0, 24999),
				listed(2, 0),
				listed(3, 3500),
				listed(4, 0),
			]),
		).toBe(false);
	});
	it("an inactive (unlisted) area does not count", () => {
		expect(nationalOfferConsistent(settings, [listed(1, 1500), listed(2, 0)])).toBe(true);
	});
});
