"use client";

import { useRouter } from "next/navigation";
import { SelectField } from "@studio/ui/select-field";

/** "Afficher [20] par page": changing it reloads the list from the first page. */
export function PageSizeSelect({
	value,
	hrefFor,
	sizes,
}: {
	value: number;
	hrefFor: Record<number, string>;
	sizes: readonly number[];
}) {
	const router = useRouter();
	return (
		<div className="flex items-center gap-2 text-sm text-muted-foreground">
			<span aria-hidden="true">Afficher</span>
			<SelectField
				label="Commandes par page"
				value={String(value)}
				onValueChange={(next) => router.push(hrefFor[Number(next)] ?? "/commandes")}
				options={sizes.map((size) => ({ value: String(size), label: String(size) }))}
				className="h-9 w-20"
			/>
			<span aria-hidden="true">par page</span>
		</div>
	);
}
