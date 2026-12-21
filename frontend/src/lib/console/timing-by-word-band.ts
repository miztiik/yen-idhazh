/** How does daily timing compare with the typical day for the same length band? */
import { median, quantile, quantileSorted } from 'd3-array';
import type { Row } from '../data/ledger';
import { utcInstant } from './pipelines/article-clocks';
import { finiteCell, nearestRank } from './rates';

const QUARTILES = [0.25, 0.5, 0.75] as const;

interface TimingRules {
	minSamples: number;
	/** Omit fixed cuts to derive up to four bands once from the visible window. */
	cuts?: readonly number[];
	today: string;
	unreliableDays?: ReadonlySet<string>;
}

export function timingByWordBand(rows: readonly Row[], dates: readonly string[], clock: 'write' | 'check', rules: TimingRules) {
	const { minSamples, today, unreliableDays } = rules;
	if (!Number.isSafeInteger(minSamples) || minSamples < 1) throw new Error('Timing needs a positive whole sample floor.');
	const indices = new Map(dates.map((date, index) => [date, index]));
	const readings = rows.flatMap((row) => {
		const ms = finiteCell(clock === 'write' ? row.summarize_ms : row.score_ms);
		const words = finiteCell(clock === 'write' ? row.source_words : row.summary_words);
		const at = utcInstant(clock === 'write' ? row.item_ended_at : row.scored_at);
		if (ms === null || ms <= 0 || words === null || !Number.isSafeInteger(words) || words < 0 || at === null) return [];
		const index = indices.get(new Date(at).toISOString().slice(0, 10));
		return index === undefined ? [] : [{ index, words, ms }];
	});
	const lengths = readings.map(({ words }) => words).sort((a, b) => a - b);
	const max = lengths.at(-1);
	const cuts = rules.cuts ?? [...new Set(QUARTILES.flatMap((fraction) => {
		const value = quantileSorted(lengths, fraction);
		return value === undefined || max === undefined || Math.floor(value) >= max ? [] : [Math.floor(value)];
	}))];
	if (cuts.some((value, i) => !Number.isSafeInteger(value) || value < 0 || (i > 0 && value <= cuts[i - 1]))) {
		throw new Error('Word band boundaries must be ascending nonnegative integers.');
	}
	const bands = [...cuts, null].map((high, index) => ({
		low: index === 0 ? 0 : cuts[index - 1] + 1, high, byDay: dates.map<number[]>(() => [])
	}));
	for (const { index, words, ms } of readings) {
		const band = bands.find(({ high }) => high === null || words <= high)!;
		band.byDay[index].push(ms);
	}
	const result = bands.map(({ low, high, byDay }) => {
		const cells = dates.map((date, index) => {
			const values = byDay[index];
			const primary = nearestRank(values, clock === 'write' ? 0.9 : 0.5);
			const partial = date >= today || (unreliableDays?.has(date) ?? false);
			return { date, primary, count: values.length, p95: clock === 'check' ? nearestRank(values, 0.95) : null, partial };
		});
		const qualified = cells.flatMap(({ primary, count, partial }) => primary !== null && count >= minSamples && !partial
			? [primary] : []);
		const reference = qualified.length > 1 ? median(qualified) ?? null : null;
		return {
			low, high, reference, referenceDays: qualified.length,
			cells: cells.map((cell) => ({
				...cell, change: cell.primary !== null && reference !== null && cell.count >= minSamples && !cell.partial
					? cell.primary / reference - 1 : null
			}))
		};
	});
	// Keep large outliers visible as numbers without washing out the other cells.
	const movements = result.flatMap(({ cells }) => cells.flatMap(({ change }) =>
		change === null || change === 0 ? [] : [Math.abs(change)]));
	const extent = quantile(movements, 0.9) ?? 0;
	return { bands: result, extent, measured: readings.length };
}
