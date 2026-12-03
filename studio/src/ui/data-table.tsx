import type { ReactNode } from "react";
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
 */
export function DataTable<Row>({
	caption,
	columns,
	rows,
	rowKey,
	empty,
}: {
	caption: string;
	columns: readonly DataColumn<Row>[];
	rows: readonly Row[];
	rowKey: (row: Row) => string;
	empty: ReactNode;
}) {
	if (rows.length === 0) return <Card>{empty}</Card>;
	const [first, ...rest] = columns;

	return (
		<Card className="overflow-hidden">
			<table className="hidden w-full text-sm md:table">
				<caption className="sr-only">{caption}</caption>
				<thead>
					<tr className="border-b border-border text-left">
						{columns.map((column) => (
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
					{rows.map((row) => (
						<tr key={rowKey(row)} className="border-b border-border last:border-0 hover:bg-accent/40">
							{columns.map((column) => (
								<td
									key={column.key}
									className={cn(
										"px-4 py-3 align-middle text-foreground",
										column.align === "right" && "text-right",
										column.className,
									)}
								>
									{column.cell(row)}
								</td>
							))}
						</tr>
					))}
				</tbody>
			</table>

			<ul className="divide-y divide-border md:hidden" aria-label={caption}>
				{rows.map((row) => (
					<li key={rowKey(row)} className="space-y-1.5 p-4">
						{first ? <div className="font-medium text-foreground">{first.cell(row)}</div> : null}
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
