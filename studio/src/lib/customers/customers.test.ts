import { beforeEach, describe, expect, it, vi } from "vitest";
import { testEnv } from "@studio/test/fixtures";

vi.mock("server-only", () => ({}));
vi.mock("@studio/lib/env", () => ({
	getStudioEnv: () => ({ ...testEnv, channel: "boutique", timeZone: "Africa/Dakar" }),
}));
vi.mock("react", async (original) => ({
	...(await original<typeof import("react")>()),
	cache: <T>(fn: T) => fn,
}));

const rules = await import("./rules");
const ops = await import("./operations");
const { readCustomerDirectory, readCustomerProfile } = await import("@studio/lib/services/customers");

const CH = "Q2hhbm5lbDox";
const OTHER = "Q2hhbm5lbDoy";
const user = (n: number) => btoa(`User:${n}`);

/* ============================================================== fake Saleor */

type Order = {
	id: string;
	number: string;
	created: string;
	status: string;
	chargeStatus: string;
	channel: string;
	userId: string | null;
	total: number;
	charged: number;
	refunded: number;
};

function fake() {
	const state = {
		users: new Map<string, Record<string, unknown>>(),
		orders: [] as Order[],
		calls: [] as { name: string; variables: Record<string, unknown> }[],
		next: 100,
	};
	const addUser = (n: number, extra: Record<string, unknown> = {}) =>
		state.users.set(user(n), {
			id: user(n),
			email: `client${n}@example.com`,
			firstName: `Prénom${n}`,
			lastName: `Nom${n}`,
			isActive: true,
			isConfirmed: false,
			isStaff: false,
			dateJoined: "2026-11-02T10:00:00Z",
			defaultShippingAddress: null,
			defaultBillingAddress: null,
			addresses: [],
			contactPhone: null,
			notes: null,
			...extra,
		});
	let orderNo = 1;
	const addOrder = (userN: number | null, extra: Partial<Order> = {}) =>
		state.orders.push({
			id: `o${orderNo}`,
			number: String(orderNo++),
			created: `2026-12-${String(orderNo).padStart(2, "0")}T10:00:00Z`,
			status: "UNFULFILLED",
			chargeStatus: "NONE",
			channel: CH,
			userId: userN === null ? null : user(userN),
			total: 10_000,
			charged: 0,
			refunded: 0,
			...extra,
		});
	const money = (o: Order, withMoney: boolean) =>
		withMoney
			? {
					total: { gross: { amount: o.total, currency: "XOF" } },
					totalCharged: { amount: o.charged - o.refunded, currency: "XOF" },
					totalRefunded: { amount: o.refunded },
					totalBalance: { amount: o.charged - o.refunded - o.total },
				}
			: {};
	const handlers: Record<string, (v: Record<string, unknown>) => unknown> = {
		DashboardChannel: () => ({
			channel: {
				id: CH,
				slug: "boutique",
				currencyCode: "XOF",
				warehouses: [],
				settlement: [],
				lowStock: null,
			},
		}),
		CustomersList: () => ({
			customers: {
				pageInfo: { hasNextPage: false, endCursor: null },
				edges: [...state.users.values()].map((node) => ({ node })),
			},
		}),
		CustomerChannelOrders: (v) => ({
			orders: {
				pageInfo: { hasNextPage: false, endCursor: null },
				edges: state.orders
					.filter((o) => o.channel === v.channel)
					.map((o) => ({
						node: {
							id: o.id,
							created: o.created,
							status: o.status,
							user: o.userId ? { id: o.userId } : null,
							...money(o, v.withMoney as boolean),
						},
					})),
			},
		}),
		CustomerDetail: (v) => ({ user: state.users.get(v.id as string) ?? null }),
		CustomerOrderHistory: (v) => ({
			user: {
				orders: {
					pageInfo: { hasNextPage: false, endCursor: null },
					edges: state.orders
						.filter((o) => o.userId === v.id)
						.map((o) => ({
							node: {
								id: o.id,
								number: o.number,
								created: o.created,
								status: o.status,
								chargeStatus: o.chargeStatus,
								channel: { id: o.channel },
								preparationCharged: { amount: o.charged - o.refunded },
								preparationRefunded: { amount: o.refunded },
								...money(o, v.withMoney as boolean),
							},
						})),
				},
			},
		}),
		StudioCustomerCreate: (v) => {
			const input = v.input as Record<string, unknown>;
			if ([...state.users.values()].some((u) => u.email === input.email))
				return {
					customerCreate: {
						user: null,
						errors: [{ field: "email", code: "UNIQUE", message: "User with this Email already exists." }],
					},
				};
			const n = state.next++;
			addUser(n, { email: input.email, firstName: input.firstName, lastName: input.lastName });
			return { customerCreate: { user: { id: user(n) }, errors: [] } };
		},
		StudioCustomerUpdate: (v) => {
			const u = state.users.get(v.id as string)!;
			const input = v.input as Record<string, unknown>;
			for (const key of ["firstName", "lastName", "isActive", "email"]) if (key in input) u[key] = input[key];
			for (const meta of (input.privateMetadata as { key: string; value: string }[] | undefined) ?? [])
				if (meta.key === rules.CONTACT_PHONE_KEY) u.contactPhone = meta.value;
			return { customerUpdate: { user: { id: u.id }, errors: [] } };
		},
		StudioCustomerPrivateMetadata: (v) => {
			const u = state.users.get(v.id as string)!;
			for (const meta of v.input as { key: string; value: string }[])
				if (meta.key === rules.NOTES_KEY) u.notes = meta.value;
			return { updatePrivateMetadata: { errors: [] } };
		},
		StudioAddressDelete: () => ({ addressDelete: { errors: [] } }),
		StudioAddressUpdate: (v) => ({ addressUpdate: { address: { id: v.id }, errors: [] } }),
	};
	const saleor = vi.fn(
		async (document: { toString(): string }, options?: { variables?: Record<string, unknown> }) => {
			const name = /(?:query|mutation) (\w+)/.exec(document.toString())?.[1] ?? "?";
			const variables = options?.variables ?? {};
			state.calls.push({ name, variables });
			const handler = handlers[name];
			if (!handler) throw new Error(`unexpected ${name}`);
			return { ok: true, data: handler(variables) };
		},
	);
	return { state, saleor, addUser, addOrder };
}

