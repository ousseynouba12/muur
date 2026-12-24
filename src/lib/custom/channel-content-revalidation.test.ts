import { describe, expect, it } from "vitest";
import {
	channelContentPaths,
	channelContentTagEntries,
	channelWarmUrls,
	extractChannelSlugFromWebhookPayload,
} from "./channel-content-revalidation";

describe("CHANNEL_METADATA_UPDATED → that channel's storefront content only", () => {
	it("reads the channel slug from the subscription payload", () => {
		expect(extractChannelSlugFromWebhookPayload({ channel: { slug: "studio-test" } })).toBe("studio-test");
		expect(extractChannelSlugFromWebhookPayload({ channel: { slug: "../x" } })).toBeNull();
		expect(extractChannelSlugFromWebhookPayload({})).toBeNull();
		expect(extractChannelSlugFromWebhookPayload(null)).toBeNull();
	});

	it("builds the content tags of that channel, never another channel's", () => {
		const tags = channelContentTagEntries("studio-test").map((entry) => entry.tag);
		expect(tags.length).toBeGreaterThan(0);
		expect(tags.every((tag) => tag.startsWith("storefront-content:studio-test:"))).toBe(true);
		expect(
			channelWarmUrls("studio-test", "https://shop.example").every((url) =>
				url.startsWith("https://shop.example/"),
			),
		).toBe(true);
		expect(channelWarmUrls("studio-test", undefined)).toEqual([]);
		expect(channelContentPaths("studio-test").every((path) => /^\/[a-z-]+\/studio-test$/.test(path))).toBe(
			true,
		);
	});
});
