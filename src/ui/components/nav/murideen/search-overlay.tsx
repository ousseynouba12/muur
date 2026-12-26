"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { Search, X } from "lucide-react";
import { useTranslations } from "next-intl";
import type { ListingPayload } from "@/lib/catalog/listing-query";
import { buildStorefrontPath } from "@/lib/storefront-path";
import { cn } from "@/lib/utils";
import { ProductImageFallback } from "@/ui/components/shared/product-image-fallback";
import { ProductCardImage } from "@/ui/components/shared/product-card-image";
import { GiftCardThumbnail } from "@/ui/components/shared/gift-card-thumbnail";
import { LinkWithChannel } from "@/ui/atoms/link-with-channel";
import { BrandLoader } from "@/ui/components/brand/brand-loader";
import { formatProductPrice } from "@/ui/components/plp/format-product-price";
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from "@/ui/components/ui/sheet";
import { HEADER_ICON_CLASSES } from "./nav-config";

const MIN_QUERY = 2;
const DEBOUNCE_MS = 300;
const MAX_SUGGESTIONS = 6;

type SearchState =
	| { status: "idle" }
	| { status: "loading" }
	| { status: "done"; products: ListingPayload["products"]; total: number }
	| { status: "error" };

/**
 * Header search: a top sheet with a debounced, abortable product lookup through the
 * existing BFF listing route (`/api/listing?surface=search`) — no client-side Saleor
 * GraphQL. Enter (or "Voir tous les résultats") opens the full `/search` page.
 */
