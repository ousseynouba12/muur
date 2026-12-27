/**
 * MURIDEEN channel provisioning — idempotent and non-destructive (docs/murideen/PROVISIONING.md).
 *
 *   node --import ./provisioning/register.mjs provisioning/provision.ts <base|demo|verify> [--fresh-install]
 *
 * base    Structural configuration (channel, warehouse, tax, attributes, product types, gift card,
 *         staff groups, storefront webhooks, French e-mails) plus the initial defaults of
 *         merchant-managed settings, written only when they were never set.
 * demo    Optional fictional data (payment details, delivery areas, pickup, catalogue, customers),
 *         only where nothing exists yet. Never on the store the merchant prepares for real.
 * verify  Reads everything back and fails when the configuration is incomplete.
 *
 * Nothing is ever deleted or renamed; existing merchant settings, prices, stock and catalogue
 * content are never overwritten. Delivery and « Ma vitrine » settings go through Studio's own
 * operations (the code the merchant uses), so their business rules are not duplicated here.
 * Configuration comes from the environment (see provisioning/README.md); no secret is stored.
 */
import { randomBytes } from "node:crypto";
import { cpSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createClient, ok, ProvisioningError, type Gql } from "./lib/saleor.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..");
const base = JSON.parse(readFileSync(join(HERE, "config/base.json"), "utf8"));
const demo = JSON.parse(readFileSync(join(HERE, "config/demo.json"), "utf8"));

const [command = "base"] = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const FRESH_INSTALL = process.argv.includes("--fresh-install");

function env(name: string, fallback?: string): string {
	const value = process.env[name]?.trim();
	if (value) return value;
	if (fallback !== undefined) return fallback;
	throw new ProvisioningError(`${name} is required (see provisioning/README.md)`);
}

const API_URL = env("SALEOR_API_URL");
const TOKEN = env("SALEOR_PROVISIONING_TOKEN");
const CHANNEL = env("PROVISION_CHANNEL", base.channel.slug);
const CHANNEL_NAME = env("PROVISION_CHANNEL_NAME", base.channel.name);
const gql: Gql = createClient(API_URL, TOKEN);

type Change = {
	item: string;
	result: "created" | "updated" | "unchanged" | "kept" | "skipped" | "warning";
	detail?: string;
};
const report: Change[] = [];
const note = (item: string, result: Change["result"], detail?: string) => {
	report.push({ item, result, detail });
	console.log(`${result.padEnd(9)} ${item}${detail ? ` — ${detail}` : ""}`);
};

// ------------------------------------------------------------------------------------ helpers

const edges = <T>(conn: { edges: { node: T }[] } | null | undefined): T[] =>
	conn?.edges.map((e) => e.node) ?? [];

async function channelState() {
	const data = await gql(
		`query($slug: String!) { channel(slug: $slug) {
			id slug name isActive currencyCode defaultCountry { code }
			warehouses { id slug }
			orderSettings { allowUnpaidOrders automaticallyConfirmAllNewOrders automaticallyFulfillNonShippableGiftCard
				expireOrdersAfter deleteExpiredOrdersAfter markAsPaidStrategy includeDraftOrderInVoucherUsage }
			paymentSettings { defaultTransactionFlowStrategy }
			metadata { key value }
		} }`,
		{ slug: CHANNEL },
	);
	return data.channel as null | {
		id: string;
		slug: string;
		name: string;
		isActive: boolean;
		currencyCode: string;
		defaultCountry: { code: string };
		warehouses: { id: string; slug: string }[];
		orderSettings: Record<string, unknown>;
		paymentSettings: Record<string, unknown>;
		metadata: { key: string; value: string }[];
	};
}

async function requireChannel() {
	const channel = await channelState();
	if (!channel) throw new ProvisioningError(`channel "${CHANNEL}" does not exist: run "base" first`);
	return channel;
}

/** Studio's modules read their configuration from the environment on first use. */
async function studio() {
	process.env.STUDIO_CHANNEL = CHANNEL;
	process.env.STUDIO_SESSION_SECRET ||= randomBytes(32).toString("hex");
	process.env.STUDIO_STOREFRONT_URL ||= process.env.STOREFRONT_PUBLIC_URL ?? "";
	const { provisioningSession } = await import("./lib/studio-session.ts");
	return {
		session: provisioningSession(API_URL, TOKEN),
		delivery: await import("@studio/lib/delivery/operations"),
		deliveryState: await import("@studio/lib/delivery/service"),
		vitrine: await import("@studio/lib/vitrine/operations"),
		vitrineState: await import("@studio/lib/vitrine/service"),
	};
}

async function readDelivery(s: Awaited<ReturnType<typeof studio>>) {
	const state = await s.deliveryState.readDeliveryState(s.session);
	if (state.status !== "ok") throw new ProvisioningError(`delivery settings unreadable (${state.status})`);
	return state.data;
}

// ------------------------------------------------------------------------------- base: channel

async function ensureWarehouse(): Promise<string> {
	const w = base.warehouse;
	const found = edges<{ id: string }>(
		(
			await gql(
				`query($s: [String!]) { warehouses(first: 1, filter: { slugs: $s }) { edges { node { id } } } }`,
				{ s: [w.slug] },
			)
		).warehouses,
	)[0];
	if (found) {
		note(`warehouse ${w.slug}`, "unchanged");
		return found.id;
	}
	const created = ok(
		(
			await gql(
				`mutation($input: WarehouseCreateInput!) { createWarehouse(input: $input) { warehouse { id } errors { field code message } } }`,
				{ input: { name: w.name, slug: w.slug, address: w.address } },
			)
		).createWarehouse,
		"createWarehouse",
	);
	await gql(
		`mutation($id: ID!, $input: [MetadataInput!]!) { updateMetadata(id: $id, input: $input) { errors { message } } }`,
		{
			id: created.warehouse.id,
			input: [{ key: "murideen.provisioning.unconfirmed", value: w.unconfirmed }],
		},
	);
	note(`warehouse ${w.slug}`, "created", "placeholder address — to confirm");
	return created.warehouse.id;
}

