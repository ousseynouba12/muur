"use client";

import { Heart } from "lucide-react";
import { useTranslations } from "next-intl";
import { useFavorites } from "@/lib/favorites/use-favorites";
import { cn } from "@/lib/utils";
import { LinkWithChannel } from "@/ui/atoms/link-with-channel";
import { HEADER_ICON_CLASSES } from "./nav-config";

/** Header heart linking to /favorites, with the device-local count. */
export function FavoritesNavLink({ className }: { className?: string }) {
	const t = useTranslations("favorites");
	const count = useFavorites().length;

	return (
		<LinkWithChannel href="/favorites" className={cn(HEADER_ICON_CLASSES, className)}>
			<Heart className="h-5 w-5" strokeWidth={1.75} aria-hidden="true" />
			{count > 0 ? (
				<span
					aria-hidden="true"
					className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-hibiscus ring-2 ring-background"
				/>
			) : null}
			<span className="sr-only">{t("navLabel", { count })}</span>
		</LinkWithChannel>
	);
}
