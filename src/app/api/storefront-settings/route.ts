import { NextRequest } from "next/server";
import { getDefaultLocaleSlug } from "@/config/locale";
import { getStorefrontChannelSlugs } from "@/lib/channel-slugs";
import { getStorefrontContent } from "@/lib/content/server";

/**
 * « Ma vitrine » refresh check (MURIDEEN Studio). Returns the settings revision the storefront
 * currently serves for a channel — read from the same cached content the pages render — so
 * Studio can tell « enregistré dans Saleor » apart from « visible sur la boutique ».
 *
 * Public and read-only: the revision is a random id already in the channel's public metadata.
 * It never writes, never busts a cache, and only answers for this storefront's channels.
 */
export async function GET(request: NextRequest) {
	const channel = request.nextUrl.searchParams.get("channel") ?? "";
	if (!/^[a-z0-9-]{1,100}$/.test(channel) || !(await getStorefrontChannelSlugs()).includes(channel)) {
		return Response.json(
			{ error: "Unknown channel" },
			{ status: 404, headers: { "Cache-Control": "no-store" } },
		);
	}
	// Same arguments as the pages, so this reads the very cache entry they render from.
	const content = await getStorefrontContent(channel, getDefaultLocaleSlug());
	return Response.json(
		{ revision: content.settingsRevision ?? null },
		{ headers: { "Cache-Control": "no-store" } },
	);
}
