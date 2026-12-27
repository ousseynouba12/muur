import { describe, expect, it } from "vitest";
import type { Capability } from "@studio/lib/auth/permissions";
import {
	breadcrumbsFor,
	filterNavigation,
	isActivePath,
	NAVIGATION,
	splitMobileNavigation,
} from "./navigation";
import { visibleVitrineSections } from "./vitrine/sections";

const keys = (caps: Capability[]) =>
	filterNavigation(NAVIGATION, caps).map((item) =>
		item.children ? `${item.key}[${item.children.map((c) => c.key).join(",")}]` : item.key,
	);

describe("filterNavigation", () => {
	it("shows only what the staff member can access", () => {
		expect(keys(["studio.access", "overview.view"])).toEqual(["overview"]);
		expect(keys(["overview.view", "orders.view", "orders.fulfill"])).toEqual(["overview", "orders"]);
		expect(keys(["overview.view", "inventory.manage"])).toEqual(["overview", "catalogue[stocks]"]);
		expect(keys(["overview.view", "catalogue.manage", "inventory.manage"])).toEqual([
			"overview",
			"catalogue[products,categories,collections,stocks]",
		]);
	});

	it("shows Statistiques only with the statistics capability (owner and payments staff)", () => {
		expect(keys(["overview.view", "orders.view", "stats.view"])).toEqual([
			"overview",
			"orders",
			"statistics",
		]);
	});

	it("shows Ma vitrine to content managers and to owners", () => {
		expect(keys(["overview.view", "vitrine.view"])).toContain("vitrine");
		expect(keys(["overview.view", "settlement.view"])).toContain("vitrine");
		expect(keys(["overview.view", "orders.view"])).not.toContain("vitrine");
	});
});

describe("isActivePath", () => {
	it("matches on segment boundaries only", () => {
		expect(isActivePath("/", "/")).toBe(true);
		expect(isActivePath("/", "/commandes")).toBe(false);
		expect(isActivePath("/catalogue", "/catalogue/stocks")).toBe(true);
		expect(isActivePath("/catalogue/produits", "/catalogue/produits-archives")).toBe(false);
	});
});

describe("mobile navigation", () => {
	it("keeps Accueil, Commandes, Catalogue in the bar and the rest under Plus", () => {
		const { primary, more } = splitMobileNavigation(NAVIGATION);
		expect(primary.map((item) => item.shortLabel ?? item.label)).toEqual([
			"Accueil",
			"Commandes",
			"Catalogue",
		]);
		expect(more.map((item) => item.key)).toEqual([
			"customers",
			"vitrine",
			"giftcards",
			"promotions",
			"statistics",
		]);
	});
});

describe("breadcrumbsFor", () => {
	it("builds the trail from the navigation tree", () => {
		expect(breadcrumbsFor("/catalogue/stocks")).toEqual([
			{ label: "Catalogue", href: "/catalogue" },
			{ label: "Stocks", href: "/catalogue/stocks" },
		]);
		expect(breadcrumbsFor("/")).toEqual([]);
	});
});

describe("visibleVitrineSections", () => {
	it("keeps the approved order and reserves settlement for owners", () => {
		expect(visibleVitrineSections(["vitrine.view"]).map((section) => section.title)).toEqual([
			"Bannière principale",
			"Bandeau d'annonce",
			"Collections à la une",
			"À découvrir",
			"À propos de la marque",
			"Contact et réseaux",
		]);
		expect(visibleVitrineSections(["vitrine.view", "settlement.view"]).at(-1)?.title).toBe(
			"Moyens de règlement",
		);
		expect(visibleVitrineSections(["settlement.view"]).map((section) => section.slug)).toEqual(["reglement"]);
	});
});
