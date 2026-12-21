/** Draw the three Summaries timelines on one aligned UTC frame. */
import { dateSeries, type DateSeriesOptions, type SeriesInput } from '../../charts/d3/dateSeries';
import type { ModelRule } from '../../charts/d3/model-rule';
import type { InputDay } from './summary-input-days';
import type { InputCutDay } from './article-input-cuts';
import { inputCutPaint, reductionPercent } from './summary-input-readout';

/** These marks occupy the same centre columns; only a fraction of each band is filled. */
const DAY_PAD = 0.34;
const INPUT_POOL_RULE: ModelRule = { declined: 'Daily word distributions can pool runs with different summary settings.' };
const COMPRESSION_POOL_RULE: ModelRule = { declined: 'Daily compression describes the recorded article mix, not a model comparison.' };
const CUT_DATA_RULE: ModelRule = { declined: 'Each cut comes from two recorded lengths, not from current model settings.' };

export type InputTimelinesOptions = Pick<DateSeriesOptions, 'frame' | 'density' | 'valueTicks' | 'number_format'>;

export function inputTimelines(calendar: readonly string[], inputs: ReadonlyMap<string, InputDay>,
	cuts: ReadonlyMap<string, InputCutDay>, feeds: readonly { id: string; label: string }[], cap: number,
	options: InputTimelinesOptions) {
	const observed = calendar.flatMap((date) => cuts.get(date)?.caps ?? []);
	const cursor = calendar.map((date) => ({ date, value: inputs.get(date)?.compression ?? null }));
	const reductions = cursor.flatMap(({ value }) => value === null ? [] : [value]);
	const compressionLow = Math.min(0, ...reductions);
	const compressionLog = reductions.length > 0 && reductions.every((value) => value > 0);
	const hasWords = inputs.size > 0 || observed.length > 0;
	const shared = { ...options, padding: DAY_PAD };
	const words = hasWords ? dateSeries([{
		label: 'Evaluated input words', token: '--chart-measure',
		// The boxes own every measured mark; the date series only lays out their columns.
		points: calendar.map((date) => ({ date, value: null }))
	}], {
		...shared,
		rule: INPUT_POOL_RULE,
		logExtent: [...inputs.values()].flatMap(({ min, max }) => [min, max]).concat(observed, cap > 0 ? [cap] : [])
	}) : null;
	const compression = dateSeries([{
		label: 'Median compression', token: '--chart-measure', marker: 'none', unit: '%',
		points: cursor.map(({ date, value }) => ({ date, value: value === null ? null : value * 100 }))
	}], {
		...shared, rule: COMPRESSION_POOL_RULE, logCeiling: compressionLog ? 100 : undefined,
		valueFormat: (value) => reductionPercent(value, options.number_format)
	});
	const series: SeriesInput[] = feeds.map(({ id, label }, rank) => ({
		label, token: '--chart-measure', fill: inputCutPaint(rank),
		points: calendar.map((date) => ({
			date, value: cuts.get(date)?.counts.get(id) ?? null
		}))
	}));
	// A measured day with no ranked cuts has one neutral zero mark, even when the window found no ranked feed.
	series.push({
		label: 'No ranked cuts', token: '--chart-measure',
		points: calendar.map((date) => {
			const day = cuts.get(date);
			return day?.measured && !feeds.some(({ id }) => day.counts.has(id)) ? { date, value: 0 } : { date, value: null };
		})
	});
	const stacked = dateSeries(series, {
		...shared, rule: CUT_DATA_RULE, stacked: true, stackOrder: 'descending', stackTies: 'series',
		markBarZeros: true, integerTicks: true, allowEmptyColumns: cuts.size > 0
	});
	return { words, compression, stacked, compressionLow, compressionLog };
}
