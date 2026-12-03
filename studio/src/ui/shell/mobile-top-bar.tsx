import Link from "next/link";
import { BrandSignature, BrandWordmark } from "@/ui/components/brand";

/** Compact brand bar for phones and tablets (the sidebar takes over from lg). */
export function MobileTopBar() {
	return (
		<header className="sticky top-0 z-30 flex h-14 items-center bg-primary px-4 lg:hidden">
			<Link
				href="/"
				className="flex items-center gap-2.5 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-petal"
			>
				<BrandSignature tone="inverse" className="h-8 w-8" />
				<span className="text-warm-white">
					<BrandWordmark size="sm" withSubtitle={false} decorative />
				</span>
				<span className="text-[0.625rem] font-semibold uppercase tracking-[0.3em] text-inverse-muted">
					Studio
				</span>
				<span className="sr-only">MURIDEEN Studio — Vue d&apos;ensemble</span>
			</Link>
		</header>
	);
}