const ALL = [
	"customers.view",
	"customers.edit",
	"customers.notes",
	"customers.deactivate",
	"orders.view",
	"finance.view",
];
const session = (saleor: unknown, capabilities = ALL, { id = "VXNlcjo5OTk=", owner = true } = {}) =>
	({
		identity: {
			id,
			firstName: "Awa",
			lastName: "Diop",
			email: "awa@example.com",
			permissions: new Set(["MANAGE_USERS"]),
		},
		roles: new Set(owner ? ["owner", "payments"] : []),
		can: (capability: string) =>
			capabilities.includes(capability)
				? { allowed: true }
				: { allowed: false, reason: "missing_permission" },
		saleor,
	}) as never;

/* ===================================================================== rules */

describe("phones", () => {
	it("normalizes Senegalese and international numbers to E.164, refuses the rest", () => {
		expect(rules.normalizePhone("77 123 45 67")).toBe("+221771234567");
		expect(rules.normalizePhone("33.822.00.00")).toBe("+221338220000");
		expect(rules.normalizePhone("00221 77 123 45 67")).toBe("+221771234567");
		expect(rules.normalizePhone("+33 6 12 34 56 78")).toBe("+33612345678");
		expect(rules.normalizePhone("12345")).toBeNull();
		expect(rules.normalizePhone("+2210771234567")).toBeNull();
		expect(rules.formatPhone("+221771234567")).toBe("+221 77 123 45 67");
		expect(rules.formatPhone("+33612345678")).toBe("+33 6 12 34 56 78");
		expect(rules.formatPhone("+15145551234")).toBe("+1 51 45 55 12 34");
		expect(rules.whatsappLink("+221771234567")).toBe("https://wa.me/221771234567");
		expect(rules.whatsappLink(null)).toBeNull();
	});
});

