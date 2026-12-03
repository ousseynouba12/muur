import { NextRequest } from "next/server";
import { isStorefrontLocaleSlug } from "@/config/locale";
import { getStorefrontChannelSlugs } from "@/lib/channel-slugs";
import { getFavoriteProductsLive } from "@/lib/custom/storefront-merch";
import { FAVORITES_MAX } from "@/lib/favorites/store";
import { toProductCardData } from "@/lib/listing/providers/saleor/to-card";

const SLUG_PATTERN = /^[\p{L}\p{N}][\p{L}\p{N}_-]{0,254}$/u;

/**
 * Device-local favourites → live product cards (BFF; no client-side Saleor GraphQL).
 * `GET /api/favorites?locale=fr&channel=…&slugs=a,b,c`. Slugs that Saleor no longer
 * exposes in the channel come back in `missing`. `private, no-store`.
 */
export async function GET(request: NextRequest) {
	const url = request.nextUrl;
	const locale = url.searchParams.get("locale") ?? "";
	const channel = url.searchParams.get("channel") ?? "";
	const slugs = (url.searchParams.get("slugs") ?? "")
		.split(",")
		.map((slug) => slug.trim())
		.filter((slug) => SLUG_PATTERN.test(slug))
		.slice(0, FAVORITES_MAX);

	if (!isStorefrontLocaleSlug(locale)) {
		return Response.json({ error: "Invalid locale" }, { status: 400 });
	}
	const channels = await getStorefrontChannelSlugs();
	if (!channels.includes(channel)) {
		return Response.json({ error: "Invalid channel" }, { status: 400 });
	}

	const result = await getFavoriteProductsLive(channel, locale, slugs, FAVORITES_MAX);
	if (!result) {
		return Response.json(
			{ error: "Unavailable" },
			{ status: 502, headers: { "Cache-Control": "private, no-store" } },
		);
	}

	return Response.json(
		{
			products: result.products.map((product) => toProductCardData(product, locale, channel)),
			missing: result.missing,
		},
		{ headers: { "Cache-Control": "private, no-store" } },
	);
}
