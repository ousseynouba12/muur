import { cn } from "@/lib/utils";
import { BrandSignature } from "@/ui/components/brand/brand-signature";
import { buttonClassName } from "@/ui/components/ui/button";
import { NavHrefLink } from "@/ui/atoms/nav-href-link";

export interface BissapHeroProps {
	id?: string;
	eyebrow?: string;
	heading: string;
	subheading?: string;
	cta: { label: string; href: string };
	/** Editorial photograph (desktop / default). */
	image?: string | null;
	/** Optional portrait crop served below 768px. */
	mobileImage?: string | null;
	imageAlt?: string;
	/** Framing of the photograph inside the fixed hero crop (`object-position`). */
	imagePosition?: "center" | "top" | "bottom" | "left" | "right";
}

/**
 * MURIDEEN editorial hero — single banner, no slideshow.
 *
 * One Deep Bissap block: Fraunces statement + one CTA, paired with a large photograph
 * (art-directed `<picture>` for mobile). Without approved photography it shows the
 * brand signature on a petal field — never a stand-in "fashion" photo.
 * Server Component; the image is the LCP candidate (eager + high priority).
 */
export function BissapHero({
	id = "home-hero-heading",
	eyebrow,
	heading,
	subheading,
	cta,
	image,
	mobileImage,
	imageAlt = "",
	imagePosition = "center",
}: BissapHeroProps) {
	const hasImage = Boolean(image);

	return (
		<section aria-labelledby={id} className="pt-3 sm:pt-4 lg:pt-6">
			<div className="container-wide">
				<div className="grid overflow-hidden rounded-card bg-primary text-primary-foreground lg:min-h-[min(40rem,calc(100svh-var(--chrome-offset)-3rem))] lg:grid-cols-12">
					{/* Photograph — first on mobile, right column on desktop */}
					<div className="relative p-2 sm:p-3 lg:order-2 lg:col-span-7 lg:p-4">
						<div
							className={cn(
								"relative h-full w-full overflow-hidden rounded-image",
								"aspect-[4/3] max-h-[38svh] sm:aspect-[16/10] sm:max-h-[44svh] lg:aspect-auto lg:max-h-none",
								hasImage ? "bg-hibiscus/30" : "bg-hibiscus/25",
							)}
						>
							{hasImage ? (
								<picture>
									{mobileImage ? <source media="(max-width: 767px)" srcSet={mobileImage} /> : null}
									<img
										src={image!}
										alt={imageAlt}
										fetchPriority="high"
										loading="eager"
										decoding="async"
										className="absolute inset-0 h-full w-full object-cover"
										style={imagePosition === "center" ? undefined : { objectPosition: imagePosition }}
									/>
								</picture>
							) : (
								<div className="absolute inset-0 flex items-center justify-center">
									<BrandSignature tone="inverse" className="w-[62%] max-w-sm opacity-90" strokeWidth={0.8} />
								</div>
							)}
						</div>
					</div>

					{/* Typography */}
					<div className="flex flex-col justify-end px-6 pb-7 pt-3 sm:px-10 sm:pb-12 lg:order-1 lg:col-span-5 lg:justify-center lg:px-14 lg:py-16 xl:px-16">
						{eyebrow ? <p className="text-eyebrow uppercase text-inverse-subtle">{eyebrow}</p> : null}
						<h1
							id={id}
							className={cn("text-balance text-display text-warm-white", eyebrow && "mt-4 lg:mt-6")}
						>
							{heading}
						</h1>
						{subheading ? (
							<p className="mt-4 max-w-md text-pretty text-lead text-inverse lg:mt-6">{subheading}</p>
						) : null}
						<div className="mt-6 lg:mt-10">
							<NavHrefLink
								href={cta.href}
								className={buttonClassName({
									variant: "inverse",
									size: "lg",
									asLink: true,
									className: "w-full focus-visible:ring-offset-primary sm:w-auto",
								})}
							>
								{cta.label}
							</NavHrefLink>
						</div>
					</div>
				</div>
			</div>
		</section>
	);
}
