/**
 * « Statistiques » periods (pure): presets, custom ranges and chart buckets, in the business time
 * zone (Africa/Dakar). Every range is [from, to) in UTC instants; « to » never passes « now ».
 * History is limited to LOOKBACK_DAYS: no period starts earlier (bounded reads, see service.ts).
 */
import { instantToZonedDateTime, startOfDayInZone, startOfMonthInZone } from "@studio/lib/metrics/time";

export const PERIOD_PRESETS = [
	{ key: "aujourdhui", label: "Aujourd'hui" },
	{ key: "hier", label: "Hier" },
	{ key: "7j", label: "7 derniers jours" },
	{ key: "30j", label: "30 derniers jours" },
	{ key: "mois", label: "Ce mois-ci" },
	{ key: "mois-dernier", label: "Mois dernier" },
	{ key: "3mois", label: "3 derniers mois" },
	{ key: "perso", label: "Période personnalisée" },
] as const;

export type PeriodPreset = (typeof PERIOD_PRESETS)[number]["key"];
export const DEFAULT_PRESET: PeriodPreset = "30j";
/** Furthest a period may start, in days before today (approved: 3 months). */
export const LOOKBACK_DAYS = 92;

export type Range = { from: number; to: number };
export type Period = Range & {
	preset: PeriodPreset;
	/** « du 1 déc. au 26 déc. 2026 » */
	label: string;
	/** True when a custom start was moved forward to the earliest allowed day. */
	clipped: boolean;
	/** Earliest and latest selectable days (for the form). */
	minDate: string;
	maxDate: string;
	/** The custom range as typed (for the form), local dates. */
	fromDate: string;
	toDate: string;
};

const DAY = 86_400_000;
const isoDate = (instant: number, timeZone: string) =>
	instantToZonedDateTime(new Date(instant), timeZone).slice(0, 10);
const addDays = (date: string, days: number) => {
	const [y = 0, m = 1, d = 1] = date.split("-").map(Number);
	return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
};
const startOf = (date: string, timeZone: string) => startOfDayInZone(date, timeZone).getTime();
const validDate = (value: unknown): value is string =>
	typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value));

function labelOf(range: Range, timeZone: string): string {
	const fmt = (instant: number) =>
		new Intl.DateTimeFormat("fr-FR", { timeZone, day: "numeric", month: "short", year: "numeric" }).format(
			new Date(instant),
		);
	const last = Math.max(range.from, range.to - 1);
	const a = fmt(range.from);
	const b = fmt(last);
	return a === b ? `le ${a}` : `du ${a} au ${b}`;
}

/**
 * Resolve a period from the URL. Unknown or invalid input falls back to the default preset; a
 * custom start older than the lookback is moved to the earliest allowed day (and says so).
 */
export function resolvePeriod(
	input: { periode?: string | null; du?: string | null; au?: string | null },
	now: number,
	timeZone: string,
): Period {
	const preset = (PERIOD_PRESETS.find((p) => p.key === input.periode)?.key ?? DEFAULT_PRESET) as PeriodPreset;
	const today = isoDate(now, timeZone);
	const todayStart = startOf(today, timeZone);
	const minDate = addDays(today, -LOOKBACK_DAYS);
	let clipped = false;
	let from: number;
	let to = now;
	switch (preset) {
		case "aujourdhui":
			from = todayStart;
			break;
		case "hier":
			from = startOf(addDays(today, -1), timeZone);
			to = todayStart;
			break;
		case "7j":
			from = startOf(addDays(today, -6), timeZone);
			break;
		case "mois":
			from = startOfMonthInZone(new Date(now), timeZone).getTime();
			break;
		case "mois-dernier": {
			const monthStart = startOfMonthInZone(new Date(now), timeZone).getTime();
			from = startOfMonthInZone(new Date(monthStart - DAY), timeZone).getTime();
			to = monthStart;
			break;
		}
		case "3mois":
			from = startOf(minDate, timeZone);
			break;
		case "perso": {
			const du = validDate(input.du) ? input.du : addDays(today, -29);
			let au = validDate(input.au) ? input.au : today;
			if (au > today) au = today;
			let [a, b] = du <= au ? [du, au] : [au, du];
			if (a < minDate) {
				a = minDate;
				clipped = true;
			}
			if (b < a) b = a;
			from = startOf(a, timeZone);
			to = Math.min(now, startOf(addDays(b, 1), timeZone));
			break;
		}
		default:
			from = startOf(addDays(today, -29), timeZone);
	}
	if (to <= from) to = from + 1;
	const range = { from, to };
	return {
		...range,
		preset,
		label: labelOf(range, timeZone),
		clipped,
		minDate,
		maxDate: today,
		fromDate: isoDate(from, timeZone),
		toDate: isoDate(to - 1, timeZone),
	};
}

export type Bucket = { key: string; label: string; from: number; to: number };
export type Granularity = "jour" | "semaine" | "mois";

/** Chart buckets: days up to 62 days, weeks (Monday) up to 26 weeks, else months. */
export function buckets(range: Range, timeZone: string): { granularity: Granularity; buckets: Bucket[] } {
	const days = Math.ceil((range.to - range.from) / DAY);
	const granularity: Granularity = days <= 62 ? "jour" : days <= 182 ? "semaine" : "mois";
	const first = isoDate(range.from, timeZone);
	const lastDay = isoDate(range.to - 1, timeZone);
	const out: Bucket[] = [];
	const short = (date: string, options: Intl.DateTimeFormatOptions) =>
		new Intl.DateTimeFormat("fr-FR", { timeZone: "UTC", ...options }).format(new Date(`${date}T12:00:00Z`));
	if (granularity === "jour") {
		for (let d = first; d <= lastDay; d = addDays(d, 1))
			out.push({
				key: d,
				label: short(d, { day: "numeric", month: "short" }),
				from: startOf(d, timeZone),
				to: startOf(addDays(d, 1), timeZone),
			});
	} else if (granularity === "semaine") {
		const weekday = (new Date(`${first}T12:00:00Z`).getUTCDay() + 6) % 7; // Monday = 0
		for (let d = addDays(first, -weekday); d <= lastDay; d = addDays(d, 7))
			out.push({
				key: d,
				label: `sem. du ${short(d, { day: "numeric", month: "short" })}`,
				from: startOf(d, timeZone),
				to: startOf(addDays(d, 7), timeZone),
			});
	} else {
		for (let m = `${first.slice(0, 7)}-01`; m <= lastDay; ) {
			const [y = 0, mo = 1] = m.split("-").map(Number);
			const next = new Date(Date.UTC(y, mo, 1)).toISOString().slice(0, 10);
			out.push({
				key: m.slice(0, 7),
				label: short(m, { month: "short", year: "numeric" }),
				from: startOf(m, timeZone),
				to: startOf(next, timeZone),
			});
			m = next;
		}
	}
	// Clip the outer buckets to the range.
	for (const bucket of out) {
		bucket.from = Math.max(bucket.from, range.from);
		bucket.to = Math.min(bucket.to, range.to);
	}
	return { granularity, buckets: out.filter((bucket) => bucket.to > bucket.from) };
}

export const inRange = (instant: number | null | undefined, range: Range) =>
	typeof instant === "number" && instant >= range.from && instant < range.to;
