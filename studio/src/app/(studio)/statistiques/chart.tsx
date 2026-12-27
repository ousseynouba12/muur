"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { formatMoney } from "@studio/lib/format";
import { Card } from "@studio/ui/card";
import { cn } from "@/lib/utils";

export type ChartPoint = { key: string; label: string; values: number[] };
export type ChartUnit = { kind: "money"; currency: string } | { kind: "count"; label: string };

const TONES = ["text-foreground", "text-hibiscus"];

const full = (unit: ChartUnit, value: number) =>
	unit.kind === "money" ? formatMoney(value, unit.currency) : value.toLocaleString("fr-FR");

/** Short axis label: 150 000 → « 150 k », 1 200 000 → « 1,2 M ». */
const short = (value: number) =>
	new Intl.NumberFormat("fr-FR", { notation: "compact", maximumFractionDigits: 1 }).format(value);

/** About four round steps covering [min, max] (min ≤ 0 ≤ max). */
function ticks(min: number, max: number): number[] {
	const span = max - min || 1;
	const raw = span / 4;
	const magnitude = 10 ** Math.floor(Math.log10(raw));
	const step = [1, 2, 2.5, 5, 10].map((m) => m * magnitude).find((s) => s >= raw) ?? raw;
	const out: number[] = [];
	for (let v = Math.floor(min / step) * step; v <= max + step * 1e-9; v += step)
		out.push(Math.round(v * 100) / 100);
	const last = out[out.length - 1] ?? 0;
	if (last < max) out.push(last + step);
	return out;
}

/**
 * Bars per date (one or two series side by side). Values: vertical axis with units; exact figures
 * for a date by hovering, tapping, or focusing the chart and using the arrow keys (announced to
 * screen readers). Negative amounts go below the zero line. The same figures stay in a table.
 */
