<script lang="ts">
	import { useNumberFormat } from '$lib/number-format-context';
	import { formatNumber } from '$lib/number-format';
	import { longDate, shortDate } from '$lib/format';
	import { chartWidth, observeWidth } from '$lib/charts/frame';
	import { useChartFrame } from '$lib/charts/label-context';
	import { readoutOf } from '$lib/charts/readout';
	import { dateSeries } from '$lib/charts/d3/dateSeries';
	import DateSeries from '$lib/charts/d3/DateSeries.svelte';
	import { emptyState } from '$lib/charts/d3/empty';
	import { daysBetween } from '$lib/data/slice';
	import type { ChartConfig } from '$lib/server/config';
	import { evidenceOf, rowsOf, type Answer } from '../voices/record';
	import { utcSpan } from '../window-coverage';
	import type { Range } from '../queries/window';
	import { groupingDays, groupingReadings, groupingSetup, summarizeGrouping } from './story-grouping';

	let { answer, range, chart }: { answer: Answer; range: Range | null; chart: ChartConfig } = $props();
	const numberFormat = useNumberFormat();
	const count = (value: number) => formatNumber(value, numberFormat, { exact: true });
	const frame = useChartFrame(() => chart);
	let measured = $state<number | null>(null);
	const box = $derived(frame(chartWidth(measured, chart.width_px), chart.height_px));
	const readings = $derived(groupingReadings(rowsOf(answer)) ?? []);
	const last = $derived(readings.at(-1)?.date);
	const dates = $derived(range === null ? [] : daysBetween(range.from, range.to));
	const days = $derived(groupingDays(readings, dates));
	const totals = $derived(summarizeGrouping(readings));
	const lost = $derived(new Set(answer !== 'pending' && 'lostDays' in answer ? answer.lostDays : []));
	const notes = $derived(evidenceOf(answer, range));
	const groupedLine = { label: 'Articles in story groups', token: '--chart-measure' } as const;
	const largestLine = { label: 'Largest group (articles)', token: '--chart-3', lineStyle: 'dotted', marker: 'open' } as const;
	const setupChange = 'First recorded day with a different grouping setup';
	const rule = $derived({
		note: null,
		changes: readings.flatMap((row, i) => i > 0 && groupingSetup(row) !== groupingSetup(readings[i - 1])
			? [{ date: row.date, kind: 'settings' as const, words: setupChange }]
			: [])
	});
	const geometry = $derived(dateSeries([
		{ ...groupedLine, points: days.map(({ date, grouped }) => ({ date, value: grouped })) },
		{ ...largestLine, points: days.map(({ date, largest }) => ({ date, value: largest })) }
	], {
		frame: box, integerTicks: true,
		density: chart.tick_density, valueTicks: 4, padding: 0.2, number_format: numberFormat, rule
	}));
	const readout = $derived(readoutOf({
		type: 'dateSeries', columns: dates.map((date) => `${shortDate(date)} UTC`), resting: 'newest',
		series: [
			{ label: groupedLine.label, swatch: `var(${groupedLine.token})`, values: days.map(({ grouped }) => grouped), format: count },
			{ label: largestLine.label, swatch: `var(${largestLine.token})`, swatchStyle: 'outline', values: days.map(({ largest }) => largest), format: count },
			{ label: 'Published', swatch: null, values: days.map(({ published }) => published), format: count },
			{ label: 'Assessed', swatch: null, values: days.map(({ assessed }) => assessed), format: count },
			{ label: 'Story groups', swatch: null, values: days.map(({ groups }) => groups), format: count }
		],
		notMeasured: 'No observation',
		notMeasuredAt: days.map(({ date, published, assessed }) => {
			if (lost.has(date)) return 'Record lost';
			if (published === 0) return 'No articles published';
			if (assessed === 0) return 'No articles assessed';
			return null;
		}),
		events: { lines: dates.map((day) => rule.changes.some((change) => change.date === day)
			? [{ label: 'Grouping setup', value: setupChange, swatch: 'var(--color-text-tertiary)' }]
			: []) }
	}));
	const empty = $derived.by(() => {
		if (answer === 'pending') return emptyState('loading');
		if (answer.state === 'missing') return emptyState('missing', 'No grouping observations have been published yet.');
		if (answer.state === 'unreachable') {
			const at = 'at' in answer ? ` for ${longDate(answer.at)} UTC` : '';
			const missing = 'fault' in answer && answer.fault === 'day-missing';
			return emptyState('unreachable', missing ? `No grouping record was listed${at}.` : `The grouping record could not be read${at}.`);
		}
		if (range === null) return emptyState('quiet', 'There is no published digest date to read.');
		if (readings.length && totals.published === 0) return emptyState('quiet', 'No articles were published on the recorded dates.');
		if (readings.length && totals.assessed === 0) return emptyState('quiet', 'No published articles were assessed on the recorded dates.');
		return emptyState('quiet', 'No grouping observations are available for this period.');
	});
</script>

<p>Related articles share one card in the digest. Every article stays published and shareable.</p>
{#if totals.share !== null}
	<p data-lede data-grouping-total>{count(totals.grouped)} of {count(totals.assessed)} assessed articles were in story groups
		({formatNumber(totals.share * 100, numberFormat, { si: false })}%).</p>
	<p data-comparison="Article counts by UTC day">Daily article counts: solid for all story groups, dotted for the largest group.</p>
{/if}
{#if range !== null && answer !== 'pending'}
	<p data-grouping-coverage>{count(readings.length)} of {count(range.asked)} dates with observations
		({utcSpan({ start: range.from, end: range.to })}).
		{#if last !== undefined}
			{count(totals.assessed)} of {count(totals.published)} published articles assessed on those dates.
			Latest observation: {longDate(last)} UTC.
		{/if}
	</p>
{/if}
{#if notes.length}
	<p data-record-note><strong>Partial record.</strong> {notes.join(' ')}</p>
{/if}
{#if rule.changes.length && geometry !== null}
	<p data-record-note>Dashed line: {setupChange}.</p>
{/if}
<div use:observeWidth={(width) => (measured = width)}>
	<DateSeries {geometry} {readout} {empty} name="merged-stories" label="Articles in story groups and largest group size by UTC date"
		width={box.width} height={box.height} readoutMaxShare={chart.readout_max_share} />
</div>
{#if totals.largest !== null}
	<p>Largest recorded group: {count(totals.largest.largest_group_size)} articles, including the lead article,
		on {longDate(totals.largest.date)} UTC.</p>
{/if}