async function ensureChannel() {
	const warehouseId = await ensureWarehouse();
	const wanted = base.channel;
	let channel = await channelState();
	if (!channel) {
		const created = ok(
			(
				await gql(
					`mutation($input: ChannelCreateInput!) { channelCreate(input: $input) { channel { id } errors { field code message } } }`,
					{
						input: {
							name: CHANNEL_NAME,
							slug: CHANNEL,
							currencyCode: wanted.currencyCode,
							defaultCountry: wanted.defaultCountry,
							isActive: true,
							addWarehouses: [warehouseId],
							stockSettings: { allocationStrategy: wanted.allocationStrategy },
							orderSettings: wanted.orderSettings,
							paymentSettings: wanted.paymentSettings,
							metadata: [{ key: "murideen.provisioning.created", value: new Date().toISOString() }],
						},
					},
				)
			).channelCreate,
			"channelCreate",
		);
		note(`channel ${CHANNEL}`, "created", `${wanted.currencyCode}, ${wanted.defaultCountry}`);
		channel = await requireChannel();
	}
	if (channel.currencyCode !== wanted.currencyCode)
		throw new ProvisioningError(
			`channel ${CHANNEL} uses ${channel.currencyCode}, expected ${wanted.currencyCode}: refusing to continue`,
		);
	// Order and payment settings are technical (validated in Phases 4–10), not merchant settings.
	const drift = Object.entries(wanted.orderSettings).filter(([k, v]) => channel!.orderSettings[k] !== v);
	const payDrift =
		channel.paymentSettings.defaultTransactionFlowStrategy !==
		wanted.paymentSettings.defaultTransactionFlowStrategy;
	const missingWarehouse = !channel.warehouses.some((w) => w.id === warehouseId);
	if (drift.length || payDrift || missingWarehouse) {
		ok(
			(
				await gql(
					`mutation($id: ID!, $input: ChannelUpdateInput!) { channelUpdate(id: $id, input: $input) { errors { field code message } } }`,
					{
						id: channel.id,
						input: {
							orderSettings: wanted.orderSettings,
							paymentSettings: wanted.paymentSettings,
							...(missingWarehouse ? { addWarehouses: [warehouseId] } : {}),
						},
					},
				)
			).channelUpdate,
			"channelUpdate",
		);
		note(
			`channel ${CHANNEL} settings`,
			"updated",
			[...drift.map(([k]) => k), payDrift ? "transaction flow" : "", missingWarehouse ? "warehouse" : ""]
				.filter(Boolean)
				.join(", "),
		);
	} else note(`channel ${CHANNEL} settings`, "unchanged");
	// Taxes: applied once (marker in the channel metadata), then left to the merchant/accountant.
	if (!channel.metadata.some((m) => m.key === "murideen.provisioning.tax")) await setTaxes(channel.id);
	else note("taxes", "kept", "set at creation; never overwritten");
	return requireChannel();
}

async function setTaxes(channelId: string) {
	const tc = await taxConfigurationOf(channelId);
	if (!tc) throw new ProvisioningError("no tax configuration for the new channel");
	const { unconfirmed: _u, ...input } = base.tax;
	ok(
		(
			await gql(
				`mutation($id: ID!, $input: TaxConfigurationUpdateInput!) { taxConfigurationUpdate(id: $id, input: $input) { errors { field code message } } }`,
				{ id: tc.id, input },
			)
		).taxConfigurationUpdate,
		"taxConfigurationUpdate",
	);
	ok(
		(
			await gql(
				`mutation($id: ID!, $input: [MetadataInput!]!) { updateMetadata(id: $id, input: $input) { errors { field code message } } }`,
				{
					id: channelId,
					input: [
						{
							key: "murideen.provisioning.tax",
							value: "zero-tax demonstration default; UNCONFIRMED for the commercial launch",
						},
					],
				},
			)
		).updateMetadata,
		"updateMetadata",
	);
	note("taxes", "created", "no tax charged (demonstration) — UNCONFIRMED for the commercial launch");
}

async function taxConfigurationOf(
	channelId: string,
): Promise<{ id: string; chargeTaxes: boolean } | undefined> {
	return edges<any>(
		(
			await gql(
				`query { taxConfigurations(first: 100) { edges { node { id chargeTaxes channel { id } } } } }`,
			)
		).taxConfigurations,
	).find((t) => t.channel.id === channelId);
}

async function ensureInitialMetadata(channel: { id: string; metadata: { key: string; value: string }[] }) {
	const has = (key: string) => channel.metadata.some((m) => m.key === key);
	const entries: { key: string; value: string }[] = [];
	if (!has("murideen.stock.low_threshold"))
		entries.push({ key: "murideen.stock.low_threshold", value: String(base.stockThreshold.initialDefault) });
	if (entries.length) {
		ok(
			(
				await gql(
					`mutation($id: ID!, $input: [MetadataInput!]!) { updateMetadata(id: $id, input: $input) { errors { field code message } } }`,
					{ id: channel.id, input: entries },
				)
			).updateMetadata,
			"updateMetadata",
		);
		note("low-stock threshold", "created", `initial default ${base.stockThreshold.initialDefault}`);
	} else note("low-stock threshold", "kept", "merchant setting");
}

// ---------------------------------------------------------------------- base: catalogue model

async function ensureAttributes(): Promise<
	Map<string, { id: string; values: { id: string; name: string }[] }>
> {
	const slugs = base.attributes.map((a: { slug: string }) => a.slug);
	const read = async () =>
		new Map(
			edges<any>(
				(
					await gql(
						`query($s: [String!]) { attributes(first: 20, filter: { slugs: $s }) { edges { node { id slug name inputType
					choices(first: 100) { edges { node { id name } } } } } } }`,
						{ s: slugs },
					)
				).attributes,
			).map((a) => [
				a.slug,
				{ id: a.id, inputType: a.inputType, values: edges<{ id: string; name: string }>(a.choices) },
			]),
		);
	let existing = await read();
	for (const attr of base.attributes) {
		const found = existing.get(attr.slug);
		if (!found) {
			ok(
				(
					await gql(
						`mutation($input: AttributeCreateInput!) { attributeCreate(input: $input) { errors { field code message } } }`,
						{
							input: {
								name: attr.name,
								slug: attr.slug,
								type: "PRODUCT_TYPE",
								inputType: attr.inputType,
								values: attr.values,
								valueRequired: false,
								visibleInStorefront: true,
							},
						},
					)
				).attributeCreate,
				"attributeCreate",
			);
			note(`attribute ${attr.slug}`, "created", `${attr.values.length} values`);
			continue;
		}
		const have = new Set(found.values.map((v) => v.name.trim().toLowerCase()));
		const missing = attr.values.filter((v: { name: string }) => !have.has(v.name.trim().toLowerCase()));
		for (const value of missing)
			ok(
				(
					await gql(
						`mutation($a: ID!, $input: AttributeValueCreateInput!) { attributeValueCreate(attribute: $a, input: $input) { errors { field code message } } }`,
						{ a: found.id, input: value },
					)
				).attributeValueCreate,
				"attributeValueCreate",
			);
		note(
			`attribute ${attr.slug}`,
			missing.length ? "updated" : "unchanged",
			missing.length
				? `added ${missing.map((v: { name: string }) => v.name).join(", ")} (existing values kept)`
				: undefined,
		);
	}
	existing = await read();
	return existing as any;
}

