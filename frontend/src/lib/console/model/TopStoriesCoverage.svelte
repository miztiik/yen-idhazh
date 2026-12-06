<script lang="ts">
	/** Plot daily Top stories lead counts against eligible multi-outlet story clusters. */
	import { useNumberFormat } from '$lib/number-format-context';
	import { formatNumber } from '$lib/number-format';
	import { longDate, shortDate } from '$lib/format';
	import { chartWidth, observeWidth } from '$lib/charts/frame';
	import { useChartFrame } from '$lib/charts/label-context';
	import { readoutOf, type ReadoutLine } from '$lib/charts/readout';
	import { dateSeries } from '$lib/charts/d3/dateSeries';
	import DateSeries from '$lib/charts/d3/DateSeries.svelte';
	import { emptyState } from '$lib/charts/d3/empty';
	import { daysBetween } from '$lib/data/slice';
	import type { ChartConfig } from '$lib/server/config';
	import { evidenceOf, rowsOf, type Answer } from '../voices/record';
	import { utcSpan } from '../window-coverage';
	import type { Range } from '../queries/window';
	import {
		selectionRunReadings,
		settleSelectionDays,
		summarizeCoverage,
		topStoriesCoverageDays
	} from './top-stories';

	let {
		answer,
		range,
		chart,
		leadingMin,
		leadingStories
	}: {
		answer: Answer;
		range: Range | null;
		chart: ChartConfig;
		leadingMin: number;
		leadingStories: number;
	} = $props();

	const numberFormat = useNumberFormat();
	const count = (value: number) => formatNumber(value, numberFormat, { exact: true });
	const pct = (value: number) => `${formatNumber(value * 100, numberFormat, { si: false })}%`;
	const frame = useChartFrame(() => chart);
	let measured = $state<number | null>(null);
	const box = $derived(frame(chartWidth(measured, chart.width_px), chart.height_px));
	const readings = $derived(selectionRunReadings(rowsOf(answer)) ?? []);
	const settled = $derived(settleSelectionDays(readings));
	const last = $derived(settled.at(-1)?.date);
	const dates = $derived(range === null ? [] : daysBetween(range.from, range.to));
	const days = $derived(topStoriesCoverageDays(settled, dates, leadingMin));
	const totals = $derived(summarizeCoverage(settled, leadingMin));
	const lost = $derived(new Set(answer !== 'pending' && 'lostDays' in answer ? answer.lostDays : []));
	const notes = $derived(evidenceOf(answer, range));

	const leadsLine = { label: 'Leads selected', token: '--chart-published' } as const;
	const multiSelectedLine = { label: 'Multi-outlet leads', token: '--chart-measure' } as const;
	const multiEligibleLine = {
		label: 'Eligible multi-outlet',
		token: '--chart-3',
		lineStyle: 'dotted',
		marker: 'open'
	} as const;
	const setupChange = 'First recorded day with a different selection setup';
	const rule = $derived({
		note: null,
		changes: totals.setupChanges.map((date) => ({
			date,
			kind: 'settings' as const,
			words: setupChange
		}))
	});
	const geometry = $derived(
		dateSeries(
			[
				{ ...leadsLine, points: days.map(({ date, leads }) => ({ date, value: leads })) },
				{
					...multiSelectedLine,
					points: days.map(({ date, multiOutletSelected }) => ({ date, value: multiOutletSelected }))
				},
				{
					...multiEligibleLine,
					points: days.map(({ date, multiOutletEligible }) => ({ date, value: multiOutletEligible }))
				}
			],
			{
				frame: box,
				integerTicks: true,
				density: chart.tick_density,
				valueTicks: 4,
				padding: 0.2,
				number_format: numberFormat,
				rule,
				rules: [{ at: leadingMin, label: `Minimum leads (${count(leadingMin)})` }]
			}
		)
	);
	const readout = $derived(
		readoutOf({
			type: 'dateSeries',
			columns: dates.map((date) => `${shortDate(date)} UTC`),
			resting: 'newest',
			series: [
				{
					label: leadsLine.label,
					swatch: `var(${leadsLine.token})`,
					values: days.map(({ leads }) => leads),
					format: count
				},
				{
					label: multiSelectedLine.label,
					swatch: `var(${multiSelectedLine.token})`,
					values: days.map(({ multiOutletSelected }) => multiOutletSelected),
					format: count
				},
				{
					label: multiEligibleLine.label,
					swatch: `var(${multiEligibleLine.token})`,
					swatchStyle: 'outline',
					values: days.map(({ multiOutletEligible }) => multiOutletEligible),
					format: count
				},
				{
					label: 'Multi-outlet recall',
					swatch: null,
					values: days.map(({ recallShare }) => recallShare),
					format: pct
				},
				{
					label: 'Real-signal leads',
					swatch: null,
					values: days.map(({ realReasonCount }) => realReasonCount),
					format: count
				},
				{
					label: 'From yesterday',
					swatch: null,
					values: days.map(({ fromYesterday }) => fromYesterday),
					format: count
				},
				{
					label: 'Yesterday overflow',
					swatch: null,
					values: days.map(({ yesterdayOverflow }) => yesterdayOverflow),
					format: count
				},
				{
					label: 'Articles evaluated',
					swatch: null,
					values: days.map(({ pool }) => pool),
					format: count
				},
				{
					label: 'Settled runs',
					swatch: null,
					values: days.map(({ runsSettled }) => runsSettled),
					format: count
				}
			],
			notMeasured: 'No observation',
			notMeasuredAt: days.map(({ date, pool }) => {
				if (lost.has(date)) return 'Record lost';
				if (pool === 0) return 'No articles evaluated';
				return null;
			}),
			events: {
				lines: days.map((day) => {
					const lines: ReadoutLine[] = [];
					if (day.blackout) {
						lines.push({
							label: 'Blackout',
							value: `0 leads selected from ${count(day.pool ?? 0)} articles (below minimum ${count(leadingMin)})`,
							swatch: 'var(--chart-run-failed)'
						});
					} else if (day.underLeadingMin) {
						lines.push({
							label: 'Under minimum',
							value: `${count(day.leads ?? 0)} leads (below minimum ${count(leadingMin)})`,
							swatch: 'var(--chart-run-warning)'
						});
					}
					if (day.fallbackLegacy) {
						lines.push({
							label: 'Selection mode',
							value: 'Legacy fallback (multi-outlet recall not measured)',
							swatch: 'var(--chart-run-warning)'
						});
					}
					if (day.earlierBlackouts > 0) {
						lines.push({
							label: 'Earlier revisions',
							value: `${count(day.earlierBlackouts)} earlier ${day.earlierBlackouts === 1 ? 'revision' : 'revisions'} had 0 leads`,
							swatch: 'var(--chart-run-failed)'
						});
					}
					if (day.earlierFallbacks > 0) {
						lines.push({
							label: 'Earlier revisions',
							value: `${count(day.earlierFallbacks)} earlier ${day.earlierFallbacks === 1 ? 'revision' : 'revisions'} used legacy fallback`,
							swatch: 'var(--chart-run-warning)'
						});
					}
					if (totals.setupChanges.includes(day.date)) {
						lines.push({
							label: 'Selection setup',
							value: setupChange,
							swatch: 'var(--color-text-tertiary)'
						});
					}
					return lines;
				})
			}
		})
	);
	const empty = $derived.by(() => {
		if (answer === 'pending') return emptyState('loading');
		if (answer.state === 'missing') {
			return emptyState('missing', 'No Top stories selection runs have been published yet.');
		}
		if (answer.state === 'unreachable') {
			const at = 'at' in answer ? ` for ${longDate(answer.at)} UTC` : '';
			const missing = 'fault' in answer && answer.fault === 'day-missing';
			return emptyState(
				'unreachable',
				missing
					? `No Top stories selection record was listed${at}.`
					: `The Top stories selection record could not be read${at}.`
			);
		}
		if (range === null) return emptyState('quiet', 'There is no published digest date to read.');
		if (settled.length && totals.totalItemsIn === 0) {
			return emptyState('quiet', 'No articles were evaluated for Top stories on the recorded dates.');
		}
		return emptyState('quiet', 'No Top stories selection runs are available for this period.');
	});
