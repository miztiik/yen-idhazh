/** Where do the reports, hour marks and day names sit on an opened story's time line? */

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

export interface DayLine {
	/** The line runs from this instant to the end of the edition's day. */
	start: number;
	end: number;
}

/** The edition's day, or from the six-hour mark before the first report when that is earlier. */
export function daySpan(times: readonly number[], date: string): DayLine {
	const dayStart = Date.parse(`${date}T00:00:00Z`);
	const first = Math.min(dayStart, ...times);
	return { start: first < dayStart ? Math.floor(first / (6 * HOUR_MS)) * 6 * HOUR_MS : dayStart, end: dayStart + DAY_MS };
}

/** 0 at the line's start, 1 at its end. */
export const share = (line: DayLine, at: number): number =>
	Math.min(1, Math.max(0, (at - line.start) / (line.end - line.start)));

/** Dots that would overlap go up a row; `lefts` must be in time order. */
export function stackDots(lefts: readonly number[], size: number, gap = 2): number[] {
	const rowEnds: number[] = [];
	return lefts.map((left) => {
		let level = rowEnds.findIndex((end) => left - end >= size + gap);
		if (level < 0) level = rowEnds.length;
		rowEnds[level] = left;
		return level;
	});
}

/** Every midnight inside the line. */
export function midnights(line: DayLine): number[] {
	const marks: number[] = [];
	for (let at = Math.floor(line.start / DAY_MS) * DAY_MS + DAY_MS; at < line.end; at += DAY_MS) marks.push(at);
	return marks;
}

/** Hour marks every six hours, or every twelve on a line longer than two days. */
export function hourMarks(line: DayLine): { at: number; label: string }[] {
	const step = (line.end - line.start > 2 * DAY_MS ? 12 : 6) * HOUR_MS;
	const marks: { at: number; label: string }[] = [];
	for (let at = Math.ceil(line.start / step) * step; at <= line.end; at += step) {
		marks.push({ at, label: at === line.end ? '24' : String(new Date(at).getUTCHours()).padStart(2, '0') });
	}
	return marks;
}

/** Each day's stretch of the line. */
export function daysOn(line: DayLine): { date: string; from: number; to: number }[] {
	const days: { date: string; from: number; to: number }[] = [];
	for (let at = Math.floor(line.start / DAY_MS) * DAY_MS; at < line.end; at += DAY_MS) {
		days.push({
			date: new Date(at).toISOString().slice(0, 10),
			from: Math.max(at, line.start),
			to: Math.min(at + DAY_MS, line.end)
		});
	}
	return days;
}
