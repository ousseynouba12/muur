import { describe, expect, it } from "vitest";
import { STOREFRONT_PAGE_TYPES, STOREFRONT_POLICY_PAGE_SLUG } from "@/lib/content/constants";
import { buildConfiguratorSeedModels } from "@/lib/content/configurator-seed";
import { defaultStorefrontContent } from "@/lib/content/defaults";

describe("buildConfiguratorSeedModels", () => {
	it("emits one model per storefront surface with stable slugs", () => {
		const models = buildConfiguratorSeedModels(defaultStorefrontContent);

		expect(models).toHaveLength(6);
		expect(models.map((model) => model.slug)).toEqual([
			STOREFRONT_POLICY_PAGE_SLUG,
			STOREFRONT_PAGE_TYPES.chrome,
			STOREFRONT_PAGE_TYPES.products,
			STOREFRONT_PAGE_TYPES.homepage,
			STOREFRONT_PAGE_TYPES.cart,
			STOREFRONT_PAGE_TYPES.checkout,
		]);
	});

	it("maps policy numbers", () => {
		const [policies] = buildConfiguratorSeedModels({
			...defaultStorefrontContent,
			policies: { shipping: { freeShippingThreshold: 75 }, returns: { windowDays: 30 } },
		});

		expect(policies.attributes).toMatchObject({
			"Free shipping threshold": 75,
			"Returns window days": 30,
		});
	});

	it("omits a null free-shipping threshold from the seed export", () => {
		const [policies] = buildConfiguratorSeedModels({
			...defaultStorefrontContent,
			policies: {
				...defaultStorefrontContent.policies,
				shipping: { freeShippingThreshold: null },
			},
		});
		expect(policies.attributes).not.toHaveProperty("Free shipping threshold");
	});
});
