/** Calendar boundaries in a business timezone (pure; no external date library). */

function wallClockParts(instant: Date, timeZone: string) {
	const parts = new Intl.DateTimeFormat("en-US", {
		timeZone,
		hourCycle: "h23",
		year: "numeric",
		month: "2-digit",
		day: "2-digit",
		hour: "2-digit",
		minute: "2-digit",
		second: "2-digit",
	}).formatToParts(instant);
	const get = (type: string) => Number(parts.find((part) => part.type === type)?.value);
	return {
		year: get("year"),
		month: get("month"),
		day: get("day"),
		hour: get("hour"),
		minute: get("minute"),
		second: get("second"),
	};
}

/** Offset (ms) of `timeZone` from UTC at `instant`. */
function offsetMs(instant: Date, timeZone: string): number {
	const p = wallClockParts(instant, timeZone);
	return (
		Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) -
		Math.floor(instant.getTime() / 1000) * 1000
	);
}

/** UTC instant of local midnight on the 1st of the month containing `now`, in `timeZone`. */
export function startOfMonthInZone(now: Date, timeZone: string): Date {
	const { year, month } = wallClockParts(now, timeZone);
	const guess = Date.UTC(year, month - 1, 1);
	let instant = guess - offsetMs(new Date(guess), timeZone);
	instant = guess - offsetMs(new Date(instant), timeZone); // second pass: DST-safe
	return new Date(instant);
}

/** UTC instant of local midnight of `isoDate` (YYYY-MM-DD) in `timeZone`. */
export function startOfDayInZone(isoDate: string, timeZone: string): Date {
	const [year = 0, month = 1, day = 1] = isoDate.split("-").map(Number);
	const guess = Date.UTC(year, month - 1, day);
	let instant = guess - offsetMs(new Date(guess), timeZone);
	instant = guess - offsetMs(new Date(instant), timeZone);
	return new Date(instant);
}

/** "décembre 2026" for the month containing `now` in `timeZone`. */
export function monthLabel(now: Date, timeZone: string, locale = "fr-FR"): string {
	return new Intl.DateTimeFormat(locale, { timeZone, month: "long", year: "numeric" }).format(now);
}
