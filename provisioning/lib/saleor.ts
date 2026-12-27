/**
 * Minimal Saleor GraphQL client for provisioning (app token from `manage.py create_app`).
 * Every mutation result is checked: a non-empty `errors` list stops the run.
 */
export class ProvisioningError extends Error {}

export type Gql = <T = any>(query: string, variables?: Record<string, unknown>) => Promise<T>;

export function createClient(apiUrl: string, token: string): Gql {
	return async (query, variables = {}) => {
		const response = await fetch(apiUrl, {
			method: "POST",
			headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
			body: JSON.stringify({ query, variables }),
			signal: AbortSignal.timeout(60_000),
		});
		const text = await response.text();
		let body: { data?: any; errors?: { message: string }[] };
		try {
			body = JSON.parse(text);
		} catch {
			throw new ProvisioningError(`Saleor answered ${response.status} without JSON: ${text.slice(0, 200)}`);
		}
		if (body.errors?.length) throw new ProvisioningError(body.errors.map((e) => e.message).join(" | "));
		return body.data;
	};
}

/** Throws when a mutation payload carries `errors` (Saleor's field errors). */
export function ok<
	T extends { errors?: { field?: string | null; message?: string | null; code?: string }[] },
>(payload: T | null | undefined, what: string): T {
	if (!payload) throw new ProvisioningError(`${what}: empty answer`);
	if (payload.errors?.length)
		throw new ProvisioningError(
			`${what}: ${payload.errors.map((e) => `${e.field ?? ""} ${e.code ?? ""} ${e.message ?? ""}`.trim()).join("; ")}`,
		);
	return payload;
}
