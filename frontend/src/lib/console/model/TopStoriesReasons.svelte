<script lang="ts">
	/** Plot daily winning reasons for selected Top stories and window lead score medians. */
	import { useNumberFormat } from '$lib/number-format-context';
	import { formatNumber } from '$lib/number-format';
	import { longDate, shortDate } from '$lib/format';
	import { chartWidth, observeWidth } from '$lib/charts/frame';
	import { useChartFrame } from '$lib/charts/label-context';
	import { readoutOf, type ReadoutLine } from '$lib/charts/readout';
	import { dateSeries, type SeriesInput } from '$lib/charts/d3/dateSeries';
	import DateSeries from '$lib/charts/d3/DateSeries.svelte';
	import { emptyState } from '$lib/charts/d3/empty';
	import { daysBetween } from '$lib/data/slice';
	import type { ChartConfig } from '$lib/server/config';
	import { evidenceOf, rowsOf, type Answer } from '../voices/record';
	import { utcSpan } from '../window-coverage';
	import type { Range } from '../queries/window';
	import {
		selectedTopStoryReadings,
		selectionRunReadings,
		settleSelectionDays,
		topStoriesReasonDays
	} from './top-stories';

	let {
		answer,
		answers,
		range,
		chart,
		leadingMin
	}: {
		answer: Answer;
		answers: readonly Answer[];
		range: Range | null;
		chart: ChartConfig;
		leadingMin: number;
	} = $props();

	const numberFormat = useNumberFormat();
	const count = (value: number) => formatNumber(value, numberFormat, { exact: true });
	const pct = (value: number) => `${formatNumber(value * 100, numberFormat, { si: false })}%`;
	const score = (value: number) => formatNumber(value, numberFormat, { si: false });
	const term = (value: number | null) => (value === null ? 'not recorded' : score(value));
	const hours = (value: number) => `${formatNumber(value, numberFormat, { si: false })} h`;
	const frame = useChartFrame(() => chart);
	let measured = $state<number | null>(null);
	const box = $derived(frame(chartWidth(measured, chart.width_px), chart.height_px));

	const leadsAnswer = $derived<Answer>(answers[0] ?? answer);
	const runsAnswer = $derived<Answer>(answers[1] ?? 'pending');
	const isPending = $derived(
		answer === 'pending' || leadsAnswer === 'pending' || runsAnswer === 'pending'
	);
	const runsRows = $derived(selectionRunReadings(rowsOf(runsAnswer)) ?? []);
	const leadRows = $derived(selectedTopStoryReadings(rowsOf(leadsAnswer)) ?? []);
	const settled = $derived(settleSelectionDays(runsRows));
	const dates = $derived(range === null ? [] : daysBetween(range.from, range.to));
	const computed = $derived(topStoriesReasonDays(settled, leadRows, dates));
	const days = $derived(computed.days);
	const summary = $derived(computed.summary);

	const lost = $derived.by(() => {
		const missing = new Set<string>();
		for (const item of [leadsAnswer, runsAnswer]) {
			if (item !== 'pending' && 'lostDays' in item) {
				for (const day of item.lostDays) missing.add(day);
			}
		}
		return missing;
	});
	const notes = $derived.by(() => {
		const combined = [...evidenceOf(leadsAnswer, range), ...evidenceOf(runsAnswer, range)];
		if (summary.gapDates.length > 0) {
			combined.push(
				`Lead details did not match recorded runs on ${count(summary.gapDates.length)} ` +
					`${summary.gapDates.length === 1 ? 'date' : 'dates'}: ${summary.gapDates.join(', ')}.`
			);
		}
		if (summary.fallbackDates.length > 0) {
			combined.push(
				`${count(summary.fallbackDates.length)} legacy fallback ` +
					`${summary.fallbackDates.length === 1 ? 'date has' : 'dates have'} no per-lead breakdown.`
			);
		}
		return [...new Set(combined)];
	});

	const setupChange = 'First recorded day with a different selection setup';
	const rule = $derived({
		note: null,
		changes: summary.setupChanges.map((date) => ({
			date,
			kind: 'settings' as const,
			words: setupChange
		}))
	});
	const blackoutOnlyPlot = $derived(summary.blackoutDays > 0 && summary.activeReasons.length === 0);
	const chartSeries = $derived.by((): SeriesInput[] => {
		if (blackoutOnlyPlot) {
			return [
				{
					label: 'Selected leads',
					token: '--chart-run-failed',
					points: days.map((day) => ({
						date: day.date,
						value: day.status === 'blackout' ? 0 : null
					}))
				}
			];
		}
		const stacks: SeriesInput[] = summary.activeReasons.map((reason) => ({
			label: reason.label,
			token: reason.token,
			points: days.map((day) => {
				if (day.status !== 'measured' || day.counts === null) return { date: day.date, value: null };
				const value = day.counts[reason.kind];
				return { date: day.date, value: value > 0 ? value : null };
			})
		}));
		if (summary.blackoutDays > 0) {
			stacks.push({
				label: 'Blackout (0 leads)',
				token: '--chart-run-failed',
				points: days.map((day) => ({
					date: day.date,
					value: day.status === 'blackout' ? 0 : null
				}))
			});
		}
		return stacks;
	});
	const geometry = $derived(
		dateSeries(chartSeries, {
			frame: box,
			stacked: true,
			markBarZeros: true,
			integerTicks: true,
			density: chart.tick_density,
			valueTicks: 4,
			padding: 0.2,
			number_format: numberFormat,
			rule,
			...(blackoutOnlyPlot ? { domain: [0, leadingMin] as [number, number] } : {})
		})
	);
	const readout = $derived(
		readoutOf({
			type: 'dateSeries',
			columns: dates.map((date) => `${shortDate(date)} UTC`),
			resting: 'newest',
			series: [
				...(blackoutOnlyPlot
					? [
							{
								label: 'Selected leads',
								swatch: 'var(--chart-run-failed)',
								values: days.map((day) => (day.status === 'blackout' ? 0 : null)),
								format: count
							}
						]
					: summary.activeReasons.map((reason) => ({
							label: reason.label,
							swatch: `var(${reason.token})`,
							values: days.map((day) =>
								day.counts === null ? null : day.counts[reason.kind]
							),
							format: count
						}))),
				{
					label: 'Real-signal share',
					swatch: null,
					values: days.map((day) => day.realSignalShare),
					format: pct
				},
				{
					label: 'Median score',
					swatch: null,
					values: days.map((day) => day.medianScore),
					format: score
				},
				{
					label: 'Median reach term',
					swatch: null,
					values: days.map((day) => day.medianReachTerm),
					format: score
				},
				{
					label: 'Median today term',
					swatch: null,
					values: days.map((day) => day.medianTodayTerm),
					format: score
				},
				{
					label: 'Median freshness term',
					swatch: null,
					values: days.map((day) => day.medianFreshnessTerm),
					format: score
				},
				{
					label: 'Median article term',
					swatch: null,
					values: days.map((day) => day.medianArticleTerm),
					format: score
				},
				{
					label: 'Median watched term',
					swatch: null,
					values: days.map((day) => day.medianWatchedTerm),
					format: score
				},
				{
					label: 'Median freshness',
					swatch: null,
					values: days.map((day) => day.medianFreshness),
					format: score
				},
				{
					label: 'Median age (h)',
					swatch: null,
					values: days.map((day) => day.medianAgeHours),
					format: hours
				},
				{
					label: 'From yesterday',
					swatch: null,
					values: days.map((day) => day.fromYesterday),
					format: count
				}
			],
			notMeasured: 'No observation',
			notMeasuredAt: days.map((day) => {
				if (lost.has(day.date)) return 'Record lost';
				if (day.status === 'no-articles') return 'No articles evaluated';
				if (day.status === 'fallback-legacy') return 'Legacy fallback (no per-lead breakdown)';
				if (day.status === 'gap') return 'Lead details missing for recorded run';
				return null;
			}),
			events: {
				lines: days.map((day) => {
					const lines: ReadoutLine[] = [];
					if (day.status === 'blackout') {
						lines.push({
							label: 'Blackout',
							value: '0 leads selected',
							swatch: 'var(--chart-run-failed)'
						});
					}
					if (summary.setupChanges.includes(day.date)) {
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
		if (isPending) return emptyState('loading');
		if (
			(leadsAnswer !== 'pending' && leadsAnswer.state === 'unreachable') ||
			(runsAnswer !== 'pending' && runsAnswer.state === 'unreachable')
		) {
			const failed =
				leadsAnswer !== 'pending' && leadsAnswer.state === 'unreachable' ? leadsAnswer : runsAnswer;
			const at = failed !== 'pending' && 'at' in failed ? ` for ${longDate(failed.at)} UTC` : '';
			const missing = failed !== 'pending' && 'fault' in failed && failed.fault === 'day-missing';
			return emptyState(
				'unreachable',
				missing
					? `No selected Top stories record was listed${at}.`
					: `Selected Top stories details could not be read${at}.`
			);
		}
		if (
			leadsAnswer !== 'pending' &&
			leadsAnswer.state === 'missing' &&
			(runsAnswer === 'pending' || runsAnswer.state === 'missing' || summary.gapDates.length > 0)
		) {
			return emptyState('missing', 'No selected Top stories details have been published yet.');
		}
		if (range === null) return emptyState('quiet', 'There is no published digest date to read.');
		if (summary.fallbackDates.length > 0 && summary.measuredDays === 0 && summary.blackoutDays === 0) {
			return emptyState(
				'quiet',
				'Only legacy fallback runs were recorded; per-lead reasons are not available.'
			);
		}
		if (summary.gapDates.length > 0) {
			return emptyState('unreachable', 'Selected lead details are missing for the recorded runs.');
		}
		return emptyState('quiet', 'No selected Top stories details are available for this period.');
	});
</script>

<p>Closed winning reason for each selected lead, stacked by UTC date with desk fallback neutral on top.</p>
{#if summary.measuredDays > 0 || summary.blackoutDays > 0}
	{#if summary.allBlackout}
		<p data-lede data-top-stories-reasons-lede>
			0 leads selected across {count(summary.blackoutDays)} blackout
			{summary.blackoutDays === 1 ? 'day' : 'days'}.
		</p>
	{:else if summary.realSignalShare !== null}
		<p data-lede data-top-stories-reasons-lede>
			{count(summary.realSignalLeads)} of {count(summary.totalLeads)} leads won on a real signal
			({pct(summary.realSignalShare)}).
		</p>
	{/if}
	<p data-comparison="Daily selected leads stacked by winning reason">
		Daily leads stacked from strongest editorial signal at the bottom to desk fallback on top.
	</p>
{/if}
{#if range !== null && !isPending}
	<p data-top-stories-reasons-coverage>
		{count(summary.measuredDays + summary.blackoutDays)} of {count(range.asked)} dates with settled lead reasons
		({utcSpan({ start: range.from, end: range.to })}).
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
		name="top-stories-reasons"
		label="Selected Top stories by winning reason and UTC date"
		width={box.width}
		height={box.height}
		readoutMaxShare={chart.readout_max_share}
	/>
</div>
{#if summary.totalLeads > 0}
	<p class="medians" data-top-stories-medians>
		Window lead medians: {#if summary.medianScore === null}
			no leads scored 0 to 1 yet,
		{:else}
			score {score(summary.medianScore)}
			(reach {term(summary.medianReachTerm)}, today {term(summary.medianTodayTerm)},
			freshness {term(summary.medianFreshnessTerm)}, article {term(summary.medianArticleTerm)},
			watched {term(summary.medianWatchedTerm)}) over {count(summary.scoredLeads)} of
			{count(summary.totalLeads)} leads scored 0 to 1,
		{/if}
		freshness {score(summary.medianFreshness ?? 0)},
		age {summary.medianAgeHours === null ? 'not recorded' : hours(summary.medianAgeHours)},
		{count(summary.fromYesterdayLeads)} of {count(summary.totalLeads)} from yesterday.
	</p>
{/if}

<style>
	.medians {
		margin: var(--space-3) 0 0;
		font-size: var(--text-sm);
		line-height: var(--leading-sm);
		color: var(--color-text-secondary);
	}
</style>
