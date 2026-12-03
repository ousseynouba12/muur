import "server-only";

import type { TypedDocumentString } from "@studio/gql/graphql";
import { getStudioEnv } from "@studio/lib/env";
import { saleorRequest, type SaleorRequestOptions, type SaleorResult } from "./transport";

export type { SaleorError, SaleorErrorKind, SaleorResult } from "./transport";

/** Server-only Saleor call against the configured API. Never cached. */
export function saleor<TResult, TVariables>(
	document: TypedDocumentString<TResult, TVariables>,
	options: Omit<SaleorRequestOptions<TVariables>, "apiUrl"> = {},
): Promise<SaleorResult<TResult>> {
	return saleorRequest(document, { ...options, apiUrl: getStudioEnv().saleorApiUrl });
}
