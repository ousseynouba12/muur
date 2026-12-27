/**
 * Studio GraphQL types (admin operations), generated from the Saleor schema.
 * `src/gql/` is generated — never edit it. Runs before `typecheck` and `build`.
 */
import { loadEnvConfig } from "@next/env";
import type { CodegenConfig } from "@graphql-codegen/cli";

loadEnvConfig(__dirname);

// SALEOR_SCHEMA_FILE: offline generation from the pinned schema snapshot (CI and image builds).
const schema = process.env.SALEOR_SCHEMA_FILE || process.env.SALEOR_API_URL;
if (!schema) {
	console.error("Set SALEOR_API_URL (see studio/.env.example) before generating GraphQL types.");
	process.exit(1);
}

const config: CodegenConfig = {
	overwrite: true,
	schema,
	documents: "src/graphql/**/*.graphql",
	generates: {
		"src/gql/": {
			preset: "client",
			plugins: [],
			config: {
				documentMode: "string",
				useTypeImports: true,
				enumsAsTypes: true,
				strictScalars: true,
				scalars: {
					Date: "string",
					DateTime: "string",
					Day: "number",
					Decimal: "number",
					GenericScalar: "unknown",
					JSON: "unknown",
					JSONString: "string",
					Metadata: "Record<string, string>",
					Hour: "number",
					Minute: "number",
					PositiveInt: "number",
					PositiveDecimal: "number",
					UUID: "string",
					Upload: "unknown",
					WeightScalar: "unknown",
					_Any: "unknown",
				},
			},
			presetConfig: { fragmentMasking: false },
		},
	},
};

export default config;