export function SearchOverlay({ className }: { className?: string }) {
	const t = useTranslations("search.overlay");
	const router = useRouter();
	const { locale, channel } = useParams<{ locale: string; channel: string }>();
	const [open, setOpen] = useState(false);
	const [query, setQuery] = useState("");
	const [state, setState] = useState<SearchState>({ status: "idle" });
	const inputRef = useRef<HTMLInputElement>(null);
	const resultsId = useId();

	const trimmed = query.trim();

	useEffect(() => {
		if (!open || trimmed.length < MIN_QUERY || !locale || !channel) {
			setState({ status: "idle" });
			return;
		}
		const controller = new AbortController();
		setState({ status: "loading" });
		const timer = window.setTimeout(async () => {
			try {
				const params = new URLSearchParams({ surface: "search", locale, channel, query: trimmed });
				const response = await fetch(`/api/listing?${params.toString()}`, { signal: controller.signal });
				if (!response.ok) throw new Error(String(response.status));
				const payload = (await response.json()) as ListingPayload;
				setState({
					status: "done",
					products: payload.products.slice(0, MAX_SUGGESTIONS),
					total: payload.totalCount,
				});
			} catch (error) {
				if ((error as Error).name !== "AbortError") setState({ status: "error" });
			}
		}, DEBOUNCE_MS);
		return () => {
			controller.abort();
			window.clearTimeout(timer);
		};
	}, [trimmed, open, locale, channel]);

	const fullResultsHref = `/search?query=${encodeURIComponent(trimmed)}`;

	const onSubmit = (event: FormEvent) => {
		event.preventDefault();
		if (trimmed.length === 0 || !locale || !channel) return;
		setOpen(false);
		router.push(`${buildStorefrontPath(locale, channel, "/search")}?query=${encodeURIComponent(trimmed)}`);
	};

	return (
		<Sheet open={open} onOpenChange={setOpen}>
			<SheetTrigger asChild>
				<button type="button" className={cn(HEADER_ICON_CLASSES, className)} aria-label={t("open")}>
					<Search className="h-5 w-5" strokeWidth={1.75} aria-hidden="true" />
				</button>
			</SheetTrigger>
			<SheetContent
				side="top"
				className="max-h-[100dvh] overflow-y-auto border-none bg-background p-0 shadow-overlay"
				onOpenAutoFocus={(event) => {
					event.preventDefault();
					inputRef.current?.focus();
				}}
			>
				<SheetTitle className="sr-only">{t("title")}</SheetTitle>
				<div className="container-content pb-8 pt-4 sm:pt-6">
					<form role="search" onSubmit={onSubmit} className="flex items-center gap-2">
						<label className="relative flex-1">
							<span className="sr-only">{t("label")}</span>
							<Search
								className="pointer-events-none absolute left-5 top-1/2 h-5 w-5 -translate-y-1/2 text-muted-foreground"
								aria-hidden="true"
							/>
							<input
								ref={inputRef}
								type="search"
								name="query"
								value={query}
								onChange={(event) => setQuery(event.target.value)}
								placeholder={t("placeholder")}
								autoComplete="off"
								enterKeyHint="search"
								aria-controls={resultsId}
								className="h-14 w-full rounded-full border border-border bg-card pl-14 pr-12 text-base text-foreground placeholder:text-muted-foreground focus:border-hibiscus focus:outline-none focus:ring-1 focus:ring-hibiscus [&::-webkit-search-cancel-button]:hidden"
							/>
							{query ? (
								<button
									type="button"
									onClick={() => {
										setQuery("");
										inputRef.current?.focus();
									}}
									className="absolute right-2 top-1/2 inline-flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full text-muted-foreground hover:bg-accent hover:text-foreground"
									aria-label={t("clear")}
								>
									<X className="h-4 w-4" aria-hidden="true" />
								</button>
							) : null}
						</label>
						<button
							type="button"
							onClick={() => setOpen(false)}
							className="h-11 shrink-0 rounded-full px-3 text-sm font-medium text-foreground hover:bg-accent"
						>
							{t("close")}
						</button>
					</form>

					<div id={resultsId} className="mt-6" aria-live="polite" aria-busy={state.status === "loading"}>
						{state.status === "idle" ? (
							<p className="text-sm text-muted-foreground">{t("hint")}</p>
						) : state.status === "loading" ? (
							<div className="flex items-center gap-3 text-sm text-muted-foreground">
								<BrandLoader size="inline" />
								{t("loading")}
							</div>
						) : state.status === "error" ? (
							<p className="text-sm text-muted-foreground">{t("error")}</p>
						) : state.products.length === 0 ? (
							<p className="text-sm text-muted-foreground">{t("empty", { query: trimmed })}</p>
						) : (
							<>
								<p className="mb-4 text-xs font-semibold uppercase tracking-[0.14em] text-muted-foreground">
									{t("count", { count: state.total })}
								</p>
								<ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
									{state.products.map((product) => (
										<li key={product.id}>
											<Link
												href={product.href}
												onClick={() => setOpen(false)}
												className="group block rounded-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
											>
												<div className="relative aspect-[3/4] overflow-hidden rounded-image bg-secondary">
													{product.isGiftCard ? (
														<GiftCardThumbnail />
													) : product.image ? (
														<ProductCardImage
															src={product.image}
															srcSet={product.imageSrcSet}
															sizes="(max-width: 640px) 50vw, (max-width: 1024px) 33vw, 16vw"
															alt={product.imageAlt || product.name}
															className="object-cover"
														/>
													) : (
														<ProductImageFallback />
													)}
												</div>
												<p className="mt-2 truncate text-sm font-medium text-foreground">{product.name}</p>
												<p className="text-sm tabular-nums text-muted-foreground">
													{formatProductPrice(product)}
												</p>
											</Link>
										</li>
									))}
								</ul>
								{state.total > state.products.length ? (
									<LinkWithChannel
										href={fullResultsHref}
										onClick={() => setOpen(false)}
										className="mt-6 inline-flex h-11 items-center rounded-full border border-primary/25 px-6 text-sm font-semibold text-foreground hover:border-primary"
									>
										{t("seeAll", { count: state.total })}
									</LinkWithChannel>
								) : null}
							</>
						)}
					</div>
				</div>
			</SheetContent>
		</Sheet>
	);
}
