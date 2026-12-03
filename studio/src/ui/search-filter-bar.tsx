import { Search } from "lucide-react";
import { Input } from "@/ui/components/ui/input";
import { Button } from "./button";

export type FilterOption = { value: string; label: string };
export type FilterDefinition = { name: string; label: string; options: readonly FilterOption[] };

/**
 * Search + filters as a plain GET form: works without JavaScript, keeps the state in the
 * URL (shareable, back-button friendly). `disabled` for modules not wired yet.
 */
export function SearchFilterBar({
	searchLabel,
	searchPlaceholder,
	filters = [],
	values = {},
	disabled = false,
}: {
	searchLabel: string;
	searchPlaceholder?: string;
	filters?: readonly FilterDefinition[];
	values?: Record<string, string | undefined>;
	disabled?: boolean;
}) {
	return (
		<form
			role="search"
			method="get"
			className="mb-4 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end"
		>
			<div className="relative min-w-0 flex-1 sm:min-w-[16rem]">
				<label htmlFor="q" className="sr-only">
					{searchLabel}
				</label>
				<Search
					className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
					aria-hidden="true"
				/>
				<Input
					id="q"
					name="q"
					type="search"
					placeholder={searchPlaceholder ?? searchLabel}
					defaultValue={values.q ?? ""}
					disabled={disabled}
					className="h-10 rounded-md pl-9"
				/>
			</div>
			{filters.map((filter) => (
				<div key={filter.name} className="sm:w-48">
					<label htmlFor={`filter-${filter.name}`} className="sr-only">
						{filter.label}
					</label>
					<select
						id={`filter-${filter.name}`}
						name={filter.name}
						defaultValue={values[filter.name] ?? ""}
						disabled={disabled}
						className="h-10 w-full rounded-md border border-input bg-card px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-60"
					>
						<option value="">{filter.label} : tous</option>
						{filter.options.map((option) => (
							<option key={option.value} value={option.value}>
								{option.label}
							</option>
						))}
					</select>
				</div>
			))}
			<Button type="submit" variant="outline-solid" className="h-10" disabled={disabled}>
				Filtrer
			</Button>
		</form>
	);
}
