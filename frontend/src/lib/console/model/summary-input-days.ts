/** What input lengths and word reductions were measured on each UTC evaluation day? */
import { quantileSorted } from 'd3-array';
import type { Row } from '../../data/slice-shapes';
import { numberOf } from '../voices/record';

export interface InputDay {
	date: string; count: number; min: number; p25: number; median: number;
	p75: number; max: number; compression: number;
}

export function wordCount(value: Row[string] | undefined): number | null {
	const words = numberOf(value);
	return words !== null && Number.isSafeInteger(words) ? words : null;
}

export function summaryInputDays(rows: readonly Row[], calendar: readonly string[]): Map<string, InputDay> {
	const groups = new Map(calendar.map((date) => [date, { lengths: [] as number[], reductions: [] as number[] }]));
	for (const row of rows) {
		const day = typeof row.date === 'string' ? groups.get(row.date) : undefined;
		const input = wordCount(row.source_words);
		const summary = wordCount(row.summary_words);
		if (day === undefined || !input || !summary) continue;
		day.lengths.push(input);
		day.reductions.push(1 - summary / input);
	}
	const measured = new Map<string, InputDay>();
	for (const [date, { lengths, reductions }] of groups) {
		if (lengths.length === 0) continue;
		lengths.sort((a, b) => a - b);
		reductions.sort((a, b) => a - b);
		measured.set(date, {
			date, count: lengths.length, min: lengths[0], max: lengths[lengths.length - 1],
			p25: quantileSorted(lengths, 0.25)!, median: quantileSorted(lengths, 0.5)!,
			p75: quantileSorted(lengths, 0.75)!, compression: quantileSorted(reductions, 0.5)!
		});
	}
	return measured;
}