async function ensureProductTypes(attributes: Map<string, { id: string }>) {
	const found = new Map(
		edges<any>(
			(
				await gql(
					`query($s: [String!]) { productTypes(first: 20, filter: { slugs: $s }) { edges { node { id slug } } } }`,
					{ s: base.productTypes.map((t: { slug: string }) => t.slug) },
				)
			).productTypes,
		).map((t) => [t.slug, t.id]),
	);
	for (const type of base.productTypes) {
		if (found.has(type.slug)) {
			note(`product type ${type.slug}`, "unchanged");
			continue;
		}
		const variantIds = type.variantAttributes.map((slug: string) => attributes.get(slug)!.id);
		const created = ok(
			(
				await gql(
					`mutation($input: ProductTypeInput!) { productTypeCreate(input: $input) { productType { id } errors { field code message } } }`,
					{
						input: {
							name: type.name,
							slug: type.slug,
							kind: "NORMAL",
							hasVariants: variantIds.length > 0,
							isShippingRequired: true,
							variantAttributes: variantIds,
						},
					},
				)
			).productTypeCreate,
			"productTypeCreate",
		);
		if (variantIds.length)
			ok(
				(
					await gql(
						`mutation($id: ID!, $ops: [ProductAttributeAssignmentUpdateInput!]!) { productAttributeAssignmentUpdate(productTypeId: $id, operations: $ops) { errors { field code message } } }`,
						{
							id: created.productType.id,
							ops: variantIds.map((id: string) => ({ id, variantSelection: true })),
						},
					)
				).productAttributeAssignmentUpdate,
				"productAttributeAssignmentUpdate",
			);
		note(`product type ${type.slug}`, "created");
	}
}

async function ensureCategory(slug: string, name: string, parent?: string): Promise<string> {
	const found = edges<{ id: string }>(
		(
			await gql(
				`query($s: [String!]) { categories(first: 1, filter: { slugs: $s }) { edges { node { id } } } }`,
				{ s: [slug] },
			)
		).categories,
	)[0];
	if (found) {
		note(`category ${slug}`, "unchanged");
		return found.id;
	}
	const created = ok(
		(
			await gql(
				`mutation($input: CategoryInput!, $parent: ID) { categoryCreate(input: $input, parent: $parent) { category { id } errors { field code message } } }`,
				{ input: { name, slug }, parent: parent ?? null },
			)
		).categoryCreate,
		"categoryCreate",
	);
	note(`category ${slug}`, "created");
	return created.category.id;
}

async function ensureGiftCard(channelId: string, warehouseId: string) {
	const g = base.giftCard;
	let typeId = edges<{ id: string }>(
		(
			await gql(
				`query($s: [String!]) { productTypes(first: 1, filter: { slugs: $s }) { edges { node { id } } } }`,
				{ s: [g.productTypeSlug] },
			)
		).productTypes,
	)[0]?.id;
	if (!typeId) {
		typeId = ok(
			(
				await gql(
					`mutation($input: ProductTypeInput!) { productTypeCreate(input: $input) { productType { id } errors { field code message } } }`,
					{
						input: {
							name: g.productTypeName,
							slug: g.productTypeSlug,
							kind: "GIFT_CARD",
							hasVariants: true,
							isShippingRequired: false,
						},
					},
				)
			).productTypeCreate,
			"productTypeCreate",
		).productType.id;
		note(`product type ${g.productTypeSlug}`, "created", "gift card kind, not shippable");
	} else note(`product type ${g.productTypeSlug}`, "unchanged");
	const categoryId = await ensureCategory(g.categorySlug, g.categoryName);

	const read = async () =>
		(
			await gql(
				`query($slug: String!) { product(slug: $slug) { id
		channelListings { channel { id } }
		variants { id name trackInventory channelListings { channel { id } price { amount } } stocks { warehouse { id } } } } }`,
				{ slug: g.productSlug },
			)
		).product;
	let product = await read();
	if (!product) {
		const created = ok(
			(
				await gql(
					`mutation($input: ProductCreateInput!) { productCreate(input: $input) { product { id } errors { field code message } } }`,
					{
						input: { name: g.productName, slug: g.productSlug, productType: typeId, category: categoryId },
					},
				)
			).productCreate,
			"productCreate",
		);
		// The channel listing must exist before the variants can be priced in it.
		ok(
			(
				await gql(
					`mutation($id: ID!, $input: ProductChannelListingUpdateInput!) { productChannelListingUpdate(id: $id, input: $input) { errors { field code message } } }`,
					{
						id: created.product.id,
						input: {
							updateChannels: [
								{ channelId, isPublished: true, visibleInListings: true, isAvailableForPurchase: true },
							],
						},
					},
				)
			).productChannelListingUpdate,
			"productChannelListingUpdate",
		);
		ok(
			(
				await gql(
					`mutation($id: ID!, $variants: [ProductVariantBulkCreateInput!]!) { productVariantBulkCreate(product: $id, variants: $variants) { errors { field code message } } }`,
					{
						id: created.product.id,
						variants: g.amounts.map((amount: number) => ({
							name: `${amount.toLocaleString("fr-FR").replace(/ | /g, " ")} F CFA`,
							sku: `CARTE-CADEAU-${amount}`,
							attributes: [],
							trackInventory: false,
							stocks: [{ warehouse: warehouseId, quantity: g.nominalStock }],
							channelListings: [{ channelId, price: amount }],
						})),
					},
				)
			).productVariantBulkCreate,
			"productVariantBulkCreate",
		);
		note(`gift card product ${g.productSlug}`, "created", g.amounts.join(" / ") + " XOF");
		product = await read();
	} else note(`gift card product ${g.productSlug}`, "unchanged", "existing product reused");

	if (!product.channelListings.some((l: { channel: { id: string } }) => l.channel.id === channelId)) {
		ok(
			(
				await gql(
					`mutation($id: ID!, $input: ProductChannelListingUpdateInput!) { productChannelListingUpdate(id: $id, input: $input) { errors { field code message } } }`,
					{
						id: product.id,
						input: {
							updateChannels: [
								{
									channelId,
									isPublished: true,
									visibleInListings: true,
									isAvailableForPurchase: true,
									addVariants: product.variants.map((v: { id: string }) => v.id),
								},
							],
						},
					},
				)
			).productChannelListingUpdate,
			"productChannelListingUpdate",
		);
		note(`gift card listing in ${CHANNEL}`, "created", "published, visible in listings");
	} else note(`gift card listing in ${CHANNEL}`, "kept");

	for (const variant of product.variants) {
		const amount = Number(String(variant.name).replace(/\D/g, ""));
		if (!variant.channelListings.some((l: { channel: { id: string } }) => l.channel.id === channelId)) {
			if (!g.amounts.includes(amount)) {
				note(`gift card variant ${variant.name}`, "warning", "unknown amount: not listed in this channel");
				continue;
			}
			ok(
				(
					await gql(
						`mutation($id: ID!, $input: [ProductVariantChannelListingAddInput!]!) { productVariantChannelListingUpdate(id: $id, input: $input) { errors { field code message } } }`,
						{
							id: variant.id,
							input: [{ channelId, price: amount }],
						},
					)
				).productVariantChannelListingUpdate,
				"productVariantChannelListingUpdate",
			);
			note(`gift card price ${amount} in ${CHANNEL}`, "created");
		}
		if (!variant.stocks.some((s: { warehouse: { id: string } }) => s.warehouse.id === warehouseId)) {
			ok(
				(
					await gql(
						`mutation($id: ID!, $stocks: [StockInput!]!) { productVariantStocksCreate(variantId: $id, stocks: $stocks) { errors { field code message } } }`,
						{
							id: variant.id,
							stocks: [{ warehouse: warehouseId, quantity: g.nominalStock }],
						},
					)
				).productVariantStocksCreate,
				"productVariantStocksCreate",
			);
			note(
				`gift card stock line ${variant.name}`,
				"created",
				`nominal ${g.nominalStock} (stock not tracked)`,
			);
		}
	}
}

