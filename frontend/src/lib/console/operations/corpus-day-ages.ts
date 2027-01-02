/** How old was the corpus at the end of each UTC day that recorded it? */
import type { Row } from '../../data/slice-shapes';
import { numberOf } from '../voices/record';
import { corpusAgeColumns } from './corpus-run-rows';

/** Days since joining the corpus, over every article held after the day's last run that recorded it. */
export interface CorpusAge {
	readonly day: string;
	readonly articles: number;
	readonly min: number;
	readonly p25: number;
	readonly median: number;
	readonly p75: number;
	readonly max: number;
}

/** `runs` are valid receipts in observation order, so a later run of a day replaces an earlier one. */
export function corpusDayAges(runs: readonly Row[], calendar: readonly string[]): CorpusAge[] {
	const byDay = new Map<string, CorpusAge>();
	for (const run of runs) {
		const points = corpusAgeColumns.map((column) => numberOf(run[column]));
		const articles = numberOf(run.rows_after);
		if (articles === null || points.some((point) => point === null)) continue;
		const [min, p25, median, p75, max] = points as number[];
		byDay.set(String(run.date), { day: String(run.date), articles, min, p25, median, p75, max });
	}
	return calendar.flatMap((day) => byDay.get(day) ?? []);
}
