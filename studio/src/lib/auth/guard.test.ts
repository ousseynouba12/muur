import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CapabilityDecision } from "./permissions";

const session = vi.fn();
vi.mock("./session", () => ({ requireStaffSession: () => session() }));

const { guardPage } = await import("./guard");

function fakeSession(decisions: Record<string, CapabilityDecision>) {
	return {
		identity: { id: "VXNlcjoy" },
		can: (capability: string) => decisions[capability] ?? { allowed: false, reason: "missing_permission" },
	};
}

describe("guardPage", () => {
	beforeEach(() => {
		session.mockReset();
		vi.spyOn(console, "info").mockImplementation(() => undefined);
	});

	it("allows when any listed capability is granted", async () => {
		session.mockResolvedValue(fakeSession({ "inventory.manage": { allowed: true } }));
		expect((await guardPage(["catalogue.manage", "inventory.manage"])).allowed).toBe(true);
	});

	it("denies (and audits) otherwise — hidden navigation is not the protection", async () => {
		const info = vi.spyOn(console, "info").mockImplementation(() => undefined);
		session.mockResolvedValue(fakeSession({}));
		expect((await guardPage(["orders.view"])).allowed).toBe(false);
		expect(info.mock.calls.flat().join(" ")).toContain("authz.denied");
	});

	it("does not require a recent sign-in to view a page", async () => {
		session.mockResolvedValue(
			fakeSession({ "settlement.view": { allowed: false, reason: "reauthentication_required" } }),
		);
		expect((await guardPage(["settlement.view"])).allowed).toBe(true);
	});

	it("propagates the sign-in redirect for visitors without a session", async () => {
		session.mockRejectedValue(new Error("REDIRECT:/connexion"));
		await expect(guardPage(["overview.view"])).rejects.toThrow("REDIRECT:/connexion");
	});
});
