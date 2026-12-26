import { useTranslations } from "next-intl";
import { BrandSignature, BrandWordmark } from "@/ui/components/brand";
import { cn } from "@/lib/utils";

/**
 * The MURIDEEN gift card as a product thumbnail (cards, search, favourites, cart): the branded face
 * of the product page's card (Bissap surface, wordmark, signature motif, « Carte cadeau ») set
 * upright for the 3/4 product frame, without an amount — the customer chooses it on the product
 * page. Fills a `relative` box; scales with it (container units), so it stays legible down to the
 * cart's small thumbnails. Decorative: the surrounding link / product name carries the label.
 */
export function GiftCardThumbnail({ className }: { className?: string }) {
	const t = useTranslations("pdp.giftCard");
	return (
		<div
			aria-hidden="true"
			data-testid="gift-card-thumbnail"
			className={cn(
				"absolute inset-0 overflow-hidden bg-primary text-primary-foreground @container",
				className,
			)}
		>
			{/* Signature motif, lower half; decorative. */}
			<div className="pointer-events-none absolute -bottom-[14cqw] left-1/2 aspect-square w-[92cqw] -translate-x-1/2">
				<BrandSignature tone="inverse" strokeWidth={1.1} className="h-full w-full" />
			</div>
			<div className="pointer-events-none absolute inset-[5cqw] rounded-[calc(var(--radius-card)*0.6)] border border-primary-foreground/15" />
			<div className="relative flex h-full flex-col items-center pt-[22cqw] text-center">
				<BrandWordmark size="fluid" withSubtitle={false} className="text-[length:17cqw]" />
				<p className="mt-[3cqw] whitespace-nowrap text-[length:5.2cqw] font-semibold uppercase tracking-[0.2em] opacity-85">
					{t("cardLabel")}
				</p>
			</div>
		</div>
	);
}
