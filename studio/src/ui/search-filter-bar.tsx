import Link from "next/link";
import { Search } from "lucide-react";
import { Input } from "./input";
import { Button } from "./button";
import { SelectField } from "./select-field";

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
	dateRange,
	hidden = {},
	resetHref,
}: {
	searchLabel: string;
	searchPlaceholder?: string;
	filters?: readonly FilterDefinition[];
	values?: Record<string, string | undefined>;
	disabled?: boolean;
	/**
	 * Optional "from / to" date fields, typed as JJ/MM/AAAA. Plain text fields on purpose:
	 * Safari paints today's date into an empty <input type="date">, which reads as an active
	 * filter. `values` carry what to show (empty when no filter); `error` names a bad field.
	 */
	dateRange?: { fromName: string; toName: string; fromLabel: string; toLabel: string; error?: string };
	/** Values kept in the URL when the form is submitted (e.g. a quick view). */
	hidden?: Record<string, string | undefined>;
	/** "Réinitialiser" link (clears every filter). */
	resetHref?: string;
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
					className="h-10 pl-9"
				/>
			</div>
			{filters.map((filter) => (
				<div key={filter.name} className="sm:w-60">
					<SelectField
						id={`filter-${filter.name}`}
						name={filter.name}
						label={filter.label}
						options={filter.options}
						defaultValue={values[filter.name] ?? ""}
						allLabel={`${filter.label} : tous`}
					/>
				</div>
			))}
			{dateRange ? (
				<div className="flex flex-col gap-1">
					<div className="flex gap-2">
						{(
							[
								[dateRange.fromName, dateRange.fromLabel],
								[dateRange.toName, dateRange.toLabel],
							] as const
						).map(([name, label]) => (
							<label key={name} className="flex-1 text-xs text-muted-foreground sm:w-36 sm:flex-none">
								<span className="mb-1 block">{label}</span>
								<Input
									type="text"
									name={name}
									inputMode="numeric"
									autoComplete="off"
									placeholder="JJ/MM/AAAA"
									maxLength={10}
									defaultValue={values[name] ?? ""}
									disabled={disabled}
									aria-invalid={dateRange.error ? true : undefined}
									className="h-10"
								/>
							</label>
						))}
					</div>
					{dateRange.error ? (
						<p role="alert" className="text-xs text-destructive">
							{dateRange.error}
						</p>
					) : null}
				</div>
			) : null}
			{Object.entries(hidden).map(([name, value]) =>
				value ? <input key={name} type="hidden" name={name} value={value} /> : null,
			)}
			<div className="flex gap-2">
				<Button type="submit" className="h-10 flex-1 sm:flex-none" disabled={disabled}>
					Filtrer
				</Button>
				{resetHref ? (
					<Link
						href={resetHref}
						className="bg-surface inline-flex h-10 flex-1 items-center justify-center rounded-md border border-input px-4 text-sm font-medium text-foreground hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:flex-none"
					>
						Réinitialiser
					</Link>
				) : null}
			</div>
		</form>
	);
}