describe("figures", () => {
	it("counts placed orders only (cancelled, expired, draft excluded) and spends what Saleor holds", () => {
		const stats = rules.customerStats([
			{ created: "2026-12-01T10:00:00Z", status: "FULFILLED", held: 10_000 },
			{ created: "2026-12-05T10:00:00Z", status: "UNFULFILLED", held: 4_000 }, // partly paid
			{ created: "2026-12-09T10:00:00Z", status: "CANCELED", held: 2_000 }, // money still held
			{ created: "2026-12-10T10:00:00Z", status: "EXPIRED", held: 0 },
			{ created: "2026-12-11T10:00:00Z", status: "UNFULFILLED", held: 0 }, // unpaid
		]);
		expect(stats).toEqual({ orders: 3, lastOrderAt: "2026-12-11T10:00:00Z", spent: 16_000, recurring: true });
		expect(
			rules.customerStats([
				{ created: "x", status: "CANCELED", held: 0 },
				{ created: "y", status: "FULFILLED", held: 0 },
			]).recurring,
		).toBe(false);
	});

	it("searches names and e-mails without accents or case, phones by digits", () => {
		const rows = [
			{
				firstName: "Aïssatou",
				lastName: "Ndiaye",
				email: "aissa@example.com",
				phone: "+221771234567",
				stats: { orders: 2, recurring: true },
			},
			{
				firstName: "Fatou",
				lastName: "Sow",
				email: "fatou@example.com",
				phone: null,
				stats: { orders: 0, recurring: false },
			},
		];
		expect(rules.filterCustomers(rows, { q: "AISSATOU ndiaye" })).toHaveLength(1);
		expect(rules.filterCustomers(rows, { q: "77 123 45" })).toHaveLength(1);
		expect(rules.filterCustomers(rows, { q: "221771234567" })).toHaveLength(1);
		expect(rules.filterCustomers(rows, { vue: "sans-commande" })).toEqual([rows[1]]);
		expect(rules.filterCustomers(rows, { vue: "recurrents" })).toEqual([rows[0]]);
	});

	it("keeps a bounded note list and checks inputs", () => {
		let raw: string | null = "{broken";
		expect(rules.parseNotes(raw)).toEqual([]);
		for (let i = 0; i < rules.NOTES_MAX + 3; i++)
			raw = rules.addNote(raw, {
				v: 1,
				id: `n${i}`,
				at: "2026-12-24T10:00:00Z",
				author: { id: "u", name: "Awa" },
				text: `note ${i}`,
			});
		expect(rules.parseNotes(raw)).toHaveLength(rules.NOTES_MAX);
		expect(rules.checkNote("x".repeat(rules.NOTE_LENGTH + 1))).toMatchObject({ ok: false });
		expect(
			rules.checkCustomerForm({ firstName: "A", lastName: "B", email: "pas-un-email" }, "create"),
		).toMatchObject({ ok: false, fieldErrors: { email: expect.any(String) } });
		expect(
			rules.checkCustomerForm({ firstName: "A", lastName: "B", email: "", phone: "12" }, "update"),
		).toMatchObject({ ok: false, fieldErrors: { phone: expect.any(String) } });
		expect(
			rules.checkCustomerForm({ firstName: " A ", lastName: "B", email: "X@Example.COM" }, "create"),
		).toMatchObject({ ok: true, value: { email: "x@example.com" } });
	});
});

/* ============================================================== directory */

describe("customer directory", () => {
	let f: ReturnType<typeof fake>;
	beforeEach(() => {
		f = fake();
		f.addUser(1, { dateJoined: new Date().toISOString() });
		f.addUser(2);
		f.addUser(3, { isStaff: true }); // staff with orders: never a customer here
		f.addOrder(1, { status: "FULFILLED", chargeStatus: "FULL", charged: 10_000 });
		f.addOrder(1, { status: "UNFULFILLED", chargeStatus: "PARTIAL", charged: 4_000 });
		f.addOrder(1, { status: "CANCELED", chargeStatus: "FULL", charged: 3_000, refunded: 1_000 }); // 2 000 still held
		f.addOrder(1, { channel: OTHER, status: "FULFILLED", chargeStatus: "FULL", charged: 99_000 }); // other channel / currency
		f.addOrder(null, { status: "FULFILLED", chargeStatus: "FULL", charged: 5_000 }); // guest, e-mail of client 2? never matched
	});

	it("counts, recurring customers and net spent from the Studio channel only", async () => {
		const result = await readCustomerDirectory(session(f.saleor));
		if (result.status !== "ok") throw new Error("read failed");
		expect(result.data.rows.map((row) => row.number)).toEqual([1, 2]);
		expect(result.data.summary).toEqual({ total: 2, newThisMonth: 1, recurring: 1, guestOrders: 1 });
		const one = result.data.rows.find((row) => row.number === 1)!;
		expect(one.stats).toMatchObject({ orders: 2, recurring: true, spent: 16_000 });
		expect(result.data.rows.find((row) => row.number === 2)!.stats).toMatchObject({ orders: 0, spent: 0 });
	});

	it("regression: no spending total leaves the server without financial access", async () => {
		const result = await readCustomerDirectory(session(f.saleor, ["customers.view", "orders.view"]));
		if (result.status !== "ok") throw new Error("read failed");
		expect(JSON.stringify(result.data)).not.toContain("spent");
		const query = f.state.calls.find((call) => call.name === "CustomerChannelOrders")!;
		expect(query.variables.withMoney).toBe(false);
	});

	it("without order access: no order figures, no order query", async () => {
		const result = await readCustomerDirectory(session(f.saleor, ["customers.view"]));
		if (result.status !== "ok") throw new Error("read failed");
		expect(result.data.rows.every((row) => row.stats === null)).toBe(true);
		expect(result.data.summary.recurring).toBeNull();
		expect(f.state.calls.some((call) => call.name === "CustomerChannelOrders")).toBe(false);
	});

	it("refuses staff without customer access", async () => {
		expect(await readCustomerDirectory(session(f.saleor, ["orders.view", "finance.view"]))).toEqual({
			status: "forbidden",
		});
		expect(f.state.calls).toHaveLength(0);
	});
});