export function StatsChart({
	title,
	series,
	points,
	unit,
	testId,
}: {
	title: string;
	series: string[];
	points: ChartPoint[];
	unit: ChartUnit;
	testId?: string;
}) {
	const [active, setActive] = useState<number | null>(null);
	// Drawn at the container's real width so text stays readable on phones (no scaled-down drawing).
	const box = useRef<HTMLDivElement>(null);
	const [width, setWidth] = useState(720);
	useEffect(() => {
		const el = box.current;
		if (!el) return;
		const update = () => setWidth(Math.max(260, Math.round(el.clientWidth)));
		update();
		const observer = new ResizeObserver(update);
		observer.observe(el);
		return () => observer.disconnect();
	}, []);
	const hintId = useId();
	const values = points.flatMap((p) => p.values);
	const empty = values.every((v) => v === 0);
	const scale = ticks(Math.min(0, ...values), Math.max(0, ...values));
	const lo = scale[0] ?? 0;
	const hi = scale[scale.length - 1] ?? 1;
	const W = width;
	const H = width < 480 ? 220 : 240;
	const left = 44;
	const right = 6;
	const top = 24;
	const bottom = 28;
	const y = (v: number) => top + ((hi - v) / (hi - lo || 1)) * (H - top - bottom);
	const slot = (W - left - right) / Math.max(1, points.length);
	const barW = Math.max(2, Math.min(28, (slot * 0.7) / series.length));
	const labelEvery = Math.max(1, Math.ceil(56 / Math.max(1, slot)));
	const unitLabel = unit.kind === "money" ? unit.currency.replace("XOF", "F CFA") : unit.label;
	const current = active !== null ? points[active] : null;

	const onKey = (event: KeyboardEvent<SVGSVGElement>) => {
		if (!points.length) return;
		const last = points.length - 1;
		const next =
			event.key === "ArrowRight"
				? Math.min(last, (active ?? -1) + 1)
				: event.key === "ArrowLeft"
					? Math.max(0, (active ?? points.length) - 1)
					: event.key === "Home"
						? 0
						: event.key === "End"
							? last
							: event.key === "Escape"
								? null
								: undefined;
		if (next === undefined) return;
		event.preventDefault();
		setActive(next);
	};

	return (
		<Card data-testid={testId} className="p-4 sm:p-5">
			<div className="mb-2 flex flex-wrap items-center justify-between gap-2">
				<h2 className="text-sm font-semibold text-foreground">{title}</h2>
				<ul className="flex flex-wrap gap-3 text-xs text-muted-foreground">
					{series.map((name, i) => (
						<li key={name} className="inline-flex items-center gap-1.5">
							<span
								className={cn("inline-block h-2.5 w-2.5 rounded-sm bg-current", TONES[i])}
								aria-hidden="true"
							/>
							{name}
						</li>
					))}
				</ul>
			</div>
			{empty ? (
				<p className="py-10 text-center text-sm text-muted-foreground">Aucune activité sur cette période.</p>
			) : (
				<>
					<p
						className="mb-1 min-h-[2.5rem] text-xs text-muted-foreground sm:min-h-[1.25rem]"
						aria-live="polite"
						data-testid={testId ? `${testId}-readout` : undefined}
					>
						{current ? (
							<>
								<span className="font-medium text-foreground">{current.label}</span>
								{" — "}
								{series.map((name, i) => `${name} : ${full(unit, current.values[i] ?? 0)}`).join(" · ")}
							</>
						) : (
							<span id={hintId}>
								Touchez ou survolez une date pour voir ses valeurs (au clavier : flèches gauche et droite).
							</span>
						)}
					</p>
					<div ref={box} className="w-full">
						<svg
							viewBox={`0 0 ${W} ${H}`}
							width={W}
							height={H}
							role="group"
							tabIndex={0}
							aria-label={`${title}. Unité : ${unitLabel}. Flèches gauche et droite pour parcourir les dates.`}
							aria-describedby={hintId}
							onKeyDown={onKey}
							onMouseLeave={() => setActive(null)}
							className="block max-w-full touch-manipulation rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
						>
							<text x={4} y={11} fontSize="11" className="fill-current text-muted-foreground">
								{unitLabel}
							</text>
							{scale.map((v) => (
								<g key={v}>
									<line
										x1={left}
										x2={W - right}
										y1={y(v)}
										y2={y(v)}
										stroke="currentColor"
										strokeWidth={v === 0 ? 1.25 : 0.5}
										strokeDasharray={v === 0 ? undefined : "3 4"}
										className={v === 0 ? "text-muted-foreground" : "text-border"}
									/>
									<text
										x={left - 6}
										y={y(v) + 4}
										textAnchor="end"
										fontSize="11"
										className="fill-current tabular-nums text-muted-foreground"
									>
										{short(v)}
									</text>
								</g>
							))}
							{points.map((p, index) => {
								const x0 = left + index * slot;
								const bars = x0 + (slot - barW * series.length) / 2;
								return (
									<g key={p.key}>
										{active === index ? (
											<rect
												x={x0}
												y={top}
												width={slot}
												height={H - top - bottom}
												className="fill-current text-secondary"
											/>
										) : null}
										{p.values.map((v, i) => (
											<rect
												key={i}
												x={bars + i * barW}
												y={Math.min(y(v), y(0))}
												width={barW - 1}
												height={Math.max(v === 0 ? 0 : 1, Math.abs(y(v) - y(0)))}
												rx="2"
												className={TONES[i]}
												fill="currentColor"
											/>
										))}
										{index % labelEvery === 0 ? (
											<text
												x={x0 + slot / 2}
												y={H - 8}
												textAnchor="middle"
												fontSize="11"
												className="fill-current text-muted-foreground"
											>
												{p.label}
											</text>
										) : null}
										{/* Hit area for the whole date column (pointer and touch). */}
										<rect
											x={x0}
											y={top}
											width={slot}
											height={H - top}
											fill="transparent"
											onMouseEnter={() => setActive(index)}
											onClick={() => setActive(index)}
											data-testid={testId ? `${testId}-col-${index}` : undefined}
										/>
									</g>
								);
							})}
						</svg>
					</div>
				</>
			)}
			<details className="mt-2 text-xs text-muted-foreground">
				<summary className="cursor-pointer select-none rounded-sm hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
					Voir les données
				</summary>
				<table className="mt-2 w-full text-left tabular-nums">
					<caption className="sr-only">{title}</caption>
					<thead>
						<tr>
							<th scope="col" className="py-1 font-medium">
								Date
							</th>
							{series.map((name) => (
								<th key={name} scope="col" className="py-1 text-right font-medium">
									{name}
								</th>
							))}
						</tr>
					</thead>
					<tbody>
						{points.map((p) => (
							<tr key={p.key} className="border-t border-border">
								<th scope="row" className="py-1 font-normal">
									{p.label}
								</th>
								{p.values.map((v, i) => (
									<td key={i} className="py-1 text-right">
										{full(unit, v)}
									</td>
								))}
							</tr>
						))}
					</tbody>
				</table>
			</details>
		</Card>
	);
}
