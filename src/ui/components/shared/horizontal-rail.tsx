"use client";

import { Children, useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";

export type HorizontalRailLayout = "products" | "collections";

export interface HorizontalRailProps {
	children: ReactNode;
	/** Accessible name for the scroll region (usually the section heading). */
	label: string;
	/**
	 * `products` — 2 / 3 / 4 visible (mobile / tablet / desktop), scroll for more.
	 * `collections` — 2 / 3 visible, then a static grid on desktop (≤ 4 items, no controls).
	 */
	layout?: HorizontalRailLayout;
	className?: string;
}

const itemBasis: Record<HorizontalRailLayout, string> = {
	products: "basis-[calc((100%-0.75rem)/2)] md:basis-[calc((100%-2rem)/3)] lg:basis-[calc((100%-4.5rem)/4)]",
	collections: "basis-[calc((100%-0.75rem)/2)] md:basis-[calc((100%-2rem)/3)] lg:basis-auto",
};

const collectionsGrid: Record<number, string> = {
	1: "lg:grid-cols-2",
	2: "lg:grid-cols-2",
	3: "lg:grid-cols-3",
	4: "lg:grid-cols-4",
};

/**
 * Native horizontal scroller with CSS Scroll Snap — no carousel library, no autoplay.
 * Touch: swipe. Desktop: accessible previous/next buttons appear only when there is
 * more content to reveal. Each item is a list item for screen readers.
 */
export function HorizontalRail({ children, label, layout = "products", className }: HorizontalRailProps) {
	const t = useTranslations("common.rail");
	const trackId = useId();
	const trackRef = useRef<HTMLUListElement>(null);
	const [canPrev, setCanPrev] = useState(false);
	const [canNext, setCanNext] = useState(false);
	const items = Children.toArray(children);

	const update = useCallback(() => {
		const el = trackRef.current;
		if (!el) return;
		const max = el.scrollWidth - el.clientWidth;
		setCanPrev(el.scrollLeft > 4);
		setCanNext(el.scrollLeft < max - 4);
	}, []);

	useEffect(() => {
		const el = trackRef.current;
		if (!el) return;
		update();
		el.addEventListener("scroll", update, { passive: true });
		const observer = new ResizeObserver(update);
		observer.observe(el);
		return () => {
			el.removeEventListener("scroll", update);
			observer.disconnect();
		};
	}, [update]);

	const scrollByPage = (direction: 1 | -1) => {
		const el = trackRef.current;
		if (!el) return;
		const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
		el.scrollBy({ left: direction * el.clientWidth * 0.9, behavior: reduce ? "auto" : "smooth" });
	};

	const isCollections = layout === "collections";
	const showControls = canPrev || canNext;

	return (
		<div className={cn("relative", className)}>
			<ul
				id={trackId}
				ref={trackRef}
				aria-label={label}
				className={cn(
					"scrollbar-none -mx-4 flex snap-x snap-mandatory scroll-px-4 gap-3 overflow-x-auto px-4 pb-1 sm:-mx-6 sm:scroll-px-6 sm:px-6 md:gap-4 lg:mx-0 lg:scroll-px-0 lg:px-0",
					layout === "products" && "lg:gap-6",
					isCollections &&
						cn("lg:grid lg:gap-6 lg:overflow-visible", collectionsGrid[Math.min(items.length, 4)]),
				)}
			>
				{items.map((child, index) => (
					<li key={index} className={cn("min-w-0 shrink-0 snap-start", itemBasis[layout])}>
						{child}
					</li>
				))}
			</ul>

			{showControls && !isCollections ? (
				<div className="mt-6 hidden justify-end gap-2 lg:flex">
					<RailButton
						direction="prev"
						disabled={!canPrev}
						onClick={() => scrollByPage(-1)}
						label={t("previous")}
						controls={trackId}
					/>
					<RailButton
						direction="next"
						disabled={!canNext}
						onClick={() => scrollByPage(1)}
						label={t("next")}
						controls={trackId}
					/>
				</div>
			) : null}
		</div>
	);
}

function RailButton({
	direction,
	disabled,
	onClick,
	label,
	controls,
}: {
	direction: "prev" | "next";
	disabled: boolean;
	onClick: () => void;
	label: string;
	controls: string;
}) {
	const Icon = direction === "prev" ? ChevronLeft : ChevronRight;
	return (
		<button
			type="button"
			onClick={onClick}
			disabled={disabled}
			aria-label={label}
			aria-controls={controls}
			className="inline-flex h-11 w-11 items-center justify-center rounded-full border border-primary/20 bg-card text-foreground transition-colors duration-fast hover:border-primary hover:bg-primary hover:text-primary-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:pointer-events-none disabled:opacity-35"
		>
			<Icon className="h-5 w-5" aria-hidden="true" />
		</button>
	);
}
