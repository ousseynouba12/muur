"use client";

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { useParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { removeFavorite } from "@/lib/favorites/store";
import { useFavorites } from "@/lib/favorites/use-favorites";
import { LinkWithChannel } from "@/ui/atoms/link-with-channel";
import { ProductGrid } from "@/ui/components/plp/product-grid";
import type { ProductCardData } from "@/ui/components/plp/product-card-data";
import { ProductsGridSkeleton } from "@/ui/components/plp/products-grid-skeleton";
import { EmptyState } from "@/ui/components/shared/empty-state";
import { Button, buttonClassName } from "@/ui/components/ui/button";

const noopSubscribe = () => () => {};

type LoadState =
	| { status: "loading" }
	| { status: "ready"; key: string; products: ProductCardData[]; missing: string[] }
	| { status: "error" };

/**
 * Favourites grid. Slugs come from this device; every card is re-read live from
 * Saleor (price, availability, imagery) via `/api/favorites`. Products that are no
 * longer published are hidden and the shopper can prune them.
 */
export function FavoritesList() {
	const t = useTranslations("favorites");
	const { locale, channel } = useParams<{ locale: string; channel: string }>();
	const favorites = useFavorites();
	// true only after hydration — distinguishes "no favourites" from "not read yet".
	const hydrated = useSyncExternalStore(
		noopSubscribe,
		() => true,
		() => false,
	);
	const [state, setState] = useState<LoadState>({ status: "loading" });
	const [attempt, setAttempt] = useState(0);
	const slugKey = favorites.map((entry) => entry.slug).join(",");

	useEffect(() => {
		if (!hydrated || !slugKey) return;
		const controller = new AbortController();
		const params = new URLSearchParams({ locale, channel, slugs: slugKey });
		fetch(`/api/favorites?${params.toString()}`, { signal: controller.signal })
			.then((response) => {
				if (!response.ok) throw new Error(String(response.status));
				return response.json() as Promise<{ products: ProductCardData[]; missing: string[] }>;
			})
			.then((payload) => setState({ status: "ready", key: slugKey, ...payload }))
			.catch((error: unknown) => {
				if ((error as Error).name !== "AbortError") setState({ status: "error" });
			});
		return () => controller.abort();
	}, [hydrated, slugKey, locale, channel, attempt]);

	const pruneMissing = useCallback(() => {
		if (state.status === "ready") state.missing.forEach(removeFavorite);
	}, [state]);

	if (hydrated && favorites.length === 0) {
		return (
			<EmptyState
				title={t("emptyTitle")}
				body={t("emptyBody")}
				action={
					<LinkWithChannel href="/products" className={buttonClassName({ asLink: true })}>
						{t("emptyCta")}
					</LinkWithChannel>
				}
			/>
		);
	}

	if (state.status === "error") {
		return (
			<EmptyState
				title={t("error")}
				action={
					<Button
						variant="outline-solid"
						onClick={() => {
							setState({ status: "loading" });
							setAttempt((n) => n + 1);
						}}
					>
						{t("retry")}
					</Button>
				}
			/>
		);
	}

	if (!hydrated || state.status === "loading") {
		return <ProductsGridSkeleton className="px-0 py-0" itemCount={4} />;
	}

	// Removing a favourite on this page updates instantly without refetching.
	const visible = state.products.filter((product) => favorites.some((entry) => entry.slug === product.slug));
	const missing = state.missing.filter((slug) => favorites.some((entry) => entry.slug === slug));

	return (
		<div>
			{missing.length > 0 ? (
				<div className="mb-6 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-card bg-card px-5 py-4 text-sm text-muted-foreground">
					<p>{t("unavailableNotice", { count: missing.length })}</p>
					<button
						type="button"
						onClick={pruneMissing}
						className="font-medium text-hibiscus underline-offset-4 hover:underline"
					>
						{t("clearUnavailable")}
					</button>
				</div>
			) : null}
			{visible.length > 0 ? (
				<ProductGrid products={visible} />
			) : (
				<EmptyState
					title={t("emptyTitle")}
					body={t("emptyBody")}
					action={
						<LinkWithChannel href="/products" className={buttonClassName({ asLink: true })}>
							{t("emptyCta")}
						</LinkWithChannel>
					}
				/>
			)}
		</div>
	);
}
