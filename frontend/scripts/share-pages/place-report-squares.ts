/** Which column of the card's day chart holds each report, and in whose colour? */
import type { Report } from './select-shared-stories';

export interface ReportColumn {
	/** The UTC hour the column starts at, or `earlier` / `later` for a report outside the day. */
	label: string;
	/** One entry per report, earliest first: its newsroom's index in first-report order. */
	squares: number[];
}

const HOUR_MS = 3_600_000;

/** A report with no recorded time is counted among the newsrooms but drawn nowhere. */
export function placeReportSquares(date: string, reports: readonly Report[], hoursPerColumn: number): ReportColumn[] {
	const start = Date.parse(`${date}T00:00:00Z`);
	const timed = reports
		.flatMap((report) => report.published_at === null ? [] : [{ newsroom: report.newsroom, at: Date.parse(report.published_at) }])
		.sort((a, b) => a.at - b.at);
	const order = new Map<string, number>();
	for (const { newsroom } of timed) if (!order.has(newsroom)) order.set(newsroom, order.size);

	const columns: ReportColumn[] = Array.from({ length: 24 / hoursPerColumn }, (_, index) => ({
		label: String(index * hoursPerColumn).padStart(2, '0'),
		squares: []
	}));
	const earlier: ReportColumn = { label: 'earlier', squares: [] };
	const later: ReportColumn = { label: 'later', squares: [] };
	for (const { newsroom, at } of timed) {
		const hours = (at - start) / HOUR_MS;
		const column = hours < 0 ? earlier : hours >= 24 ? later : columns[Math.floor(hours / hoursPerColumn)]!;
		column.squares.push(order.get(newsroom)!);
	}
	return [...(earlier.squares.length > 0 ? [earlier] : []), ...columns, ...(later.squares.length > 0 ? [later] : [])];
}
