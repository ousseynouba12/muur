import { beforeEach, describe, expect, it, vi } from "vitest";

// One queue for both calls (read then write), in call order.
const rawMutation = vi.fn();
vi.mock("server-only", () => ({}));
vi.mock("@/lib/saleor", () => ({
	CACHE_PROFILES: { channels: { id: "channels", tagPattern: "channels", cacheProfile: "channels" } },
	buildTag: () => "channels",
	liveQuery: (_doc: unknown, options: unknown) => rawMutation(options),
	mutate: (_doc: unknown, options: unknown) => rawMutation(options),
	revalidateTags: vi.fn(async () => []),
}));

const { updateMerchantSettlementSettings } = await import("./merchant-settlement-admin");
const { SETTLEMENT_AUDIT_METADATA_KEY, SETTLEMENT_METADATA_KEYS: K } =
	await import("@/lib/merchant-settings/settlement");

const validInput = {
	whatsapp: "77 000 11 22",
	wave: { enabled: true, phone: "77 123 45 67", holderName: "MURIDEEN" },
	orangeMoney: { enabled: false },
};

describe("updateMerchantSettlementSettings", () => {
	beforeEach(() => {
		rawMutation.mockReset();
		process.env.SALEOR_SETTINGS_APP_TOKEN = "test-token";
	});

	it("refuses without a server token", async () => {
		delete process.env.SALEOR_SETTINGS_APP_TOKEN;
		const result = await updateMerchantSettlementSettings({ channel: "c", input: validInput, actor: "a" });
		expect(result).toMatchObject({ ok: false, reason: "not_configured" });
		expect(rawMutation).not.toHaveBeenCalled();
	});

	it("rejects invalid input before touching Saleor", async () => {
		const result = await updateMerchantSettlementSettings({
			channel: "c",
			input: { wave: { enabled: true, phone: "12" }, orangeMoney: { enabled: false } },
			actor: "merchant@example.com",
		});
		expect(result).toMatchObject({ ok: false, reason: "invalid" });
		expect(rawMutation).not.toHaveBeenCalled();
	});

	it("writes normalized values + an audit entry with the app token", async () => {
		rawMutation
			.mockResolvedValueOnce({
				ok: true,
				data: {
					channel: {
						id: "Q2hhbm5lbDox",
						metafields: {},
						privateMetafields: {
							[SETTLEMENT_AUDIT_METADATA_KEY]: JSON.stringify(
								Array.from({ length: 50 }, (_, i) => ({ at: `t${i}`, actor: "old", changed: ["x"] })),
							),
						},
					},
				},
			})
			.mockResolvedValueOnce({
				ok: true,
				data: { updateMetadata: { errors: [] }, updatePrivateMetadata: { errors: [] } },
			});

		const result = await updateMerchantSettlementSettings({
			channel: "c",
			input: validInput,
			actor: "merchant@example.com",
		});

		expect(result).toMatchObject({
			ok: true,
			changed: ["whatsapp", "wave.enabled", "wave.phone", "wave.holderName"],
		});
		const write = rawMutation.mock.calls[1][0];
		expect(write.headers).toEqual({ Authorization: "Bearer test-token" });
		const metadata = Object.fromEntries(
			write.variables.input.map((e: { key: string; value: string }) => [e.key, e.value]),
		);
		expect(metadata[K.wavePhone]).toBe("221771234567");
		expect(metadata[K.whatsapp]).toBe("221770001122");
		const audit = JSON.parse(write.variables.audit[0].value) as { actor: string; changed: string[] }[];
		expect(audit).toHaveLength(50); // capped
		expect(audit.at(-1)).toMatchObject({
			actor: "merchant@example.com",
			changed: expect.arrayContaining(["wave.phone"]),
		});
		// The change log never goes into public metadata.
		expect(write.variables.input.some((e: { key: string }) => e.key === SETTLEMENT_AUDIT_METADATA_KEY)).toBe(
			false,
		);
	});

	it("is a no-op when nothing changed", async () => {
		rawMutation.mockResolvedValueOnce({
			ok: true,
			data: {
				channel: {
					id: "id",
					metafields: {
						[K.whatsapp]: "221770001122",
						[K.waveEnabled]: "true",
						[K.wavePhone]: "221771234567",
						[K.waveHolder]: "MURIDEEN",
						[K.orangeMoneyEnabled]: "false",
					},
					privateMetafields: {},
				},
			},
		});
		const result = await updateMerchantSettlementSettings({ channel: "c", input: validInput, actor: "a" });
		expect(result).toMatchObject({ ok: true, changed: [] });
		expect(rawMutation).toHaveBeenCalledTimes(1);
	});

	it("surfaces Saleor permission errors", async () => {
		rawMutation
			.mockResolvedValueOnce({
				ok: true,
				data: { channel: { id: "id", metafields: {}, privateMetafields: {} } },
			})
			.mockResolvedValueOnce({
				ok: true,
				data: {
					updateMetadata: { errors: [{ message: "MANAGE_CHANNELS required" }] },
					updatePrivateMetadata: null,
				},
			});
		const result = await updateMerchantSettlementSettings({ channel: "c", input: validInput, actor: "a" });
		expect(result).toEqual({ ok: false, reason: "saleor_error", message: "MANAGE_CHANNELS required" });
	});
});
