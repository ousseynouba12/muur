"use client";

import { Heart } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { toggleFavorite } from "@/lib/favorites/store";
import { useIsFavorite } from "@/lib/favorites/use-favorites";
import { cn } from "@/lib/utils";

export interface FavoriteButtonProps {
	slug: string;
	productName: string;
	/** `overlay` — round chip on product imagery · `inline` — bordered pill (PDP). */
	variant?: "overlay" | "inline";
	className?: string;
}

/**
 * Toggle a product in the device-local favourites. `aria-pressed` conveys state
 * (not colour alone: the heart is filled + the label changes). A polite live
 * region confirms the action for screen readers.
 */
export function FavoriteButton({ slug, productName, variant = "overlay", className }: FavoriteButtonProps) {
	const t = useTranslations("favorites");
	const active = useIsFavorite(slug);
	const [announcement, setAnnouncement] = useState("");

	const onClick = () => {
		const added = toggleFavorite(slug);
		setAnnouncement(added ? t("added", { name: productName }) : t("removed", { name: productName }));
	};

	const label = active ? t("remove", { name: productName }) : t("add", { name: productName });

	return (
		<>
			<button
				type="button"
				onClick={onClick}
				aria-pressed={active}
				aria-label={label}
				title={label}
				className={cn(
					"inline-flex items-center justify-center transition-colors duration-fast focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background motion-reduce:transition-none",
					variant === "overlay"
						? "h-10 w-10 rounded-full bg-warm-white/90 text-foreground backdrop-blur-[2px] hover:bg-warm-white"
						: cn(
								"h-13 w-13 shrink-0 rounded-full border text-foreground",
								active ? "border-hibiscus/40 bg-card" : "border-primary/20 hover:border-primary",
							),
					className,
				)}
			>
				<Heart
					className={cn("h-[1.15rem] w-[1.15rem]", active && "fill-hibiscus text-hibiscus")}
					strokeWidth={1.75}
					aria-hidden="true"
				/>
			</button>
			<span className="sr-only" aria-live="polite">
				{announcement}
			</span>
		</>
	);
}
