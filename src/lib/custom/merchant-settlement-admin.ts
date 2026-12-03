import "server-only";

import {
	MerchantSettlementSettingsAdminDocument,
	MerchantSettlementSettingsUpdateDocument,
} from "@/gql/graphql";
import { buildTag, CACHE_PROFILES, liveQuery, mutate, revalidateTags } from "@/lib/saleor";
import {
	SETTLEMENT_AUDIT_MAX_ENTRIES,
	SETTLEMENT_AUDIT_METADATA_KEY,
	SETTLEMENT_METADATA_KEY_LIST,
	diffSettlementSettings,
	parseMerchantSettlementMetadata,
	toSettlementMetadataInput,
	validateMerchantSettlementInput,
	type MerchantSettlementInput,
	type MerchantSettlementSettings,
	type SettlementAuditEntry,
	type SettlementFieldError,
} from "@/lib/merchant-settings/settlement";

/**
 * Write path for MURIDEEN Studio → "Ma vitrine → Contact et règlement".
 *
 * Lives in src/lib/custom (Paper's data-layer home for fork loaders). NOT exposed by this storefront (no route, no server action). Studio's own server
 * calls it after authenticating the merchant user and checking their role; the
 * storefront only ever reads. Requirements:
 * - `SALEOR_SETTINGS_APP_TOKEN`: server-only token of a dedicated Saleor App holding
 *   `MANAGE_CHANNELS` (required by Saleor to edit channel metadata). Never `NEXT_PUBLIC_*`.
 * - Every write is validated + normalized here (never trust the form), and appended to a
 *   capped change log in channel **private** metadata (who, when, which fields).
 */

export type UpdateSettlementSettingsResult =
	| { ok: true; settings: MerchantSettlementSettings; changed: string[] }
	| { ok: false; reason: "invalid"; errors: Partial<Record<string, SettlementFieldError>> }
	| { ok: false; reason: "not_configured" | "unknown_channel" | "saleor_error"; message: string };

function parseAudit(raw: string | undefined): SettlementAuditEntry[] {
	if (!raw) return [];
	try {
		const parsed: unknown = JSON.parse(raw);
		return Array.isArray(parsed) ? (parsed as SettlementAuditEntry[]) : [];
	} catch {
		return [];
	}
}

export async function updateMerchantSettlementSettings({
	channel,
	input,
	actor,
}: {
	channel: string;
	input: MerchantSettlementInput;
	/** Authenticated Studio user (id or e-mail) — recorded in the change log. */
	actor: string;
}): Promise<UpdateSettlementSettingsResult> {
	const token = process.env.SALEOR_SETTINGS_APP_TOKEN;
	if (!token) {
		return { ok: false, reason: "not_configured", message: "SALEOR_SETTINGS_APP_TOKEN is not set" };
	}
	const who = actor.trim().slice(0, 200);
	if (!who) {
		return { ok: false, reason: "not_configured", message: "An authenticated actor is required" };
	}

	const validated = validateMerchantSettlementInput(input);
	if (!validated.ok) {
		return { ok: false, reason: "invalid", errors: validated.errors };
	}

	const headers = { Authorization: `Bearer ${token}` };
	const current = await liveQuery(MerchantSettlementSettingsAdminDocument, {
		variables: {
			channel,
			keys: [...SETTLEMENT_METADATA_KEY_LIST],
			auditKeys: [SETTLEMENT_AUDIT_METADATA_KEY],
		},
		headers,
	});
	if (!current.ok) {
		return { ok: false, reason: "saleor_error", message: current.error.message };
	}
	const channelNode = current.data.channel;
	if (!channelNode) {
		return { ok: false, reason: "unknown_channel", message: `Channel "${channel}" not found` };
	}

	const before = parseMerchantSettlementMetadata(channelNode.metafields as Record<string, string> | null);
	const changed = diffSettlementSettings(before, validated.value);
	if (changed.length === 0) {
		return { ok: true, settings: validated.value, changed };
	}

	const audit = [
		...parseAudit(
			(channelNode.privateMetafields as Record<string, string> | null)?.[SETTLEMENT_AUDIT_METADATA_KEY],
		),
		{ at: new Date().toISOString(), actor: who, changed } satisfies SettlementAuditEntry,
	].slice(-SETTLEMENT_AUDIT_MAX_ENTRIES);

	const written = await mutate(MerchantSettlementSettingsUpdateDocument, {
		variables: {
			id: channelNode.id,
			input: toSettlementMetadataInput(validated.value),
			audit: [{ key: SETTLEMENT_AUDIT_METADATA_KEY, value: JSON.stringify(audit) }],
		},
		headers,
	});
	if (!written.ok) {
		return { ok: false, reason: "saleor_error", message: written.error.message };
	}
	const errors = [
		...(written.data.updateMetadata?.errors ?? []),
		...(written.data.updatePrivateMetadata?.errors ?? []),
	];
	if (errors.length > 0) {
		return { ok: false, reason: "saleor_error", message: errors[0]?.message ?? "Saleor rejected the update" };
	}

	// Same-app caller: refresh immediately. A separate Studio app relies on Saleor's
	// CHANNEL_METADATA_UPDATED webhook → /api/revalidate (busts the same `channels` tag).
	try {
		await revalidateTags([
			{ tag: buildTag(CACHE_PROFILES.channels), profile: CACHE_PROFILES.channels.cacheProfile },
		]);
	} catch {
		// Outside a Next.js request scope — the webhook path covers it.
	}

	return { ok: true, settings: validated.value, changed };
}
