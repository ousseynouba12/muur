"use client";

import { useTranslations } from "next-intl";
import { formatMoney } from "@/lib/utils";
import { useIntlLocale } from "@/hooks/use-storefront-href";
import { BrandSignature } from "@/ui/components/brand/brand-signature";
import { BrandWordmark } from "@/ui/components/brand/brand-wordmark";
import { useGiftCardAmount } from "@/ui/components/pdp/gift-card-amount-store";

/**
 * MURIDEEN gift card product page: a drawn card (no photograph needed) and how the card is
 * bought and used. The amounts, price and add-to-cart stay in the buy box.
 *
 * The card keeps one proportion (8:5) and every size inside it is a share of the card's own
 * width (container units), so the composition is identical, and nothing is clipped, from the
 * narrowest phone to a wide desktop column.
 */
export function GiftCardVisual() {
	const t = useTranslations("pdp.giftCard");
	const intlLocale = useIntlLocale();
	const selected = useGiftCardAmount();
	// The display face draws the narrow no-break space (fr thousands separator) almost flush:
	// a regular no-break space keeps « 100 000 F CFA » readable at this size.
	const amount = selected
		? formatMoney(selected.amount, selected.currency, intlLocale).replace(/\u202f/g, "\u00a0")
		: null;
	return (
		<div
			className="relative aspect-[8/5] w-full overflow-hidden rounded-card bg-primary text-primary-foreground shadow-sm @container"
			data-testid="gift-card-visual"
		>
			{/* Signature motif, right; decorative. */}
			<div
				aria-hidden="true"
				className="pointer-events-none absolute right-[3.5cqw] top-1/2 aspect-square h-[80%] -translate-y-1/2"
			>
				<BrandSignature tone="inverse" strokeWidth={1.1} className="h-full w-full" />
			</div>
			<div
				aria-hidden="true"
				className="pointer-events-none absolute inset-[2.6cqw] rounded-[calc(var(--radius-card)*0.7)] border border-primary-foreground/15"
			/>

			<div className="relative flex h-full w-[56%] flex-col justify-between py-[7cqw] pl-[7cqw]">
				<div className="flex flex-col items-start">
					<BrandWordmark size="fluid" withSubtitle={false} className="text-[length:7.5cqw]" />
					<p className="mt-[1.6cqw] text-[length:max(0.6875rem,2.5cqw)] font-semibold uppercase tracking-[0.24em] opacity-85">
						{t("cardLabel")}
					</p>
				</div>
				<div className="min-w-0">
					<p className="font-display text-[length:max(0.8125rem,3.6cqw)] italic leading-tight opacity-90">
						{t("tagline")}
					</p>
					<p
						className="mt-[1.4cqw] whitespace-nowrap font-display text-[length:5.6cqw] font-medium tabular-nums leading-none"
						data-testid="gift-card-amount"
						aria-live="polite"
					>
						{amount ?? (
							<span className="text-[length:max(0.8125rem,3.4cqw)] opacity-80">{t("amountChoice")}</span>
						)}
					</p>
				</div>
			</div>
		</div>
	);
}

export function GiftCardHowItWorks() {
	const t = useTranslations("pdp.giftCard");
	const steps = [t("stepChoose"), t("stepPay"), t("stepReceive")];
	return (
		<section aria-labelledby="gift-card-how" className="rounded-card bg-card p-5" data-testid="gift-card-how">
			<h2 id="gift-card-how" className="font-semibold text-foreground">
				{t("howTitle")}
			</h2>
			<ol className="mt-3 space-y-2 text-sm text-foreground/80">
				{steps.map((step, index) => (
					<li key={step} className="flex gap-3">
						<span
							className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-rose-mist text-xs font-semibold text-hibiscus"
							aria-hidden="true"
						>
							{index + 1}
						</span>
						<span>{step}</span>
					</li>
				))}
			</ol>
			<p className="mt-4 text-sm text-muted-foreground">{t("usage")}</p>
			<p className="mt-2 text-sm text-muted-foreground">{t("separate")}</p>
		</section>
	);
}

export function GiftCardEyebrow() {
	const t = useTranslations("pdp.giftCard");
	return <span className="text-eyebrow uppercase text-muted-foreground">{t("eyebrow")}</span>;
}
