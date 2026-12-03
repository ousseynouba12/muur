import { cn } from "@/lib/utils";
import { SaleorImage } from "@/ui/atoms/saleor-image";
import { LinkWithChannel } from "@/ui/atoms/link-with-channel";
import { BrandSignature } from "@/ui/components/brand/brand-signature";

export interface CollectionCardProps {
	name: string;
	href: string;
	image: string | null;
	imageSrcSet?: string;
	imageAlt: string;
	/** Pre-formatted, e.g. "12 créations". Omit when not accurate. */
	countLabel?: string | null;
	sizes?: string;
	priority?: boolean;
	/** Landscape crop from lg up — used when only 1–2 collections share a desktop row. */
	wideOnDesktop?: boolean;
	className?: string;
}

const DEFAULT_SIZES = "(max-width: 767px) 50vw, (max-width: 1023px) 33vw, 25vw";

/**
 * Rounded editorial collection tile: 4:5 photograph, name + optional count beneath.
 * The whole card is one link to the real collection route. Server Component.
 */
export function CollectionCard({
	name,
	href,
	image,
	imageSrcSet,
	imageAlt,
	countLabel,
	sizes = DEFAULT_SIZES,
	priority,
	wideOnDesktop = false,
	className,
}: CollectionCardProps) {
	return (
		<LinkWithChannel
			href={href}
			className={cn(
				"group block rounded-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-4 focus-visible:ring-offset-background",
				className,
			)}
		>
			<div
				className={cn(
					"relative aspect-[4/5] overflow-hidden rounded-image bg-secondary",
					wideOnDesktop && "lg:aspect-[16/10]",
				)}
			>
				{image ? (
					<SaleorImage
						src={image}
						srcSet={imageSrcSet}
						alt={imageAlt}
						sizes={sizes}
						priority={priority}
						className="object-cover transition-transform duration-slow ease-standard motion-reduce:transition-none md:group-hover:scale-[1.03]"
					/>
				) : (
					<div className="absolute inset-0 flex items-center justify-center">
						<BrandSignature className="w-1/2 opacity-70" />
					</div>
				)}
			</div>
			<div className="mt-3 flex items-baseline justify-between gap-3 px-1">
				<h3 className="truncate font-display text-lg font-medium leading-tight text-foreground md:text-xl">
					{name}
				</h3>
				{countLabel ? <span className="shrink-0 text-xs text-muted-foreground">{countLabel}</span> : null}
			</div>
		</LinkWithChannel>
	);
}