// ------------------------------------------------------------------------- base: staff groups

/** Saleor lets only staff members create permission groups: sign in for this step only. */
let staffCache: Promise<Gql | null> | undefined;
function staffClient(): Promise<Gql | null> {
	staffCache ??= signInStaff();
	return staffCache;
}
async function signInStaff(): Promise<Gql | null> {
	const email = process.env.PROVISION_STAFF_EMAIL?.trim();
	const password = process.env.PROVISION_STAFF_PASSWORD;
	if (!email || !password) return null;
	const anonymous = createClient(API_URL, "");
	const signed = (
		await anonymous(
			`mutation($e: String!, $p: String!) { tokenCreate(email: $e, password: $p) { token errors { code message } } }`,
			{ e: email, p: password },
		)
	).tokenCreate;
	if (!signed?.token)
		throw new ProvisioningError(
			`staff sign-in refused (${signed?.errors?.map((e: { code: string }) => e.code).join(", ")})`,
		);
	return createClient(API_URL, signed.token);
}

async function ensureStaffGroups(channelId: string): Promise<Record<string, string>> {
	const ids: Record<string, string> = {};
	const staff = await staffClient();
	if (!staff) {
		note(
			"staff groups",
			"warning",
			"skipped: set PROVISION_STAFF_EMAIL/PROVISION_STAFF_PASSWORD (owner account) to create them",
		);
		return ids;
	}
	const gql = staff;
	for (const group of base.staffGroups) {
		const found = edges<any>(
			(
				await gql(
					`query($q: String!) { permissionGroups(first: 20, filter: { search: $q }) { edges { node {
			id name permissions { code } accessibleChannels { id } restrictedAccessToChannels } } } }`,
					{ q: group.name },
				)
			).permissionGroups,
		).find((g) => g.name === group.name);
		if (!found) {
			const created = ok(
				(
					await gql(
						`mutation($input: PermissionGroupCreateInput!) { permissionGroupCreate(input: $input) { group { id } errors { field code message } } }`,
						{
							input: {
								name: group.name,
								addPermissions: group.permissions,
								addChannels: [channelId],
								restrictedAccessToChannels: true,
							},
						},
					)
				).permissionGroupCreate,
				"permissionGroupCreate",
			);
			ids[group.name] = created.group.id;
			note(
				`staff group ${group.name}`,
				"created",
				`${group.permissions.length} permissions, channel ${CHANNEL} only`,
			);
			continue;
		}
		ids[group.name] = found.id;
		const have = new Set(found.permissions.map((p: { code: string }) => p.code));
		const addPermissions = group.permissions.filter((p: string) => !have.has(p));
		const needsChannel =
			found.restrictedAccessToChannels &&
			!found.accessibleChannels.some((c: { id: string }) => c.id === channelId);
		if (addPermissions.length || needsChannel) {
			ok(
				(
					await gql(
						`mutation($id: ID!, $input: PermissionGroupUpdateInput!) { permissionGroupUpdate(id: $id, input: $input) { errors { field code message } } }`,
						{
							id: found.id,
							input: { addPermissions, ...(needsChannel ? { addChannels: [channelId] } : {}) },
						},
					)
				).permissionGroupUpdate,
				"permissionGroupUpdate",
			);
			note(`staff group ${group.name}`, "updated", "missing permissions/channel added (nothing removed)");
		} else note(`staff group ${group.name}`, "unchanged");
	}
	return ids;
}

// --------------------------------------------------------------------- base: storefront webhooks

