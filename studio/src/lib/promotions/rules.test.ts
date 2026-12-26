import { describe, expect, it } from "vitest";
import {
	cataloguePredicate,
	excludesGiftCards,
	formatDiscount,
	overlapsWith,
	statusOf,
	parseTarget,
	uncoveredCategories,
	validateArticles,
	validateCode,
	validateOffer,
	type OverlapCandidate,
} from "./rules";

const now = new Date("2026-12-26T12:00:00Z");
const money = (amount: number) => `${amount} F CFA`;

describe("status", () => {
	it("draft until attached to the channel, then by its dates", () => {
		expect(statusOf({ live: false, startDate: "2026-01-01T00:00:00Z" }, now)).toBe("brouillon");
		expect(statusOf({ live: true, startDate: "2027-01-01T00:00:00Z" }, now)).toBe("programmee");
		expect(statusOf({ live: true, startDate: "2026-12-01T00:00:00Z", endDate: null }, now)).toBe("en-cours");
		expect(
			statusOf({ live: true, startDate: "2026-12-01T00:00:00Z", endDate: "2026-12-20T00:00:00Z" }, now),
		).toBe("terminee");
	});
});

describe("catalogue predicate (gift card guard)", () => {
	const safe = ["Q2F0OjE=", "Q2F0OjI="];
	const giftCategories = ["Q2F0OjEwMg=="];
	it("limits every target to categories without gift cards (Saleor honours category ids only)", () => {
		expect(cataloguePredicate({ kind: "tout", ids: [] }, safe)).toEqual({ categoryPredicate: { ids: safe } });
		expect(cataloguePredicate({ kind: "categories", ids: ["Q2F0OjE=", giftCategories[0]!] }, safe)).toEqual({
			categoryPredicate: { ids: ["Q2F0OjE="] },
		});
		expect(cataloguePredicate({ kind: "collections", ids: ["Q29sOjE="] }, safe)).toEqual({
			AND: [{ collectionPredicate: { ids: ["Q29sOjE="] } }, { categoryPredicate: { ids: safe } }],
		});
		for (const kind of ["tout", "categories", "collections", "produits"] as const)
			expect(excludesGiftCards(cataloguePredicate({ kind, ids: ["Q2F0OjE="] }, safe), giftCategories)).toBe(
				true,
			);
	});
	it("flags a rule that is not limited to safe categories", () => {
		expect(excludesGiftCards({ productPredicate: { giftCard: false } }, giftCategories)).toBe(false);
		expect(excludesGiftCards({ categoryPredicate: { ids: giftCategories } }, giftCategories)).toBe(false);
	});
	it("reads the target back from the metadata", () => {
		expect(parseTarget(JSON.stringify({ kind: "produits", ids: ["UHJvZHVjdDox"] }))).toEqual({
			kind: "produits",
			ids: ["UHJvZHVjdDox"],
		});
		expect(parseTarget("{")).toBeNull();
	});
	it("names categories created after the rule was saved", () => {
		const predicate = cataloguePredicate({ kind: "tout", ids: [] }, ["Q2F0OjE="]);
		expect(uncoveredCategories(predicate, { kind: "tout", ids: [] }, safe)).toEqual(["Q2F0OjI="]);
		expect(uncoveredCategories(predicate, { kind: "categories", ids: ["Q2F0OjE="] }, safe)).toEqual([]);
	});
});

