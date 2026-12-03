import { describe, expect, it } from "vitest";
import { FAVORITES_MAX, parseFavorites, toggleEntry } from "./store";

describe("favourites store", () => {
	it("adds newest first and removes on second toggle", () => {
		const once = toggleEntry([], "robe-a", 1);
		const twice = toggleEntry(once, "robe-b", 2);
		expect(twice.map((e) => e.slug)).toEqual(["robe-b", "robe-a"]);
		expect(toggleEntry(twice, "robe-a", 3).map((e) => e.slug)).toEqual(["robe-b"]);
	});

	it("caps the list", () => {
		let entries = toggleEntry([], "p-0", 0);
		for (let i = 1; i <= FAVORITES_MAX + 5; i++) entries = toggleEntry(entries, `p-${i}`, i);
		expect(entries).toHaveLength(FAVORITES_MAX);
	});

	it("ignores corrupted storage", () => {
		expect(parseFavorites("not json")).toEqual([]);
		expect(parseFavorites(JSON.stringify([{ slug: 1 }, { slug: "ok", addedAt: 1 }]))).toEqual([
			{ slug: "ok", addedAt: 1 },
		]);
	});
});
