import type { ReactNode } from "react";
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { ClickableRow } from "./clickable-row";
import { cn } from "@/lib/utils";
import { Card } from "./card";

export type DataColumn<Row> = {
	key: string;
	header: string;
	cell: (row: Row) => ReactNode;
	align?: "left" | "right";
	/** Hidden in the mobile card layout (secondary information). */
	hideOnMobile?: boolean;
	className?: string;
};

/**
 * Responsive data table: a real <table> from `md`, stacked cards below (no horizontal
 * scrolling on phones). Server-renderable; `empty` is shown when there are no rows.
 * With `rowHref`, the first cell is a real link (one per row for keyboard and screen-reader
 * users); a click anywhere on the row opens it too, and only on that row.
 */
export function DataTable<Row>({
	caption,
	columns,
	rows,
	rowKey,
	empty,
	rowHref,
}: {
	caption: string;
	columns: readonly DataColumn<Row>[];
	rows: readonly Row[];
	rowKey: (row: Row) => string;
	empty: ReactNode;
	rowHref?: (row: Row) => string;
}) {
	if (rows.length === 0) return <Card>{empty}</Card>;
	const [first, ...rest] = columns;
	const firstCell = (row: Row, stretch: boolean) =>
		rowHref && first ? (
			<Link
				href={rowHref(row)}
				className={cn(
					"rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
					// Cards (block <li>, `relative`) can safely stretch the link over themselves.
					stretch && "after:absolute after:inset-0 after:content-['']",
				)}
			>
				{first.cell(row)}
			</Link>
		) : (
			first?.cell(row)
		);

	return (
		<Card className="overflow-hidden">
			{/* Last resort on narrow tablets: scroll sideways rather than clip a cell. */}
			<div className="hidden overflow-x-auto md:block">
				<table className="w-full text-sm">
					<caption className="sr-only">{caption}</caption>
					<thead>
						<tr className="border-b border-border text-left">
							{[
								...columns,
								...(rowHref ? [{ key: "_open", header: "", align: undefined, className: "w-8" }] : []),
							].map((column) => (
								<th
									key={column.key}
									scope="col"
									className={cn(
										"px-4 py-3 text-xs font-semibold uppercase tracking-wide text-muted-foreground",
										column.align === "right" && "text-right",
										column.className,
									)}
								>
									{column.header}
								</th>
							))}
						</tr>
					</thead>
					<tbody>
						{rows.map((row) => {
							const cells = columns.map((column, index) => (
								<td
									key={column.key}
									className={cn(
										"px-4 py-3 align-middle text-foreground",
										column.align === "right" && "text-right",
										column.className,
									)}
								>
									{index === 0 ? firstCell(row, false) : column.cell(row)}
								</td>
							));
							const chevron = rowHref ? (
								<td className="w-8 pr-3 text-muted-foreground" aria-hidden="true">
									<ChevronRight className="h-4 w-4" />
								</td>
							) : null;
							return rowHref ? (
								<ClickableRow
									key={rowKey(row)}
									href={rowHref(row)}
									className="cursor-pointer border-b border-border last:border-0 hover:bg-accent/40"
								>
									{cells}
									{chevron}
								</ClickableRow>
							) : (
								<tr key={rowKey(row)} className="border-b border-border last:border-0 hover:bg-accent/40">
									{cells}
								</tr>
							);
						})}
					</tbody>
				</table>
			</div>

			<ul className="divide-y divide-border md:hidden" aria-label={caption}>
				{rows.map((row) => (
					<li key={rowKey(row)} className={cn("space-y-1.5 p-4", rowHref && "relative active:bg-accent/40")}>
						{first ? (
							<div className="flex items-start justify-between gap-2 font-medium text-foreground">
								{firstCell(row, true)}
								{rowHref ? (
									<ChevronRight
										className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground"
										aria-hidden="true"
									/>
								) : null}
							</div>
						) : null}
						<dl className="grid grid-cols-[auto,1fr] gap-x-3 gap-y-1 text-sm">
							{rest
								.filter((column) => !column.hideOnMobile)
								.map((column) => (
									<div key={column.key} className="contents">
										<dt className="text-muted-foreground">{column.header}</dt>
										<dd className="min-w-0 text-right text-foreground">{column.cell(row)}</dd>
									</div>
								))}
						</dl>
					</li>
				))}
			</ul>
		</Card>
	);
}
