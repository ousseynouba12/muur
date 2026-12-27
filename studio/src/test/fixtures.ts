import type { StaffUserFragment } from "@studio/gql/graphql";
import type { StudioEnv } from "@studio/lib/env";

/** Unsigned JWT with the given claims (tests only — Saleor verifies real signatures). */
export function fakeJwt(claims: Record<string, unknown>): string {
	const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
	return `${encode({ alg: "RS256", typ: "JWT" })}.${encode(claims)}.signature`;
}

export const testEnv: StudioEnv = {
	saleorApiUrl: "http://saleor.test/graphql/",
	channel: "boutique",
	ownerUserIds: new Set(["VXNlcjox"]),
	paymentGroupIds: new Set(["R3JvdXA6Mg=="]),
	sessionMaxSeconds: 12 * 3600,
	storefrontUrl: null,
	secureCookies: false,
	sessionSecret: "test-secret-0123456789-abcdefghijklmnop",
	refundsEnabled: true,
	statisticsEnabled: true,
	timeZone: "Africa/Dakar",
	isProduction: false,
};

export function staffUser(overrides: Partial<StaffUserFragment> = {}): StaffUserFragment {
	return {
		id: "VXNlcjoy",
		email: "equipe@example.com",
		firstName: "Awa",
		lastName: "Diop",
		isStaff: true,
		isActive: true,
		restrictedAccessToChannels: false,
		userPermissions: [{ code: "MANAGE_ORDERS" }],
		permissionGroups: [{ id: "R3JvdXA6MQ==", name: "Préparation" }],
		accessibleChannels: [{ slug: "boutique" }],
		...overrides,
	};
}

/** fetch stub answering one GraphQL payload (records the request). */
export function graphqlFetch(payload: unknown, status = 200) {
	const calls: { url: string; init: RequestInit }[] = [];
	const impl = (async (url: string | URL | Request, init?: RequestInit) => {
		calls.push({ url: String(url), init: init ?? {} });
		return new Response(JSON.stringify(payload), { status, headers: { "Content-Type": "application/json" } });
	}) as typeof fetch;
	return { impl, calls };
}