describe("validation", () => {
	const dates = { startsAt: "", endsAt: "" };
	it("articles: positive value, at most 100 %, whole F CFA amounts, a target", () => {
		expect(
			validateArticles(
				{ ...dates, name: "Soldes", valueType: "PERCENTAGE", value: "20", targetKind: "tout", targetIds: [] },
				0,
				now,
			).ok,
		).toBe(true);
		const bad = validateArticles(
			{ ...dates, name: "S", valueType: "PERCENTAGE", value: "120", targetKind: "categories", targetIds: [] },
			0,
			now,
		);
		expect(bad.ok ? null : Object.keys(bad.errors).sort()).toEqual(["name", "target", "value"]);
		const fraction = validateArticles(
			{ ...dates, name: "Soldes", valueType: "FIXED", value: "500.5", targetKind: "tout", targetIds: [] },
			0,
			now,
		);
		expect(fraction.ok ? null : fraction.errors.value).toMatch(/entier/);
	});
	it("end after start", () => {
		const result = validateArticles(
			{
				name: "Soldes",
				valueType: "PERCENTAGE",
				value: "10",
				targetKind: "tout",
				targetIds: [],
				startsAt: "2027-01-02T00:00:00Z",
				endsAt: "2027-01-01T00:00:00Z",
			},
			0,
			now,
		);
		expect(result.ok ? null : result.errors.endsAt).toMatch(/après/);
	});
	const code = {
		...dates,
		name: "Bienvenue",
		scope: "commande",
		valueType: "PERCENTAGE",
		value: "10",
		codes: "bienvenue10\nBIENVENUE10, autre-code",
		minSpent: "",
		minItems: "",
		usageLimit: "",
		oncePerCustomer: true,
		singleUse: false,
		targetKind: "categories",
		targetIds: [],
	};
	it("codes: normalised, unique, never with the automatic-offer prefix", () => {
		const ok = validateCode(code, 0, now);
		expect(ok.ok && ok.value.codes).toEqual(["BIENVENUE10", "AUTRE-CODE"]);
		const reserved = validateCode({ ...code, codes: "OFFRE-1234" }, 0, now);
		expect(reserved.ok ? null : reserved.errors.codes).toMatch(/OFFRE-/);
	});
	it("free delivery needs no value", () => {
		const result = validateCode({ ...code, scope: "livraison", value: "" }, 0, now);
		expect(result.ok && result.value).toMatchObject({
			scope: "livraison",
			valueType: "PERCENTAGE",
			value: 100,
		});
	});
	it("cart offer: a minimum is required; a fixed discount stays below it", () => {
		const base = {
			...dates,
			name: "Offre",
			valueType: "PERCENTAGE",
			value: "10",
			minSpent: "20000",
			usageLimit: "",
		};
		expect(validateOffer(base, 0, now).ok).toBe(true);
		const noMin = validateOffer({ ...base, minSpent: "" }, 0, now);
		expect(noMin.ok ? null : noMin.errors.minSpent).toBeTruthy();
		const tooBig = validateOffer({ ...base, valueType: "FIXED", value: "20000" }, 0, now);
		expect(tooBig.ok ? null : tooBig.errors.value).toMatch(/inférieure/);
	});
});

describe("overlaps and wording", () => {
	const p = (
		id: string,
		kind: OverlapCandidate["kind"],
		extra: Partial<OverlapCandidate> = {},
	): OverlapCandidate => ({
		id,
		kind,
		name: id,
		status: "en-cours",
		startDate: "2026-12-01T00:00:00Z",
		endDate: null,
		...extra,
	});
	it("catalogue promotions sharing articles at the same time; two cart offers", () => {
		const all = [
			p("A", "articles", { target: { kind: "tout", ids: [] } }),
			p("B", "articles", { target: { kind: "categories", ids: ["c1"] } }),
			p("C", "articles", { target: { kind: "categories", ids: ["c2"] }, startDate: "2027-02-01T00:00:00Z" }),
			p("D", "panier"),
			p("E", "panier", { status: "terminee" }),
			p("F", "code"),
		];
		expect(overlapsWith(all[1]!, all).map((x) => x.id)).toEqual(["A"]);
		expect(overlapsWith(all[3]!, all)).toEqual([]);
		expect(overlapsWith(p("G", "panier"), all).map((x) => x.id)).toEqual(["D"]);
		expect(overlapsWith(all[5]!, all)).toEqual([]);
	});
	it("formats discounts in French", () => {
		expect(formatDiscount("PERCENTAGE", 20, money)).toBe("−20 %");
		expect(formatDiscount("FIXED", 2000, money)).toBe("−2000 F CFA");
		expect(formatDiscount("PERCENTAGE", 100, money, "livraison")).toBe("Livraison offerte");
	});
});
