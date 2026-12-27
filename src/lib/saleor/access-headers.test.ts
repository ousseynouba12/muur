import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const executeGraphQL = vi.fn(async (..._args: unknown[]) => ({ ok: true, data: { order: null } }));
vi.mock("./client", () => ({
	executeGraphQL: (...args: unknown[]) => executeGraphQL(...args),
	getUserMessage: () => "",
}));
vi.mock("./cache/manifest", () => ({ applyCacheProfile: () => undefined }));
vi.mock("./operations", () => ({
	operationNameFromDocument: () => "MerchantSettlementSettingsAdmin",
	resolveOperationCall: () => ({ access: "live", auth: "none" }),
}));

const { liveQuery } = await import("./access");

const doc = { toString: () => 'query MerchantSettlementSettingsAdmin { order(id: "x") { id } }' } as never;

describe("liveQuery per-call headers (core override, see paper-version.json)", () => {
	beforeEach(() => executeGraphQL.mockClear());

	it("forwards per-call headers to Saleor instead of dropping them", async () => {
		await liveQuery(doc, { variables: { id: "x" }, headers: { Authorization: "Bearer test-token" } });
		expect(executeGraphQL).toHaveBeenCalledTimes(1);
		expect(executeGraphQL.mock.calls[0]).toEqual([
			doc,
			expect.objectContaining({
				headers: { Authorization: "Bearer test-token" },
				variables: { id: "x" },
				cache: "no-cache",
			}),
		]);
	});

	it("keeps the memoized path (no headers) unchanged", async () => {
		await liveQuery(doc, { variables: { id: "y" } });
		expect(executeGraphQL).toHaveBeenCalledTimes(1);
		expect(executeGraphQL.mock.calls[0]?.[1]).not.toHaveProperty("headers");
	});
});
