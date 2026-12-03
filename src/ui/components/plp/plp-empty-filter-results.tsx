"use client";

import { useTranslations } from "next-intl";
import { Button } from "@/ui/components/ui/button";
import { EmptyState } from "@/ui/components/shared/empty-state";

interface PlpEmptyFilterResultsProps {
	onClear: () => void;
}

/** Localized empty state when server-side PLP filters return no products. */
export function PlpEmptyFilterResults({ onClear }: PlpEmptyFilterResultsProps) {
	const t = useTranslations("plp");

	return (
		<EmptyState
			title={t("noMatchingFilters")}
			action={
				<Button variant="outline-solid" onClick={onClear}>
					{t("clearAll")}
				</Button>
			}
		/>
	);
}
