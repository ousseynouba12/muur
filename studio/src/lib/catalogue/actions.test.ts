import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Forged and unauthorized server-action calls (what a hand-written POST to the action
 * endpoint can send): nothing reaches a Saleor operation without the server-side check.
 */
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
const authorize = vi.fn();
vi.mock("@studio/lib/auth/session", () => ({ authorize: (...args: unknown[]) => authorize(...args) }));
const categoryOps = {
	createCategory: vi.fn(),
	updateCategory: vi.fn(),
	setCategoryImage: vi.fn(),
	removeCategoryImage: vi.fn(),
	deleteCategory: vi.fn(),
	moveCategoryProducts: vi.fn(),
};
vi.mock("@studio/lib/categories/operations", () => categoryOps);
const collectionOps = {
	createCollection: vi.fn(),
	updateCollection: vi.fn(),
	setCollectionImage: vi.fn(),
	removeCollectionImage: vi.fn(),
	setCollectionPublication: vi.fn(),
	resyncCollection: vi.fn(),
	deleteCollection: vi.fn(),
	addCollectionProducts: vi.fn(),
	removeCollectionProducts: vi.fn(),
	moveCollectionProduct: vi.fn(),
};
vi.mock("@studio/lib/collections/operations", () => collectionOps);
const searchProductsToAdd = vi.fn();
vi.mock("@studio/lib/services/collections", () => ({ searchProductsToAdd }));

const categoryActions = await import("@studio/app/(studio)/catalogue/categories/actions");
const collectionActions = await import("@studio/app/(studio)/catalogue/collections/actions");
const everyOperation = () => [
	...Object.values(categoryOps),
	...Object.values(collectionOps),
	searchProductsToAdd,
];

beforeEach(() => {
	vi.clearAllMocks();
	for (const op of everyOperation()) op.mockResolvedValue({ ok: true, message: "fait" });
});

describe("catalogue server actions", () => {
	it("refuse every call without a session or without MANAGE_PRODUCTS, before any operation", async () => {
		for (const reason of ["unauthenticated", "missing_permission"]) {
			authorize.mockResolvedValue({ ok: false, reason });
			const results = await Promise.all([
				categoryActions.createCategoryAction({ name: "X" }, null),
				categoryActions.updateCategoryAction("2", { name: "X" }),
				categoryActions.deleteCategoryAction("2"),
				categoryActions.moveCategoryProductsAction("2", "Q2F0ZWdvcnk6NA==", ["UHJvZHVjdDox"]),
				categoryActions.setCategoryImageAction("2", new FormData()),
				categoryActions.removeCategoryImageAction("2"),
				collectionActions.createCollectionAction({ name: "X" }, null),
				collectionActions.publishCollectionAction("1", true),
				collectionActions.deleteCollectionAction("1"),
				collectionActions.addCollectionProductsAction("1", ["UHJvZHVjdDox"]),
				collectionActions.removeCollectionProductsAction("1", ["UHJvZHVjdDox"]),
				collectionActions.moveCollectionProductAction("1", "UHJvZHVjdDox", "up", []),
				collectionActions.resyncCollectionAction("1"),
				collectionActions.searchProductsAction("abaya"),
			]);
			for (const result of results) expect(result.ok).toBe(false);
		}
		expect(authorize).toHaveBeenCalledWith("catalogue.manage");
		for (const op of everyOperation()) expect(op).not.toHaveBeenCalled();
	});

	it("refuse forged numbers instead of passing them on", async () => {
		authorize.mockResolvedValue({ ok: true, session: {} });
		for (const forged of ["0", "-1", "1e3", "2; DROP", "../../1", "", "Q2F0ZWdvcnk6Mg=="]) {
			expect(await categoryActions.deleteCategoryAction(forged)).toMatchObject({ ok: false });
			expect(await collectionActions.deleteCollectionAction(forged)).toMatchObject({ ok: false });
		}
		expect(categoryOps.deleteCategory).not.toHaveBeenCalled();
		expect(collectionOps.deleteCollection).not.toHaveBeenCalled();
	});

	it("only a strict `true` publishes", async () => {
		authorize.mockResolvedValue({ ok: true, session: {} });
		await collectionActions.publishCollectionAction("1", "true");
		expect(collectionOps.setCollectionPublication).toHaveBeenCalledWith({}, 1, false);
	});

	it("never leaks an internal error", async () => {
		authorize.mockResolvedValue({ ok: true, session: {} });
		categoryOps.deleteCategory.mockRejectedValue(new Error("GraphQL: secret token abc at saleor.internal"));
		const result = await categoryActions.deleteCategoryAction("2");
		expect(result).toMatchObject({ ok: false });
		expect(result.message).not.toMatch(/GraphQL|token|saleor\.internal/);
	});
});
