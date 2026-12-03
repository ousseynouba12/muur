"use client";

import { useTranslations } from "next-intl";
import { BrandLoader } from "@/ui/components/brand/brand-loader";
import { Button } from "@/ui/components/ui/button";

export interface LoadMoreProps {
	shown: number;
	total: number;
	hasMore: boolean;
	loading: boolean;
	error: boolean;
	onLoadMore: () => void;
}

/**
 * Progressive "Afficher plus de créations" — an explicit button, never an
 * uncontrolled infinite scroll. Progress ("16 sur 40 créations") is announced politely.
 */
export function LoadMore({ shown, total, hasMore, loading, error, onLoadMore }: LoadMoreProps) {
	const t = useTranslations("plp");
	if (!hasMore && shown >= total) {
		return total > 0 ? (
			<p className="pt-10 text-center text-xs text-muted-foreground">{t("shownOf", { shown, total })}</p>
		) : null;
	}

	return (
		<div className="flex flex-col items-center gap-4 pt-12" aria-live="polite">
			<p className="text-xs text-muted-foreground">
				{t("shownOf", { shown: Math.min(shown, total), total })}
			</p>
			<div
				className="h-0.5 w-40 overflow-hidden rounded-full bg-primary/10"
				role="progressbar"
				aria-valuemin={0}
				aria-valuemax={total}
				aria-valuenow={Math.min(shown, total)}
				aria-label={t("shownOf", { shown: Math.min(shown, total), total })}
			>
				<div
					className="h-full rounded-full bg-primary"
					style={{ width: `${total ? (Math.min(shown, total) / total) * 100 : 0}%` }}
				/>
			</div>
			{error ? <p className="text-sm text-destructive">{t("loadMoreError")}</p> : null}
			{hasMore ? (
				<Button variant="outline-solid" size="lg" onClick={onLoadMore} disabled={loading} aria-busy={loading}>
					{loading ? (
						<>
							<BrandLoader size="inline" />
							{t("loadingMore")}
						</>
					) : (
						t("loadMore")
					)}
				</Button>
			) : null}
		</div>
	);
}
