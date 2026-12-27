/**
 * Opt-in compatibility check for Saleor's deprecated `externalNotificationTrigger`, which Studio
 * still uses for three e-mails Saleor has no native event for (« Paiement reçu » after a partial
 * payment, « Prête au retrait », and « Renvoyer » in « Notifications de la cliente »). Run it on
 * every Saleor upgrade, against the instance to upgrade:
 *
 *   STUDIO_IT_TRIGGER=1 SALEOR_API_URL=http://localhost:8000/graphql/ pnpm --filter @murideen/studio test
 *
 * No data changes and nothing is sent: the schema is read, then the mutation is called without
 * credentials on an order that does not exist — Saleor must refuse it for lack of permission,
 * which proves the field still exists and is still resolved (a removed field fails validation).
 * `pnpm generate` also fails if the field disappears: it validates Studio's queries against the
 * live schema.
 */
import { describe, expect, it } from "vitest";
import { StudioOrderNotifyDocument } from "@studio/gql/graphql";

const enabled = process.env.STUDIO_IT_TRIGGER === "1";
const apiUrl = process.env.SALEOR_API_URL ?? "http://localhost:8000/graphql/";
const MISSING_ORDER_ID = Buffer.from("Order:00000000-0000-0000-0000-000000000000").toString("base64");

async function post(query: string, variables: Record<string, unknown> = {}) {
	const response = await fetch(apiUrl, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ query, variables }),
	});
	return (await response.json()) as {
		data?: Record<string, unknown> | null;
		errors?: { message: string; extensions?: { exception?: { code?: string } } }[];
	};
}

describe.skipIf(!enabled)("externalNotificationTrigger compatibility (opt-in)", () => {
	it("still exists with the arguments Studio sends", async () => {
		const result = await post(`{
			__type(name: "Mutation") { fields(includeDeprecated: true) { name args { name } } }
			input: __type(name: "ExternalNotificationTriggerInput") { inputFields { name } }
		}`);
		const mutation = (
			result.data?.__type as { fields: { name: string; args: { name: string }[] }[] }
		).fields.find((field) => field.name === "externalNotificationTrigger");
		expect(
			mutation,
			"externalNotificationTrigger was removed: see EMAILS.md « Saleor upgrades »",
		).toBeDefined();
		expect(mutation!.args.map((arg) => arg.name)).toEqual(
			expect.arrayContaining(["channel", "pluginId", "input"]),
		);
		const fields = (result.data?.input as { inputFields: { name: string }[] }).inputFields.map((f) => f.name);
		expect(fields).toEqual(expect.arrayContaining(["ids", "externalEventType", "extraPayload"]));
	});

	it("is still resolved: refused for lack of permission, not rejected as unknown", async () => {
		const result = await post(StudioOrderNotifyDocument.toString(), {
			channel: process.env.STUDIO_CHANNEL ?? "studio-test",
			orderId: MISSING_ORDER_ID,
			type: "order_fulfillment_update",
			extra: JSON.stringify({ compatibility_check: "1" }),
		});
		const messages = (result.errors ?? []).map((error) => error.message).join(" | ");
		expect(messages).not.toMatch(/Cannot query field|Unknown argument|Unknown type/);
		expect(result.errors?.some((error) => error.extensions?.exception?.code === "PermissionDenied")).toBe(
			true,
		);
	});
});
