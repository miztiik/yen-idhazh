/** Where does each report's square sit on a card's small day line? */

export interface Square {
	/** Index into the reports handed in. */
	report: number;
	column: number;
	level: number;
}

export interface SquareStack {
	columns: number;
	/** A column of its own, before the day's, for reports filed the evening before. */
	eveningBefore: boolean;
	rows: number;
	squares: Square[];
	/** A column too tall for the card says how many more it holds, in its top place. */
	overflow: { column: number; level: number; count: number }[];
}

/** Reports without a time have no place on a time line and are left out. */
export function stackSquares(
	times: readonly (string | null)[],
	date: string,
	slotHours: number,
	columnMax: number
): SquareStack {
	const dayStart = Date.parse(`${date}T00:00:00Z`);
	const slots = Math.ceil(24 / slotHours);
	const before: number[] = [];
	const day: number[][] = Array.from({ length: slots }, () => []);
	times.forEach((time, index) => {
		const since = time === null ? Number.NaN : Date.parse(time) - dayStart;
		if (Number.isNaN(since)) return;
		if (since < 0) before.push(index);
		else day[Math.min(slots - 1, Math.floor(since / (slotHours * 3_600_000)))]!.push(index);
	});
	const columns = before.length > 0 ? [before, ...day] : day;

	const squares: Square[] = [];
	const overflow: SquareStack['overflow'] = [];
	let rows = 1;
	columns.forEach((reports, column) => {
		const shown = reports.length > columnMax ? reports.slice(0, columnMax - 1) : reports;
		shown.forEach((report, level) => squares.push({ report, column, level }));
		const more = reports.length - shown.length;
		if (more > 0) overflow.push({ column, level: shown.length, count: more });
		rows = Math.max(rows, shown.length + (more > 0 ? 1 : 0));
	});
	return { columns: columns.length, eveningBefore: before.length > 0, rows, squares, overflow };
}
