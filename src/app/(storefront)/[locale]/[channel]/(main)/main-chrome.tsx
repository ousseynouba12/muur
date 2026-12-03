import { type ReactNode, Suspense } from "react";
import { Footer } from "@/ui/components/footer";
import { BrowseHeaderFrame } from "./browse-header-frame";
import { BottomNavSlot, type BrowseRouteParams } from "./browse-chrome-slots";

function FooterSkeleton() {
	return (
		<footer className="animate-skeleton-delayed bg-primary opacity-0" aria-hidden="true">
			<div className="container-content py-section-sm">
				<div className="mx-auto h-20 w-20 animate-pulse rounded-full bg-warm-white/10" />
				<div className="mx-auto mt-6 h-6 w-40 animate-pulse rounded-full bg-warm-white/10" />
			</div>
		</footer>
	);
}

async function FooterSlot({ params }: { params: BrowseRouteParams }) {
	const { locale, channel } = await params;
	return <Footer locale={locale} channel={channel} />;
}

/**
 * Sync browse chrome below the announcement bar — header and footer each stream in
 * their own Suspense boundary; `<main>` is never gated on cached copy fetches.
 * Announcement + scroll restore live in `(main)/layout.tsx` outside client providers.
 */
export function MainChrome({ params, children }: { params: BrowseRouteParams; children: ReactNode }) {
	return (
		<>
			<BrowseHeaderFrame params={params} />
			{/* pb-bottom-nav reserves the mobile bottom navigation + safe area (0 on lg+). */}
			<div className="flex min-h-[calc(100dvh-var(--chrome-offset))] flex-col pb-bottom-nav">
				<main id="main-content" className="flex-1">
					{children}
				</main>
				<Suspense fallback={<FooterSkeleton />}>
					<FooterSlot params={params} />
				</Suspense>
			</div>
			<BottomNavSlot params={params} />
		</>
	);
}
