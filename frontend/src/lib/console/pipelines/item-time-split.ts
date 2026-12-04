/** How much work, parked wait and recorded elapsed time did each day measure? */
import { group, mean } from 'd3-array';
import type { Row } from '../../data/ledger';
import type { SeriesInput } from '../../charts/d3/dateSeries';
import { readoutOf } from '../../charts/readout';
import { durationCohort, DURATION_DETAILS } from '../duration-cohort';
import { formatNumber, type NumberFormatConfig } from '../../number-format';
import { SERIES_TOKENS } from '../series-tokens';
import { articleClocks } from './article-clocks';

function dailyMean(readings: readonly (number | null)[]) {
	const measured = readings.flatMap((value) => value ?? []);
	return { timed: measured.length, value: mean(measured) ?? null };
}

export function nativeTimeSplit(rows: readonly Row[], calendar?: readonly string[]) {
	const split = durationCohort(rows, calendar ?? [...new Set(rows.map((row) => String(row.date)))].sort());
	const byDay = group(rows, (row) => row.date);
	const days = split.days.map((day) => {
		const clocks = (byDay.get(day.date) ?? []).map(articleClocks);
		return { ...day, wait: dailyMean(clocks.map((clock) => clock.queueMs)),
			elapsed: dailyMean(clocks.map((clock) => clock.elapsedMs)) };
	});
	const wait = {
		label: 'Parked wait', token: SERIES_TOKENS['queue-wait'],
		points: days.map(({ date, wait }) => ({ date, value: wait.value }))
	} satisfies SeriesInput;
	const elapsed = {
		label: 'Recorded elapsed', token: SERIES_TOKENS['recorded-elapsed'], marker: 'open',
		points: days.map(({ date, elapsed }) => ({ date, value: elapsed.value }))
	} satisfies SeriesInput;
	return { ...split, days, reconciliation: { ...split.reconciliation, companions: [wait, elapsed] as const } };
}

export function timeSplitReadout(split: ReturnType<typeof nativeTimeSplit>, numberFormat: NumberFormatConfig) {
	const seconds = (value: number) => `${formatNumber(value / 1000, numberFormat, { si: false })} s`;
	const exact = (value: number) => formatNumber(value, numberFormat, { exact: true });
	const { work, overlap, companions: [wait, elapsed] } = split.reconciliation;
	const clockReading = (series: SeriesInput, key: 'wait' | 'elapsed') => ({
		label: series.label,
		swatch: series.points.some(({ value }) => value !== null) ? `var(${series.token})` : null,
		swatchStyle: series.marker === 'open' ? 'outline' as const : undefined,
		values: split.days.map((day) => {
			if (day.recorded === 0) return null;
			const { value, timed } = day[key];
			return `${value === null ? 'Not measured' : seconds(value)} (${exact(timed)} of ${exact(day.recorded)})`;
		}),
		format: seconds
	});
	return readoutOf({
		type: 'dateSeries', columns: split.days.map((day) => day.date),
		series: [
			...[...split.series, work, overlap].map((series) => ({
				label: series.label, swatch: `var(${series.token})`, values: series.points.map((point) => point.value), format: seconds
			})),
			clockReading(wait, 'wait'),
			clockReading(elapsed, 'elapsed'),
			...DURATION_DETAILS.flatMap(([, label], index) => split.days.some((day) => day.details[index].timed > 0) ? [{
				label, swatch: null,
				values: split.days.map((day) => day.details[index].value), format: seconds,
				note: 'detail, not added'
			}] : []),
			{ label: 'Complete clocks', swatch: null, values: split.days.map((day) => day.count),
				format: (value: number, column: number) => `${exact(value)} of ${exact(split.days[column].recorded)}` }
		], notMeasured: 'Not measured for the complete cohort',
		notMeasuredAt: split.days.map(({ recorded }) => recorded === 0 ? 'No articles recorded' : null),
		resting: 'newest'
	});
}
