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
	import { rowsOf, type Answer } from '../voices/record';
	import { utcSpan } from '../window-coverage';
	import type { Range } from '../queries/window';
	import { groupingReadings, groupingSetup, summarizeGrouping } from './story-grouping';

	let { answer, range, chart }: { answer: Answer; range: Range | null; chart: ChartConfig } = $props();
	const numberFormat = useNumberFormat();
	const count = (value: number) => formatNumber(value, numberFormat, { exact: true });
	const frame = useChartFrame(() => chart);
	let measured = $state<number | null>(null);
	const box = $derived(frame(chartWidth(measured, chart.width_px), chart.height_px));
	const readings = $derived(groupingReadings(rowsOf(answer)) ?? []);
	const first = $derived(readings[0]?.date);
	const last = $derived(readings.at(-1)?.date);
	const dates = $derived(first === undefined || last === undefined ? [] : daysBetween(first, last));
	const byDay = $derived(new Map(readings.map((row) => [row.date, row])));
	const assessed = (date: string) => {
		const row = byDay.get(date);
		return row !== undefined && row.items_grouping_eligible > 0 ? row : null;
	};
	const totals = $derived(summarizeGrouping(readings));
	const packed = $derived(answer !== 'pending' && 'lostDays' in answer ? answer : null);
	const lost = $derived(new Set(packed?.lostDays ?? []));
	const setAside = $derived(Object.values(packed?.setAside ?? {}).reduce((sum, value) => sum + value, 0));
	const values = $derived(dates.map((date) => assessed(date)?.items_folded ?? null));
	const setupChange = 'First recorded day with a different grouping setup';
	const rule = $derived({
		note: null,
		changes: readings.flatMap((row, i) => i > 0 && groupingSetup(row) !== groupingSetup(readings[i - 1])
			? [{ date: row.date, kind: 'settings' as const, words: setupChange }]
			: [])
	});
	const geometry = $derived(dateSeries([{
		label: 'Articles folded', token: '--chart-measure',
		points: dates.map((date, i) => ({ date, value: values[i] }))
	}], {
		frame: box, stacked: true, markBarZeros: true, integerTicks: true,
		density: chart.tick_density, valueTicks: 4, padding: 0.2, number_format: numberFormat, rule
	}));
	const readout = $derived(readoutOf({
		type: 'dateSeries', columns: dates.map((date) => `${shortDate(date)} UTC`), resting: 'newest',
		series: [
			{ label: 'Articles folded', swatch: 'var(--chart-measure)', values, format: count },
			{ label: 'Published', swatch: null, values: dates.map((day) => byDay.get(day)?.items_published ?? null), format: count },
			{ label: 'Assessed', swatch: null, values: dates.map((day) => byDay.get(day)?.items_grouping_eligible ?? null), format: count },
			{ label: 'Groups with folds', swatch: null, values: dates.map((day) => assessed(day)?.groups_with_folds ?? null), format: count },
			{ label: 'Largest group', swatch: null, values: dates.map((day) => {
				const row = assessed(day);
				return row === null ? null : row.largest_group_size || 'No group';
			}), format: count }
		],
		notMeasured: 'No observation',
		notMeasuredAt: dates.map((day) => {
			const row = byDay.get(day);
			if (lost.has(day)) return 'Record lost';
			if (row?.items_published === 0) return 'No articles published';
			if (row?.items_grouping_eligible === 0) return 'No articles assessed';
			return null;
		}),
		events: { lines: dates.map((day) => rule.changes.some((change) => change.date === day)
			? [{ label: 'Grouping setup', value: setupChange, swatch: 'var(--color-text-tertiary)' }]
			: []) }
	}));
	const empty = $derived.by(() => {
		if (answer === 'pending') return emptyState('loading');
		if (answer.state === 'missing') return emptyState('missing', 'Grouping records are not packed yet.');
		if (answer.state === 'unreachable') {
			const at = 'at' in answer ? ` for ${longDate(answer.at)} UTC` : '';
			const missing = 'fault' in answer && answer.fault === 'day-missing';
			return emptyState('unreachable', missing ? `No grouping record was listed${at}.` : `The grouping record could not be read${at}.`);
		}
		if (range === null) return emptyState('quiet', 'There is no published digest date to read.');
		if (packed?.through != null && range.from > packed.through) {
			return emptyState('quiet', 'The selected dates are newer than the packed grouping record.');
		}
		if (readings.length && totals.published === 0) return emptyState('quiet', 'No articles were published on the recorded dates.');
		if (readings.length && totals.assessed === 0) return emptyState('quiet', 'No published articles were assessed on the recorded dates.');
		return emptyState('quiet', 'No grouping observations are available for this period.');
	});
</script>

<p>Related articles share one card in the digest. Every article stays published and shareable.</p>
{#if totals.share !== null}
	<p data-lede data-grouping-total>{count(totals.folded)} of {count(totals.assessed)} assessed articles folded
		({formatNumber(totals.share * 100, numberFormat, { si: false })}%).</p>
	<p data-comparison="folded articles against assessed articles">Each column counts articles folded that UTC day.</p>
{/if}
{#if range !== null && answer !== 'pending'}
	<p data-grouping-coverage>{count(readings.length)} of {count(range.asked)} dates with observations
		({utcSpan({ start: range.from, end: range.to })}).
		{#if last !== undefined}
			{count(totals.assessed)} of {count(totals.published)} published articles assessed.
			Latest observation: {longDate(last)} UTC.
		{/if}
	</p>
{/if}
{#if packed !== null && range !== null}
	{#if packed.through !== null && packed.through < range.to}
		<p data-record-note>Packed through {longDate(packed.through)} UTC. Later dates are not packed yet.</p>
	{/if}
	{#if packed.first > range.from && packed.through !== null && packed.first <= packed.through}
		<p data-record-note>Earlier dates are outside the available grouping record.</p>
	{/if}
	{#if lost.size || setAside}
		<p data-record-note><strong>Partial record.</strong>
			{#if lost.size} Lost record: {[...lost].map(longDate).join(', ')} UTC. {/if}
			{#if setAside} {count(setAside)} record files were set aside unread. {/if}
		</p>
	{/if}
{/if}
{#if rule.changes.length && geometry !== null}
	<p data-record-note>Dashed line: {setupChange}.</p>
{/if}
<div use:observeWidth={(width) => (measured = width)}>
	<DateSeries {geometry} {readout} {empty} name="merged-stories" label="Articles folded by UTC date"
		width={box.width} height={box.height} readoutMaxShare={chart.readout_max_share} />
</div>
{#if totals.largest !== null}
	<p>Largest recorded group: {count(totals.largest.largest_group_size)} articles, including the kept article,
		on {longDate(totals.largest.date)} UTC.</p>
{/if}