</script>

<p>Front-page leads selected each UTC day against eligible multi-outlet story clusters (target {count(leadingStories)}, minimum {count(leadingMin)}).</p>
{#if totals.evaluatedDays > 0}
	{#if totals.blackoutDays > 0}
		<p data-lede data-top-stories-coverage-lede>
			{count(totals.blackoutDays)} blackout {totals.blackoutDays === 1 ? 'day' : 'days'} with 0 leads
			({count(totals.totalLeads)} leads across {count(totals.evaluatedDays)} evaluated
			{totals.evaluatedDays === 1 ? 'day' : 'days'}).
		</p>
	{:else if totals.multiOutletRecall !== null}
		<p data-lede data-top-stories-coverage-lede>
			{count(totals.totalLeads)} top stories selected across {count(totals.evaluatedDays)}
			{totals.evaluatedDays === 1 ? 'day' : 'days'}; {count(totals.multiOutletSelectedTotal)} of
			{count(totals.multiOutletEligibleTotal)} eligible multi-outlet clusters led
			({pct(totals.multiOutletRecall)}).
		</p>
	{:else}
		<p data-lede data-top-stories-coverage-lede>
			{count(totals.totalLeads)} top stories selected across {count(totals.evaluatedDays)}
			{totals.evaluatedDays === 1 ? 'day' : 'days'} (median
			{formatNumber(totals.medianLeads ?? 0, numberFormat, { si: false })} per day).
		</p>
	{/if}
	<p data-comparison="Daily lead counts and multi-outlet recall">
		Daily counts by UTC date: solid green for leads selected, solid blue for multi-outlet leads selected, dotted open for eligible multi-outlet clusters.
	</p>
{/if}
{#if range !== null && answer !== 'pending'}
	<p data-top-stories-coverage>
		{count(settled.length)} of {count(range.asked)} dates with selection runs
		({utcSpan({ start: range.from, end: range.to })}).
		{#if last !== undefined}
			Latest observation: {longDate(last)} UTC.
		{/if}
		{#if totals.fallbackDays > 0}
			{count(totals.fallbackDays)} {totals.fallbackDays === 1 ? 'date' : 'dates'} settled on legacy fallback.
		{/if}
		{#if totals.totalYesterdayOverflow > 0}
			{count(totals.totalYesterdayOverflow)} yesterday overflow
			{totals.totalYesterdayOverflow === 1 ? 'lead' : 'leads'}.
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
	<DateSeries
		{geometry}
		{readout}
		{empty}
		name="top-stories-coverage"
		label="Top stories leads selected and multi-outlet cluster recall by UTC date"
		width={box.width}
		height={box.height}
		readoutMaxShare={chart.readout_max_share}
	/>
</div>
