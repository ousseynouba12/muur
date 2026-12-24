import { Suspense } from "react";
import { Instagram, Mail, MessageCircle } from "lucide-react";
import { getTranslations } from "next-intl/server";
import { StorefrontRegionPicker } from "./storefront-region-picker";
import {
	getStaticStorefrontChannelSlugs,
	needsAsyncChannelDiscovery,
	shouldFetchChannelMetadata,
	toChannelSelectOptions,
} from "@/config/channels";
import { brandConfig } from "@/config/brand";
import { getCachedChannelsList } from "@/lib/channels/get-channels-data";
import { getStorefrontChannelSlugs } from "@/lib/channel-slugs";
import { getStorefrontContent } from "@/lib/content/server";
import { getMerchantSettlementSettings } from "@/lib/custom/merchant-settlement";
import { getStorefrontLocaleOptions } from "@/lib/locale-display";
import { isSafeNavHref } from "@/lib/url/safe-href";
import { LinkWithChannel } from "@/ui/atoms/link-with-channel";
import { TiktokIcon } from "@/ui/atoms/tiktok-icon";
import { BrandSignature } from "./brand/brand-signature";
import { BrandWordmark } from "./brand/brand-wordmark";
import { CopyrightText } from "./copyright-text";

const linkClass =
	"inline-flex min-h-11 items-center rounded-full px-3 text-sm text-inverse transition-colors duration-fast hover:text-warm-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-petal";
const socialClass =
	"inline-flex h-11 w-11 items-center justify-center rounded-full border border-inverse text-inverse transition-colors duration-fast hover:border-petal hover:text-warm-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-petal";

/**
 * MURIDEEN footer — compact Deep Bissap band: signature, wordmark, essential links,
 * social/contact. Info links and contact channels render only when configured in the
 * content provider (no invented policies, numbers or addresses).
 */
export async function Footer({ locale, channel }: { locale: string; channel: string }) {
	const resolvedSlugs = needsAsyncChannelDiscovery()
		? await getStorefrontChannelSlugs()
		: getStaticStorefrontChannelSlugs();

	const [channels, content, merchant, t] = await Promise.all([
		shouldFetchChannelMetadata(resolvedSlugs) ? getCachedChannelsList() : Promise.resolve(null),
		getStorefrontContent(channel, locale),
		getMerchantSettlementSettings(channel),
		getTranslations({ locale, namespace: "footer" }),
	]);

	const { contact } = content;
	const localeOptions = getStorefrontLocaleOptions();
	const selectorChannels =
		channels?.channels && resolvedSlugs.length > 0
			? toChannelSelectOptions(channels.channels, resolvedSlugs)
			: [];

	const infoLinks = [
		{ label: t("about"), href: "/a-propos" },
		contact.pages.contact ? { label: t("contact"), href: `/pages/${contact.pages.contact}` } : null,
		contact.pages.delivery ? { label: t("delivery"), href: `/pages/${contact.pages.delivery}` } : null,
		contact.pages.returns ? { label: t("returns"), href: `/pages/${contact.pages.returns}` } : null,
		contact.pages.legal ? { label: t("legal"), href: `/pages/${contact.pages.legal}` } : null,
		contact.pages.privacy ? { label: t("privacy"), href: `/pages/${contact.pages.privacy}` } : null,
	].filter(Boolean);

	const instagram = contact.instagram && isSafeNavHref(contact.instagram) ? contact.instagram : null;
	const tiktok = contact.tiktok && isSafeNavHref(contact.tiktok) ? contact.tiktok : null;
	// WhatsApp is a merchant setting (Saleor channel metadata), already normalized.
	const whatsapp = merchant.whatsapp;
	const email = contact.email?.trim() || null;

	return (
		<footer className="bg-primary text-inverse">
			<div className="container-content py-section-sm">
				<div className="flex flex-col items-center text-center">
					<BrandSignature tone="inverse" className="w-16 sm:w-20" />
					<LinkWithChannel
						href="/"
						aria-label={brandConfig.logoAriaLabel}
						className="mt-5 rounded-md text-warm-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-petal"
					>
						<BrandWordmark size="lg" decorative />
					</LinkWithChannel>
					<p className="mt-4 max-w-sm text-pretty text-sm text-inverse-subtle">{brandConfig.tagline}</p>
				</div>

				<nav aria-label={t("navLabel")} className="mt-8">
					<ul className="flex flex-wrap items-center justify-center gap-x-1 gap-y-1">
						{infoLinks.map((link) => (
							<li key={link.href}>
								<LinkWithChannel href={link.href} className={linkClass}>
									{link.label}
								</LinkWithChannel>
							</li>
						))}
					</ul>
				</nav>

				{instagram || tiktok || whatsapp || email ? (
					<ul className="mt-6 flex items-center justify-center gap-3" aria-label={t("socialLabel")}>
						{instagram ? (
							<li>
								<a href={instagram} target="_blank" rel="noopener noreferrer" className={socialClass}>
									<Instagram className="h-[1.1rem] w-[1.1rem]" strokeWidth={1.6} aria-hidden="true" />
									<span className="sr-only">{t("instagram")}</span>
								</a>
							</li>
						) : null}
						{tiktok ? (
							<li>
								<a href={tiktok} target="_blank" rel="noopener noreferrer" className={socialClass}>
									<TiktokIcon className="h-[1.1rem] w-[1.1rem]" strokeWidth={1.6} />
									<span className="sr-only">{t("tiktok")}</span>
								</a>
							</li>
						) : null}
						{whatsapp ? (
							<li>
								<a
									href={`https://wa.me/${whatsapp}`}
									target="_blank"
									rel="noopener noreferrer"
									className={socialClass}
								>
									<MessageCircle className="h-[1.1rem] w-[1.1rem]" strokeWidth={1.6} aria-hidden="true" />
									<span className="sr-only">{t("whatsapp")}</span>
								</a>
							</li>
						) : null}
						{email ? (
							<li>
								<a href={`mailto:${email}`} className={socialClass}>
									<Mail className="h-[1.1rem] w-[1.1rem]" strokeWidth={1.6} aria-hidden="true" />
									<span className="sr-only">{t("email", { email })}</span>
								</a>
							</li>
						) : null}
					</ul>
				) : null}

				{/* Language + market — hidden when only one option on each axis */}
				{(localeOptions.length > 1 || selectorChannels.length > 1) && (
					<div className="mt-8 flex justify-center">
						<StorefrontRegionPicker locales={localeOptions} channels={selectorChannels} variant="inverted" />
					</div>
				)}

				<div className="mt-10 border-t border-inverse pt-6 text-center">
					<p className="text-xs text-inverse-muted">
						{/* The year is read at request time; the shell keeps the line's height. */}
						<Suspense fallback={" "}>
							<CopyrightText />
						</Suspense>
					</p>
				</div>
			</div>
		</footer>
	);
}