describe("customer profile", () => {
	let f: ReturnType<typeof fake>;
	beforeEach(() => {
		f = fake();
		f.addUser(1, {
			contactPhone: "+221771234567",
			notes: rules.addNote(null, {
				v: 1,
				id: "n1",
				at: "2026-12-24T10:00:00Z",
				author: { id: "u", name: "Awa" },
				text: "Préfère WhatsApp",
			}),
		});
		f.addOrder(1, { status: "FULFILLED", chargeStatus: "FULL", charged: 10_000, refunded: 10_000 });
		f.addOrder(1, { channel: OTHER, status: "FULFILLED", chargeStatus: "FULL", charged: 50_000 });
		f.addOrder(null, { status: "FULFILLED" });
	});

	it("shows the Studio channel's orders with the Phase 4 statuses; other channels only counted", async () => {
		const result = await readCustomerProfile(session(f.saleor), 1);
		if (result.status !== "ok" || !result.data) throw new Error("read failed");
		expect(result.data.orders).toHaveLength(1);
		expect(result.data.orders![0]).toMatchObject({
			number: "1",
			payment: { key: "remboursee" },
			fulfilment: { key: "expediee" },
		});
		expect(result.data.stats).toMatchObject({ orders: 1, spent: 0 }); // refunded in full
		expect(result.data.otherChannelOrders).toBe(1);
		expect(result.data.phone).toBe("+221771234567");
		expect(result.data.notes).toHaveLength(1);
	});

	it("regression: amounts and notes are not sent to staff without those rights", async () => {
		const result = await readCustomerProfile(session(f.saleor, ["customers.view", "orders.view"]), 1);
		if (result.status !== "ok" || !result.data) throw new Error("read failed");
		const sent = JSON.stringify(result.data);
		expect(sent).not.toContain("spent");
		expect(sent).not.toContain("Préfère WhatsApp");
		expect(result.data.orders![0]!.total).toBeNull();
		expect(result.data.orders![0]!.payment).toMatchObject({ key: "remboursee" }); // status without amounts
	});

	it("staff accounts are not customer profiles", async () => {
		f.addUser(5, { isStaff: true });
		expect(await readCustomerProfile(session(f.saleor), 5)).toEqual({ status: "ok", data: null });
	});
});

/* ============================================================== operations */

