"use client";

import { useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { PERIOD_PRESETS, type Period, type PeriodPreset } from "@studio/lib/analytics/period";
import { Button } from "@studio/ui/button";

/** Shared period selection: presets, or a custom range (local dates, Africa/Dakar). */
export function PeriodPicker({ period }: { period: Period }) {
	const router = useRouter();
	const pathname = usePathname();
	const [preset, setPreset] = useState<PeriodPreset>(period.preset);
	const [from, setFrom] = useState(period.fromDate);
	const [to, setTo] = useState(period.toDate);

	const go = (next: PeriodPreset, du?: string, au?: string) => {
		const params = new URLSearchParams({ periode: next });
		if (next === "perso" && du && au) {
			params.set("du", du);
			params.set("au", au);
		}
		router.push(`${pathname}?${params.toString()}`);
	};

	return (
		<form
			className="flex flex-wrap items-end gap-2"
			onSubmit={(event) => {
				event.preventDefault();
				go("perso", from, to);
			}}
		>
			<div className="flex flex-col gap-1">
				<label htmlFor="stats-period" className="text-xs font-medium text-muted-foreground">
					Période
				</label>
				<select
					id="stats-period"
					value={preset}
					onChange={(event) => {
						const next = event.target.value as PeriodPreset;
						setPreset(next);
						if (next !== "perso") go(next);
					}}
					className="bg-surface h-10 rounded-md border border-input px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
				>
					{PERIOD_PRESETS.map((option) => (
						<option key={option.key} value={option.key}>
							{option.label}
						</option>
					))}
				</select>
			</div>
			{preset === "perso" ? (
				<>
					<div className="flex flex-col gap-1">
						<label htmlFor="stats-from" className="text-xs font-medium text-muted-foreground">
							Du
						</label>
						<input
							id="stats-from"
							type="date"
							value={from}
							min={period.minDate}
							max={to}
							onChange={(event) => setFrom(event.target.value)}
							className="bg-surface h-10 rounded-md border border-input px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
						/>
					</div>
					<div className="flex flex-col gap-1">
						<label htmlFor="stats-to" className="text-xs font-medium text-muted-foreground">
							Au
						</label>
						<input
							id="stats-to"
							type="date"
							value={to}
							min={from}
							max={period.maxDate}
							onChange={(event) => setTo(event.target.value)}
							className="bg-surface h-10 rounded-md border border-input px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
						/>
					</div>
					<Button type="submit" size="sm" variant="outline-solid" className="h-10">
						Appliquer
					</Button>
				</>
			) : null}
		</form>
	);
}
