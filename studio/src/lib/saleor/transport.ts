/**
 * Minimal Saleor GraphQL transport: always uncached, per-call credentials, normalized
 * errors. Never logs or returns tokens. Used by the request proxy (token refresh) and,
 * through `client.ts`, by server code.
 */
import type { TypedDocumentString } from "@studio/gql/graphql";

export type SaleorErrorKind = "network" | "http" | "graphql" | "unauthenticated" | "forbidden";

export type SaleorError = { kind: SaleorErrorKind; message: string; status?: number };

export type SaleorResult<T> = { ok: true; data: T } | { ok: false; error: SaleorError };

export type SaleorRequestOptions<TVariables> = {
	apiUrl: string;
	variables?: TVariables;
	/** Staff access token (or a dedicated app token for the few documented exceptions). */
	token?: string | null;
	/** Real client IP, forwarded so Saleor's login throttling applies per visitor. */
	clientIp?: string | null;
	timeoutMs?: number;
	fetchImpl?: typeof fetch;
	/**
	 * Files sent as a GraphQL multipart request (Saleor's upload format): each entry fills
	 * the variable it names with the file part. Without it, the request is plain JSON.
	 */
	uploads?: Record<string, { file: Blob; filename: string }>;
};

const AUTH_ERROR_CODES = new Set([
	"ExpiredSignatureError",
	"InvalidTokenError",
	"JSONWebTokenError",
	"DecodeError",
]);

type GraphQLErrorPayload = {
	message?: string;
	extensions?: { exception?: { code?: string }; code?: string };
};

function classifyGraphQLErrors(errors: GraphQLErrorPayload[]): SaleorError {
	const codes = errors.map((error) => error.extensions?.exception?.code ?? error.extensions?.code ?? "");
	if (codes.some((code) => AUTH_ERROR_CODES.has(code))) {
		return { kind: "unauthenticated", message: "Session invalid or expired." };
	}
	if (codes.includes("PermissionDenied")) {
		return { kind: "forbidden", message: "Permission denied by Saleor." };
	}
	return { kind: "graphql", message: errors[0]?.message?.slice(0, 300) ?? "GraphQL error." };
}

export async function saleorRequest<TResult, TVariables>(
	document: TypedDocumentString<TResult, TVariables>,
	options: SaleorRequestOptions<TVariables>,
): Promise<SaleorResult<TResult>> {
	const headers: Record<string, string> = { Accept: "application/json" };
	if (options.token) headers.Authorization = `Bearer ${options.token}`;
	if (options.clientIp) headers["X-Forwarded-For"] = options.clientIp;

	const query = document.toString();
	const variables = (options.variables ?? {}) as Record<string, unknown>;
	let body: string | FormData;
	const uploads = Object.entries(options.uploads ?? {});
	if (uploads.length > 0) {
		// https://github.com/jaydenseric/graphql-multipart-request-spec — the browser-style
		// boundary is set by fetch itself, so no Content-Type header here.
		const form = new FormData();
		form.append(
			"operations",
			JSON.stringify({
				query,
				variables: { ...variables, ...Object.fromEntries(uploads.map(([name]) => [name, null])) },
			}),
		);
		form.append(
			"map",
			JSON.stringify(
				Object.fromEntries(uploads.map(([name], index) => [String(index), [`variables.${name}`]])),
			),
		);
		uploads.forEach(([, upload], index) => form.append(String(index), upload.file, upload.filename));
		body = form;
	} else {
		headers["Content-Type"] = "application/json";
		body = JSON.stringify({ query, variables });
	}

	let response: Response;
	try {
		response = await (options.fetchImpl ?? fetch)(options.apiUrl, {
			method: "POST",
			headers,
			body,
			cache: "no-store",
			signal: AbortSignal.timeout(options.timeoutMs ?? (uploads.length > 0 ? 60_000 : 15_000)),
		});
	} catch (error) {
		const timedOut = error instanceof Error && error.name === "TimeoutError";
		return {
			ok: false,
			error: { kind: "network", message: timedOut ? "Saleor timed out." : "Saleor unreachable." },
		};
	}

	let payload: { data?: TResult | null; errors?: GraphQLErrorPayload[] };
	try {
		payload = (await response.json()) as typeof payload;
	} catch {
		return {
			ok: false,
			error: { kind: "http", status: response.status, message: `HTTP ${response.status}` },
		};
	}

	if (payload.errors?.length) return { ok: false, error: classifyGraphQLErrors(payload.errors) };
	if (!response.ok || !payload.data) {
		return {
			ok: false,
			error: { kind: "http", status: response.status, message: `HTTP ${response.status}` },
		};
	}
	return { ok: true, data: payload.data };
}