describe("customer operations", () => {
	let f: ReturnType<typeof fake>;
	beforeEach(() => {
		f = fake();
		f.addUser(1, { addresses: [{ id: "QWRkcmVzczox" }] });
		f.addUser(2, { addresses: [{ id: "QWRkcmVzczoy" }] });
	});

	it("creates without any e-mail (no redirect URL), and refuses a duplicate e-mail in French", async () => {
		const created = await ops.createCustomer(session(f.saleor), {
			firstName: "Mariama",
			lastName: "Ba",
			email: "Mariama@Example.com",
			phone: "77 000 11 22",
		});
		expect(created).toMatchObject({ ok: true, message: expect.stringMatching(/Aucun e-mail/) });
		const input = f.state.calls.find((call) => call.name === "StudioCustomerCreate")!.variables
			.input as Record<string, unknown>;
		expect(input).not.toHaveProperty("redirectUrl");
		expect(input).not.toHaveProperty("isConfirmed");
		expect(input.email).toBe("mariama@example.com");
		expect(input.privateMetadata).toEqual([{ key: rules.CONTACT_PHONE_KEY, value: "+221770001122" }]);
		const duplicate = await ops.createCustomer(session(f.saleor), {
			firstName: "M",
			lastName: "B",
			email: "mariama@example.com",
		});
		expect(duplicate).toMatchObject({
			ok: false,
			fieldErrors: { email: "Un compte existe déjà avec cette adresse e-mail." },
		});
		expect(JSON.stringify(duplicate)).not.toMatch(/already exists/);
	});

	it("regression: an edit never sends the e-mail (Saleor would attach guest orders unverified)", async () => {
		await ops.updateCustomer(session(f.saleor), 1, {
			firstName: "Nouveau",
			lastName: "Nom",
			email: "autre@example.com",
			phone: "",
		});
		const input = f.state.calls.find((call) => call.name === "StudioCustomerUpdate")!.variables
			.input as Record<string, unknown>;
		expect(input).not.toHaveProperty("email");
		expect(f.state.users.get(user(1))!.email).toBe("client1@example.com");
	});

	it("deactivation is owner-only and never deletes", async () => {
		expect(
			await ops.setCustomerActive(
				session(
					f.saleor,
					ALL.filter((c) => c !== "customers.deactivate"),
				),
				1,
				false,
			),
		).toMatchObject({ ok: false });
		expect(await ops.setCustomerActive(session(f.saleor), 1, false)).toMatchObject({ ok: true });
		expect(f.state.users.get(user(1))!.isActive).toBe(false);
		expect(f.state.calls.map((call) => call.name)).not.toContain("StudioCustomerDelete");
	});

	it("refuses an address that belongs to another customer (forged id)", async () => {
		const address = { firstName: "A", lastName: "B", streetAddress1: "Rue 1", city: "Dakar", country: "SN" };
		expect(await ops.saveAddress(session(f.saleor), 1, "QWRkcmVzczoy", address, {})).toMatchObject({
			ok: false,
		});
		expect(await ops.deleteAddress(session(f.saleor), 1, "QWRkcmVzczoy")).toMatchObject({ ok: false });
		expect(f.state.calls.map((call) => call.name)).not.toContain("StudioAddressDelete");
		expect(
			await ops.saveAddress(session(f.saleor), 1, "QWRkcmVzczox", { ...address, phone: "12" }, {}),
		).toMatchObject({ ok: false, fieldErrors: { phone: expect.any(String) } });
	});

	it("notes: added with author and date; removed only by their author or the owner", async () => {
		const awa = session(f.saleor, ALL, { id: "VXNlcjo1", owner: false });
		expect(
			await ops.addCustomerNote(awa, 1, "Taille M habituellement", "req-0000000000000001"),
		).toMatchObject({ ok: true });
		expect(
			await ops.addCustomerNote(awa, 1, "Taille M habituellement", "req-0000000000000001"),
		).toMatchObject({ message: "Note déjà enregistrée." });
		const note = rules.parseNotes(f.state.users.get(user(1))!.notes as string)[0]!;
		expect(note).toMatchObject({
			text: "Taille M habituellement",
			author: { id: "VXNlcjo1", name: "Awa Diop" },
		});
		const colleague = session(f.saleor, ALL, { id: "VXNlcjo2", owner: false });
		expect(await ops.removeCustomerNote(colleague, 1, note.id)).toMatchObject({ ok: false });
		expect(await ops.removeCustomerNote(session(f.saleor), 1, note.id)).toMatchObject({ ok: true }); // owner
		expect(await ops.addCustomerNote(session(f.saleor, ["customers.view"]), 1, "x", null)).toMatchObject({
			ok: false,
		});
	});

	it("audit lines carry identifiers only, never personal data", async () => {
		const spy = vi.spyOn(console, "info").mockImplementation(() => undefined);
		await ops.createCustomer(session(f.saleor), {
			firstName: "Khady",
			lastName: "Fall",
			email: "khady@example.com",
			phone: "771112233",
		});
		await ops.updateCustomer(session(f.saleor), 1, {
			firstName: "Khady",
			lastName: "Fall",
			phone: "771112233",
		});
		const lines = spy.mock.calls.map((call) => String(call[0])).join("\n");
		spy.mockRestore();
		expect(lines).toMatch(/customers\.created/);
		expect(lines).not.toMatch(/khady|Fall|771112233|example\.com/i);
	});
});
