import { getStorefrontLocaleSlugs, resolveLocaleFromSlug } from "@/config/locale";
import { buildTag, CACHE_PROFILES } from "@/lib/saleor";

/**
 * CHANNEL_METADATA_UPDATED → the storefront content of **that channel only** (« Ma vitrine »
 * settings live in the channel's public metadata and are read under the
 * `storefront-content:{channel}:{locale}` tag). Other channels keep their cache.
 *
 * `channel.slug` comes from the webhook subscription payload; anything that is not a plain
 * slug yields no tag (the global `channels` tag is still busted by the caller).
 */
export function extractChannelSlugFromWebhookPayload(payload: unknown): string | null {
	const channel = (payload as { channel?: { slug?: unknown } } | null)?.channel;
	const slug = channel && typeof channel === "object" ? channel.slug : null;
	return typeof slug === "string" && /^[a-z0-9-]{1,100}$/.test(slug) ? slug : null;
}

export function channelContentTagEntries(channel: string): { tag: string; profile: "menus" }[] {
	const profile = CACHE_PROFILES.storefrontContent;
	return [...new Set(getStorefrontLocaleSlugs().map((slug) => resolveLocaleFromSlug(slug).bcp47))].map(
		(locale) => ({ tag: buildTag(profile, { channel, locale }), profile: profile.cacheProfile }),
	);
}

/**
 * The channel's storefront route trees (`/{locale}/{channel}`, every page below it): its
 * pre-rendered shells contain the announcement bar, banner, footer contact and About page.
 */
export function channelContentPaths(channel: string): string[] {
	return [...new Set(getStorefrontLocaleSlugs())].map((locale) => `/${locale}/${channel}`);
}

/**
 * Pages to visit right after the refresh so the first customer gets the new version: the
 * pre-rendered shell is regenerated on the visit that follows an invalidation.
 */
export function channelWarmUrls(
	channel: string,
	base: string | undefined,
	{ homeOnly = false } = {},
): string[] {
	if (!base) return [];
	try {
		const origin = new URL(base);
		return channelContentPaths(channel).flatMap((path) =>
			homeOnly
				? [new URL(path, origin).toString()]
				: [new URL(path, origin).toString(), new URL(`${path}/a-propos`, origin).toString()],
		);
	} catch {
		return [];
	}
}

/** Visit the URLs once the response is sent (`after()`), so no customer waits or sees the old version. */
export async function warm(urls: readonly string[]): Promise<void> {
	if (urls.length === 0) return;
	await new Promise((resolve) => setTimeout(resolve, 300));
	for (let round = 0; round < 2; round++)
		await Promise.all(
			urls.map((url) =>
				fetch(url, { cache: "no-store" })
					.then((r) => r.text())
					.catch(() => null),
			),
		);
}