async function ensureStorefrontApp() {
	// Webhooks normally target the public storefront; WEBHOOK_BASE_URL overrides it for local runs.
	const shop = env("WEBHOOK_BASE_URL", env("STOREFRONT_PUBLIC_URL")).replace(/\/$/, "");
	if (!/^https:\/\//.test(shop) && process.env.PROVISION_ALLOW_HTTP !== "1")
		throw new ProvisioningError("the storefront URL must be https (webhooks and e-mail links)");
	const appName = `MURIDEEN storefront (${CHANNEL})`;
	let app = edges<any>(
		(
			await gql(
				`query($q: String!) { apps(first: 20, filter: { search: $q }) { edges { node { id name isActive
		webhooks { id name targetUrl isActive subscriptionQuery asyncEvents { eventType } syncEvents { eventType } } } } } }`,
				{ q: appName },
			)
		).apps,
	).find((a) => a.name === appName);
	if (!app) {
		// Saleor lets only staff members create apps (and the hook's secret is set below).
		const staff = await staffClient();
		if (!staff)
			return note(
				`app "${appName}"`,
				"warning",
				"skipped: set PROVISION_STAFF_EMAIL/PROVISION_STAFF_PASSWORD to create it",
			);
		ok(
			(
				await staff(
					`mutation($input: AppInput!) { appCreate(input: $input) { app { id } errors { field code message } } }`,
					{
						input: { name: appName, permissions: base.storefrontApp.permissions },
					},
				)
			).appCreate,
			"appCreate",
		);
		note(`app "${appName}"`, "created", base.storefrontApp.permissions.join(", "));
		app = edges<any>(
			(
				await gql(
					`query($q: String!) { apps(first: 20, filter: { search: $q }) { edges { node { id name isActive webhooks { id name targetUrl isActive subscriptionQuery asyncEvents { eventType } syncEvents { eventType } } } } } }`,
					{ q: appName },
				)
			).apps,
		).find((a) => a.name === appName);
	} else note(`app "${appName}"`, "unchanged");

	const hooks = [
		{
			name: `Storefront revalidate (${CHANNEL})`,
			targetUrl: `${shop}/api/revalidate`,
			secretKey: env("SALEOR_WEBHOOK_SECRET"),
			asyncEvents: base.storefrontApp.revalidateEvents,
			syncEvents: [],
			query: readFileSync(join(HERE, "graphql/storefront-revalidate.graphql"), "utf8"),
		},
		{
			name: `Delivery areas filter (${CHANNEL})`,
			targetUrl: `${shop}/api/webhooks/saleor/filter-shipping`,
			secretKey: env("SALEOR_SHIPPING_FILTER_WEBHOOK_SECRET"),
			asyncEvents: [],
			syncEvents: ["CHECKOUT_FILTER_SHIPPING_METHODS"],
			query: readFileSync(join(HERE, "graphql/delivery-filter.graphql"), "utf8"),
		},
	];
	// Webhooks are written with the staff session: with an app token Saleor attaches a new webhook
	// to the calling (provisioning) app whatever `app` says.
	const staff = await staffClient();
	if (!staff)
		return note(
			"storefront webhooks",
			"warning",
			"skipped: set PROVISION_STAFF_EMAIL/PROVISION_STAFF_PASSWORD",
		);
	for (const hook of hooks) {
		const existing = app.webhooks.find((w: { name: string }) => w.name === hook.name);
		// Environment-specific (URL, secret) and code-managed (events, query): always reconciled.
		const input = {
			name: hook.name,
			targetUrl: hook.targetUrl,
			secretKey: hook.secretKey,
			asyncEvents: hook.asyncEvents,
			syncEvents: hook.syncEvents,
			query: hook.query,
			isActive: true,
		};
		if (!existing) {
			ok(
				(
					await staff(
						`mutation($input: WebhookCreateInput!) { webhookCreate(input: $input) { errors { field code message } } }`,
						{ input: { ...input, app: app.id } },
					)
				).webhookCreate,
				"webhookCreate",
			);
			note(`webhook ${hook.name}`, "created", hook.targetUrl);
		} else {
			ok(
				(
					await staff(
						`mutation($id: ID!, $input: WebhookUpdateInput!) { webhookUpdate(id: $id, input: $input) { errors { field code message } } }`,
						{ id: existing.id, input },
					)
				).webhookUpdate,
				"webhookUpdate",
			);
			note(
				`webhook ${hook.name}`,
				existing.targetUrl === hook.targetUrl ? "unchanged" : "updated",
				hook.targetUrl,
			);
		}
	}
}

// -------------------------------------------------------------------------- base: e-mails

function buildTemplates(storefrontUrl: string) {
	// Build in a temporary copy so the repository's own dist/ (local previews) is left alone.
	const tmp = realpathSync(mkdtempSync(join(tmpdir(), "murideen-emails-")));
	try {
		cpSync(join(ROOT, "scripts/build-email-templates.mjs"), join(tmp, "scripts/build-email-templates.mjs"), {
			recursive: true,
		});
		for (const part of ["_layout.html", "emails", "partials"])
			cpSync(
				join(ROOT, "config/saleor/email-templates", part),
				join(tmp, "config/saleor/email-templates", part),
				{ recursive: true },
			);
		execFileSync(process.execPath, [join(tmp, "scripts/build-email-templates.mjs")], {
			env: { ...process.env, MURIDEEN_STOREFRONT_URL: storefrontUrl },
			stdio: "pipe",
		});
		const dist = join(tmp, "config/saleor/email-templates/dist");
		const manifest = JSON.parse(readFileSync(join(dist, "manifest.json"), "utf8")) as {
			name: string;
			templateField: string;
			subjectField: string;
			subject: string;
		}[];
		return manifest.map((m) => ({ ...m, html: readFileSync(join(dist, `${m.name}.html`), "utf8") }));
	} finally {
		rmSync(tmp, { recursive: true, force: true });
	}
}

async function ensureEmails(channelId: string) {
	const shop = env("STOREFRONT_PUBLIC_URL").replace(/\/$/, "");
	const templates = buildTemplates(shop);
	const smtp: { name: string; value: string }[] = [
		{ name: "host", value: env("SMTP_HOST") },
		{ name: "port", value: env("SMTP_PORT", "587") },
		{ name: "use_tls", value: env("SMTP_USE_TLS", "true") },
		{ name: "use_ssl", value: env("SMTP_USE_SSL", "false") },
		{ name: "sender_name", value: env("EMAIL_SENDER_NAME", base.email.senderName) },
		{ name: "sender_address", value: env("EMAIL_SENDER_ADDRESS") },
	];
	if (process.env.SMTP_USERNAME !== undefined)
		smtp.push({ name: "username", value: process.env.SMTP_USERNAME });
	if (process.env.SMTP_PASSWORD) smtp.push({ name: "password", value: process.env.SMTP_PASSWORD });
	ok(
		(
			await gql(
				`mutation($id: ID!, $channel: ID, $input: PluginUpdateInput!) { pluginUpdate(id: $id, channelId: $channel, input: $input) { errors { field code message } } }`,
				{
					id: "mirumee.notifications.user_email",
					channel: channelId,
					input: {
						active: true,
						configuration: [
							...smtp,
							...templates.flatMap((t) => [
								{ name: t.templateField, value: t.html },
								{ name: t.subjectField, value: t.subject },
							]),
						],
					},
				},
			)
		).pluginUpdate,
		"pluginUpdate",
	);
	note(
		"e-mail plugin",
		"updated",
		`${templates.length} French templates (links to ${shop}), SMTP ${smtp[0].value}:${smtp[1].value}`,
	);
}

// --------------------------------------------------------------- base: fresh installation only

async function deactivateDefaultChannel() {
	const channel = (await gql(
		`query { channel(slug: "default-channel") { id isActive } orders(first: 1, channel: "default-channel") { totalCount } }`,
	)) as any;
	if (!channel.channel) return note("default-channel", "skipped", "not present");
	if (!channel.channel.isActive) return note("default-channel", "unchanged", "already inactive");
	if ((channel.orders?.totalCount ?? 0) > 0)
		throw new ProvisioningError(
			"default-channel has orders: this is not a fresh installation, refusing to deactivate it",
		);
	ok(
		(
			await gql(
				`mutation($id: ID!) { channelUpdate(id: $id, input: { isActive: false }) { errors { field code message } } }`,
				{ id: channel.channel.id },
			)
		).channelUpdate,
		"channelUpdate",
	);
	note("default-channel", "updated", "deactivated (fresh installation)");
}

// --------------------------------------------------- base: initial default of a merchant setting

async function ensureFreeDeliveryDefault() {
	const s = await studio();
	const state = await readDelivery(s);
	if (!state.settings)
		return note("national free delivery", "warning", "delivery settings unreadable: nothing written");
	if (state.settings.freeDelivery !== undefined)
		return note(
			"national free delivery",
			"kept",
			`merchant setting (${state.settings.freeDelivery.enabled ? `${state.settings.freeDelivery.threshold} XOF` : "off"})`,
		);
	const result = await s.delivery.saveFreeDelivery(
		s.session,
		base.freeDelivery.initialDefault,
		(await import("@studio/lib/delivery/service")).deliveryRevision(state.raw),
	);
	if (!result.ok) return note("national free delivery", "warning", result.message);
	note(
		"national free delivery",
		"created",
		`initial default ${base.freeDelivery.initialDefault.threshold} XOF (changeable in Studio › Ma vitrine › Livraison)`,
	);
}

async function runBase() {
	if (FRESH_INSTALL) await deactivateDefaultChannel();
	const channel = await ensureChannel();
	const warehouseId = (
		await gql(
			`query($s: [String!]) { warehouses(first: 1, filter: { slugs: $s }) { edges { node { id } } } }`,
			{ s: [base.warehouse.slug] },
		)
	).warehouses.edges[0].node.id;
	await ensureInitialMetadata(channel);
	const attributes = await ensureAttributes();
	await ensureProductTypes(attributes);
	await ensureGiftCard(channel.id, warehouseId);
	const groups = await ensureStaffGroups(channel.id);
	await ensureStorefrontApp();
	// Saleor tests the SMTP connection when the plugin is saved. Image builds only (throwaway Saleor).
	if (process.env.PROVISION_SKIP_EMAIL === "1")
		note("e-mail plugin", "skipped", "PROVISION_SKIP_EMAIL=1 (image build)");
	else await ensureEmails(channel.id);
	await ensureFreeDeliveryDefault();
	const paymentGroups = base.staffGroups
		.filter((g: { studioPaymentGroup?: boolean }) => g.studioPaymentGroup)
		.map((g: { name: string }) => groups[g.name]);
	console.log(`\nSTUDIO_CHANNEL=${CHANNEL}\nSTUDIO_PAYMENT_GROUP_IDS=${paymentGroups.join(",")}`);
}

// -------------------------------------------------------------------------------- demo data

async function runDemo() {
	const channel = await requireChannel();
	const s = await studio();
	const vitrine = await s.vitrineState.readVitrineState(s.session);
	if (vitrine.status !== "ok")
		throw new ProvisioningError(`« Ma vitrine » settings unreadable (${vitrine.status})`);
	const v = vitrine.data;

	// Payment details (fictional): only when no method was ever configured.
	if (!v.settlement.wave.phone && !v.settlement.orangeMoney.phone) {
		const fp = s.vitrineState.fingerprint(v.raw, s.vitrineState.SETTLEMENT_KEYS);
		// Same confirmation step as Studio's dialog: confirm exactly the previewed changes.
		const preview = await s.vitrine.previewSettlementChanges(s.session, { value: demo.settlement });
		const confirmedFields = "changes" in preview ? preview.changes.map((c) => c.field) : [];
		const result = await s.vitrine.saveSettlement(s.session, {
			fingerprint: fp,
			value: demo.settlement,
			confirmed: true,
			confirmedFields,
		});
		note(
			"payment details",
			result.ok ? "created" : "warning",
			result.ok ? "FICTIONAL demonstration accounts" : result.message,
		);
	} else note("payment details", "kept", "merchant setting");

	const refreshed = await s.vitrineState.readVitrineState(s.session);
	if (refreshed.status === "ok" && !refreshed.data.settlement.whatsapp) {
		const draft = s.vitrineState.contactDraft(refreshed.data.settings, refreshed.data.settlement);
		const fp = s.vitrineState.fingerprint(refreshed.data.raw, s.vitrineState.CONTACT_KEYS);
		const value = { ...draft, whatsapp: demo.contact.whatsapp };
		const result = await s.vitrine.saveContact(s.session, {
			fingerprint: fp,
			value,
			confirmed: true,
			confirmedWhatsapp: demo.contact.whatsapp.replace(/[^\d]/g, ""),
		});
		const retry =
			!result.ok && (result as { needsConfirmation?: boolean }).needsConfirmation
				? await s.vitrine.saveContact(s.session, {
						fingerprint: fp,
						value,
						confirmed: true,
						confirmedWhatsapp: (result as any).confirmWhatsapp ?? value.whatsapp,
					})
				: result;
		note("WhatsApp contact", retry.ok ? "created" : "warning", retry.ok ? "FICTIONAL number" : retry.message);
	} else note("WhatsApp contact", "kept", "merchant setting");

	// Delivery areas, then pickup — through Studio's own delivery operations.
	let state = await readDelivery(s);
	const isDemoArea = (name: string) => /\(démo/i.test(name);
	if (state.areas.every((a) => isDemoArea(a.name))) {
		for (const area of demo.deliveryAreas) {
			state = await readDelivery(s);
			if (state.areas.some((a) => a.name === area.name)) {
				note(`delivery area ${area.name}`, "kept");
				continue;
			}
			const result = await s.delivery.createArea(
				s.session,
				area,
				s.deliveryState.deliveryRevision(state.raw),
			);
			note(
				`delivery area ${area.name}`,
				result.ok ? "created" : "warning",
				result.ok
					? area.pricing === "quote"
						? "on request, inactive"
						: `${area.fee} XOF (fictional)`
					: `${result.message} ${JSON.stringify((result as any).fieldErrors ?? {})}`,
			);
		}
	} else note("delivery areas", "kept", "the merchant has her own areas: no demonstration area added");
	state = await readDelivery(s);
	if (state.settings && !state.settings.pickup.enabled && !state.settings.pickup.name) {
		const warehouse = state.warehouses[0];
		const result = await s.delivery.savePickup(
			s.session,
			{ ...demo.pickup, warehouseId: warehouse?.id ?? "" },
			s.deliveryState.deliveryRevision(state.raw),
		);
		note(
			"pickup",
			result.ok ? "created" : "warning",
			result.ok
				? "FICTIONAL address"
				: `${result.message} ${JSON.stringify((result as any).fieldErrors ?? {})}`,
		);
	} else note("pickup", "kept", "merchant setting");

	// Catalogue (fictional, no photographs) and customers.
	const categoryIds = new Map<string, string>();
	for (const category of demo.categories) {
		categoryIds.set(category.slug, await ensureCategory(category.slug, category.name));
		for (const child of category.children ?? [])
			categoryIds.set(
				child.slug,
				await ensureCategory(child.slug, child.name, categoryIds.get(category.slug)),
			);
	}
	const warehouseId =
		channel.warehouses.find((w) => w.slug === base.warehouse.slug)?.id ?? channel.warehouses[0]!.id;
	const attrs = new Map(
		edges<any>(
			(
				await gql(
					`query { attributes(first: 10, filter: { slugs: ["size", "color"] }) { edges { node { id slug choices(first: 100) { edges { node { id name slug } } } } } } }`,
				)
			).attributes,
		).map((a) => [a.slug, a]),
	);
	const valueSlug = (attr: string, name: string) =>
		edges<any>(attrs.get(attr).choices).find((c) => c.name.toLowerCase() === name.toLowerCase())?.slug;
	for (const p of demo.products) {
		const existing = (
			await gql(
				`query($s: String!) { product(slug: $s) { id channelListings { channel { id } } variants { id } } }`,
				{ s: p.slug },
			)
		).product;
		if (existing && existing.variants.length > 0) {
			note(`demo product ${p.slug}`, "kept");
			continue;
		}
		let productId = existing?.id as string | undefined;
		if (!productId) {
			const typeId = edges<any>(
				(
					await gql(
						`query($s: [String!]) { productTypes(first: 1, filter: { slugs: $s }) { edges { node { id } } } }`,
						{ s: [p.type] },
					)
				).productTypes,
			)[0].id;
			productId = ok(
				(
					await gql(
						`mutation($input: ProductCreateInput!) { productCreate(input: $input) { product { id } errors { field code message } } }`,
						{
							input: {
								name: p.name,
								slug: p.slug,
								productType: typeId,
								category: categoryIds.get(p.category),
								description: JSON.stringify({
									time: Date.now(),
									blocks: [{ type: "paragraph", data: { text: p.description } }],
									version: "2.24.3",
								}),
							},
						},
					)
				).productCreate,
				"productCreate",
			).product.id;
		}
		// The channel listing must exist before variants can be priced in that channel.
		if (!existing?.channelListings.some((l: { channel: { id: string } }) => l.channel.id === channel.id))
			ok(
				(
					await gql(
						`mutation($id: ID!, $input: ProductChannelListingUpdateInput!) { productChannelListingUpdate(id: $id, input: $input) { errors { field code message } } }`,
						{
							id: productId,
							input: {
								updateChannels: [
									{
										channelId: channel.id,
										isPublished: true,
										visibleInListings: true,
										isAvailableForPurchase: true,
									},
								],
							},
						},
					)
				).productChannelListingUpdate,
				"productChannelListingUpdate",
			);
		const combos: { size?: string; color?: string }[] = [];
		for (const color of p.colors ?? [undefined])
			for (const size of p.sizes ?? [undefined]) combos.push({ size, color });
		ok(
			(
				await gql(
					`mutation($id: ID!, $variants: [ProductVariantBulkCreateInput!]!) { productVariantBulkCreate(product: $id, variants: $variants) { errors { field code message } } }`,
					{
						id: productId,
						variants: combos.map((c, i) => ({
							sku: `${p.slug.toUpperCase()}-${i + 1}`,
							attributes: [
								...(c.size
									? [{ id: attrs.get("size").id, dropdown: { value: valueSlug("size", c.size) } }]
									: []),
								...(c.color
									? [{ id: attrs.get("color").id, swatch: { value: valueSlug("color", c.color) } }]
									: []),
							],
							trackInventory: true,
							stocks: [{ warehouse: warehouseId, quantity: p.stock }],
							channelListings: [{ channelId: channel.id, price: p.price }],
						})),
					},
				)
			).productVariantBulkCreate,
			"productVariantBulkCreate",
		);
		note(
			`demo product ${p.slug}`,
			existing ? "updated" : "created",
			`${combos.length} variants, ${p.price} XOF, stock ${p.stock} each (fictional)`,
		);
	}
	for (const c of demo.customers) {
		const exists = edges<any>(
			(
				await gql(
					`query($q: String!) { customers(first: 5, filter: { search: $q }) { edges { node { email } } } }`,
					{ q: c.email },
				)
			).customers,
		).some((u) => u.email === c.email);
		if (exists) {
			note(`demo customer ${c.email}`, "kept");
			continue;
		}
		ok(
			(
				await gql(
					`mutation($input: UserCreateInput!) { customerCreate(input: $input) { errors { field code message } } }`,
					{ input: { ...c, channel: CHANNEL, isActive: true } },
				)
			).customerCreate,
			"customerCreate",
		);
		note(`demo customer ${c.email}`, "created", "fictional, no password, no e-mail sent");
	}
}

// ------------------------------------------------------------------------------ verification

async function runVerify() {
	const problems: string[] = [];
	const check = (condition: unknown, what: string) => {
		console.log(`${condition ? "ok  " : "FAIL"}  ${what}`);
		if (!condition) problems.push(what);
	};
	const channel = await channelState();
	check(channel, `channel ${CHANNEL} exists`);
	if (!channel) return finish(problems);
	check(
		channel.isActive && channel.currencyCode === "XOF" && channel.defaultCountry.code === "SN",
		"active, XOF, Senegal",
	);
	for (const [k, v] of Object.entries(base.channel.orderSettings))
		check(channel.orderSettings[k] === v, `order setting ${k} = ${v}`);
	check(
		channel.paymentSettings.defaultTransactionFlowStrategy === "CHARGE",
		"transaction flow strategy CHARGE",
	);
	check(
		channel.warehouses.some((w) => w.slug === base.warehouse.slug),
		`warehouse ${base.warehouse.slug} attached`,
	);
	const tax = await taxConfigurationOf(channel.id);
	check(tax && tax.chargeTaxes === false, "no tax charged (demonstration; UNCONFIRMED for launch)");
	check(
		channel.metadata.some((m) => m.key === "murideen.stock.low_threshold"),
		"low-stock threshold set",
	);
	const attrs = edges<any>(
		(
			await gql(
				`query { attributes(first: 10, filter: { slugs: ["size", "color"] }) { edges { node { slug choices(first: 100) { edges { node { name } } } } } } }`,
			)
		).attributes,
	);
	for (const attr of base.attributes) {
		const names = new Set(
			edges<any>(attrs.find((a) => a.slug === attr.slug)?.choices).map((c) => c.name.toLowerCase()),
		);
		check(
			attr.values.every((v: { name: string }) => names.has(v.name.toLowerCase())),
			`attribute ${attr.slug}: ${attr.values.length} required values present`,
		);
	}
	const types = edges<any>(
		(
			await gql(
				`query($s: [String!]) { productTypes(first: 20, filter: { slugs: $s }) { edges { node { slug } } } }`,
				{ s: [...base.productTypes.map((t: { slug: string }) => t.slug), base.giftCard.productTypeSlug] },
			)
		).productTypes,
	);
	check(types.length === base.productTypes.length + 1, "product types present");
	const gift = (
		await gql(
			`query($s: String!, $c: String!) { product(slug: $s, channel: $c) { isAvailableForPurchase channel
		variants { name pricing { price { gross { amount } } } quantityAvailable } } }`,
			{ s: base.giftCard.productSlug, c: CHANNEL },
		)
	).product;
	check(gift, `gift card product listed in ${CHANNEL}`);
	if (gift) {
		const prices = new Set(gift.variants.map((v: any) => v.pricing?.price?.gross?.amount));
		check(
			base.giftCard.amounts.every((a: number) => prices.has(a)),
			`gift card amounts ${base.giftCard.amounts.join("/")} priced`,
		);
		check(gift.isAvailableForPurchase, "gift card purchasable");
	}
	const groups = edges<any>(
		(
			await gql(
				`query { permissionGroups(first: 50, filter: { search: "Studio —" }) { edges { node { name } } } }`,
			)
		).permissionGroups,
	);
	for (const g of base.staffGroups)
		check(
			groups.some((x) => x.name === g.name),
			`staff group ${g.name}`,
		);
	const appName = `MURIDEEN storefront (${CHANNEL})`;
	const app = edges<any>(
		(
			await gql(
				`query($q: String!) { apps(first: 20, filter: { search: $q }) { edges { node { name isActive permissions { code } webhooks { name isActive targetUrl } } } } }`,
				{ q: appName },
			)
		).apps,
	).find((a) => a.name === appName);
	check(app?.isActive, `app "${appName}" active`);
	check(
		app &&
			base.storefrontApp.permissions.every((p: string) =>
				app.permissions.some((x: { code: string }) => x.code === p),
			),
		"app permissions",
	);
	const shop = (process.env.WEBHOOK_BASE_URL || process.env.STOREFRONT_PUBLIC_URL)?.replace(/\/$/, "");
	for (const name of [`Storefront revalidate (${CHANNEL})`, `Delivery areas filter (${CHANNEL})`]) {
		const hook = app?.webhooks.find((w: { name: string }) => w.name === name);
		check(
			hook?.isActive && (!shop || hook.targetUrl.startsWith(shop)),
			`webhook ${name} active${shop ? ` → ${shop}` : ""}`,
		);
	}
	const plugin = (
		await gql(
			`query { plugin(id: "mirumee.notifications.user_email") { channelConfigurations { channel { slug } active configuration { name value } } } }`,
		)
	).plugin;
	const cfg = plugin?.channelConfigurations.find((c: any) => c.channel.slug === CHANNEL);
	check(cfg?.active, "e-mail plugin active on the channel");
	const value = (name: string) => cfg?.configuration.find((c: any) => c.name === name)?.value;
	check(value("sender_address") && value("host"), "e-mail sender and SMTP host set");
	for (const field of [
		"order_confirmation",
		"order_confirmed",
		"order_payment_confirmation",
		"order_fulfillment_confirmation",
		"order_fulfillment_update",
		"order_canceled",
		"order_refund_confirmation",
		"send_gift_card",
		"account_confirmation",
		"account_password_reset",
		"account_change_email_request",
		"account_change_email_confirm",
		"account_delete",
		"account_set_customer_password",
	])
		check(
			value(`${field}_subject`) &&
				!/^Order|^Your|^Account/i.test(value(`${field}_subject`)) &&
				/MURIDEEN|murideen/.test(value(field) ?? ""),
			`French template and subject ${field}`,
		);
	const promos = edges<any>(
		(
			await gql(
				`query { promotions(first: 100) { edges { node { name endDate rules { channels { slug } } } } } }`,
			)
		).promotions,
	).filter(
		(p) =>
			p.rules.some((r: any) => r.channels?.some((c: any) => c.slug === CHANNEL)) &&
			(!p.endDate || new Date(p.endDate) > new Date()),
	);
	check(
		promos.length === 0,
		`no active promotion on ${CHANNEL}${promos.length ? ` (found: ${promos.map((p) => p.name).join(", ")})` : ""}`,
	);
	const vouchers = (
		await gql(`query($c: String!) { vouchers(first: 1, channel: $c) { totalCount } }`, { c: CHANNEL })
	).vouchers;
	check((vouchers?.totalCount ?? 0) === 0, `no voucher on ${CHANNEL}`);
	// No setting or template may still point at another environment (Azure, local, sslip.io).
	const foreign = (text: string) => {
		const own = [process.env.STOREFRONT_PUBLIC_URL, API_URL].filter(Boolean).map((u) => new URL(u!).host);
		return [...text.matchAll(/https?:\/\/([a-z0-9.-]+(?::\d+)?)/gi)]
			.map((m) => m[1]!)
			.filter(
				(host) =>
					!own.includes(host) && /localhost|sslip\.io|host\.docker\.internal|azure|127\.0\.0\.1/i.test(host),
			);
	};
	const strays = channel.metadata.flatMap((m) => foreign(m.value).map((h) => `${m.key} → ${h}`));
	check(
		strays.length === 0,
		`channel settings reference only this environment${strays.length ? ` (${strays.join("; ")})` : ""}`,
	);
	const templateStrays = (cfg?.configuration ?? []).flatMap((c: any) =>
		c.value ? foreign(String(c.value)).map((h) => `${c.name} → ${h}`) : [],
	);
	check(
		templateStrays.length === 0,
		`e-mail templates link only to this environment${templateStrays.length ? ` (${[...new Set(templateStrays)].slice(0, 3).join("; ")}…)` : ""}`,
	);
	const s = await studio();
	const delivery = await readDelivery(s);
	check(delivery.settings, "delivery settings readable by Studio");
	console.log(
		`info  delivery areas: ${delivery.areas.length}; pickup: ${delivery.settings?.pickup.enabled ? "on" : "off"}; national free delivery: ${delivery.settings?.freeDelivery ? (delivery.settings.freeDelivery.enabled ? `${delivery.settings.freeDelivery.threshold} XOF` : "off") : "never configured"}`,
	);
	finish(problems);
}

function finish(problems: string[]) {
	console.log(problems.length ? `\n${problems.length} problem(s).` : "\nConfiguration complete.");
	process.exit(problems.length ? 1 : 0);
}

/**
 * After a migration (Azure → Netcup): the channel settings written by « Ma vitrine » can hold
 * absolute media URLs (uploaded banner and About images). REWRITE_ORIGINS lists
 * "old=>new" origin pairs, comma-separated; every public and private metadata value of the
 * channel is rewritten. Media files themselves are stored by relative path and need nothing.
 */
async function runRewriteUrls() {
	const pairs = env("REWRITE_ORIGINS")
		.split(",")
		.map((pair) => pair.split("=>").map((x) => x.trim().replace(/\/$/, "")) as [string, string]);
	for (const [from, to] of pairs)
		if (!/^https?:\/\/[^/]+$/.test(from) || !/^https:\/\/[^/]+$/.test(to))
			throw new ProvisioningError(`invalid origin pair ${from} => ${to}`);
	const data = (
		await gql(
			`query($s: String!) { channel(slug: $s) { id metadata { key value } privateMetadata { key value } } }`,
			{ s: CHANNEL },
		)
	).channel;
	if (!data) throw new ProvisioningError(`channel ${CHANNEL} not found`);
	for (const [field, mutation] of [
		["metadata", "updateMetadata"],
		["privateMetadata", "updatePrivateMetadata"],
	] as const) {
		const changed = (data[field] as { key: string; value: string }[])
			.map((m) => ({
				key: m.key,
				value: pairs.reduce((v, [from, to]) => v.split(from).join(to), m.value),
				before: m.value,
			}))
			.filter((m) => m.value !== m.before);
		if (changed.length)
			ok(
				(
					await gql(
						`mutation($id: ID!, $input: [MetadataInput!]!) { ${mutation}(id: $id, input: $input) { errors { field code message } } }`,
						{ id: data.id, input: changed.map(({ key, value }) => ({ key, value })) },
					)
				)[mutation],
				mutation,
			);
		note(
			`${field} URLs`,
			changed.length ? "updated" : "unchanged",
			changed.length ? changed.map((c) => c.key).join(", ") : undefined,
		);
	}
}

/** The temporary provisioning app (created by deploy/scripts/provision.sh) removes itself. */
async function deleteProvisioningApp() {
	const me = (await gql(`query { app { id name } }`)).app as { id: string; name: string } | null;
	if (!me || !/provisioning/i.test(me.name))
		return note("provisioning app", "warning", "not a provisioning app token: kept");
	const staff = await staffClient();
	if (!staff)
		return note(
			"provisioning app",
			"warning",
			"cannot delete it without the staff sign-in: delete it in the Dashboard",
		);
	ok(
		(
			await staff(`mutation($id: ID!) { appDelete(id: $id) { errors { field code message } } }`, {
				id: me.id,
			})
		).appDelete,
		"appDelete",
	);
	note("provisioning app", "updated", `"${me.name}" deleted (its token no longer works)`);
}

// ------------------------------------------------------------------------------------- main

try {
	if (command === "base") await runBase();
	else if (command === "demo") await runDemo();
	else if (command === "verify") await runVerify();
	else if (command === "rewrite-urls") await runRewriteUrls();
	else throw new ProvisioningError(`unknown command "${command}" (base | demo | verify | rewrite-urls)`);
	if (process.env.PROVISION_DELETE_APP === "1") await deleteProvisioningApp();
	const warnings = report.filter((r) => r.result === "warning");
	console.log(
		`\n${report.length} items, ${report.filter((r) => r.result === "created" || r.result === "updated").length} changed, ${warnings.length} warning(s).`,
	);
	process.exit(warnings.length ? 2 : 0);
} catch (error) {
	console.error(`\nERROR: ${error instanceof Error ? error.message : String(error)}`);
	process.exit(1);
}
