import type { ReactNode } from "react";
import Image from "next/image";
import { PLP_HERO_IMAGE_SIZES, PRODUCT_IMAGE_QUALITY } from "@/lib/images";
import { Breadcrumbs, type BreadcrumbItem } from "@/ui/components/breadcrumbs";

export type { BreadcrumbItem };

interface CategoryHeroProps {
	title: string;
	description?: string | null;
	backgroundImage?: string | null;
	breadcrumbs: BreadcrumbItem[];
	breadcrumbAriaLabel: string;
	/** Optional navigation under the title (category pills). */
	children?: ReactNode;
}

/**
 * Editorial listing header (catalogue, category, collection): Fraunces title, short
 * description, optional rounded cover photograph. No decorative pattern — when Saleor
 * has no cover, the page simply leads with typography. Server Component.
 */
export function CategoryHero({
	title,
	description,
	backgroundImage,
	breadcrumbs,
	breadcrumbAriaLabel,
	children,
}: CategoryHeroProps) {
	return (
		<section className="bg-background pb-2 pt-5 sm:pt-8">
			<div className="container-content">
				<Breadcrumbs items={breadcrumbs} ariaLabel={breadcrumbAriaLabel} className="mb-5" />

				{backgroundImage ? (
					<div className="relative mb-6 h-44 overflow-hidden rounded-card bg-secondary sm:h-60 lg:h-80">
						<Image
							src={backgroundImage}
							alt=""
							fill
							className="object-cover"
							sizes={PLP_HERO_IMAGE_SIZES}
							quality={PRODUCT_IMAGE_QUALITY}
							priority
						/>
					</div>
				) : null}

				<h1 className="text-balance text-h1 text-foreground">{title}</h1>
				{description ? (
					<p className="mt-3 max-w-xl text-pretty text-lead text-muted-foreground">{description}</p>
				) : null}
				{children}
			</div>
		</section>
	);
}
