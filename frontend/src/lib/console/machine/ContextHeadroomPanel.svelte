<script lang="ts">
	/** Show the recorded room left after summary prompts, before the model replies. */
	import Panel from '$lib/components/Panel.svelte';
	import DateSeries from '$lib/charts/d3/DateSeries.svelte';
	import Distribution from '$lib/charts/d3/Distribution.svelte';
	import TargetBar from '$lib/components/TargetBar.svelte';
	import { dateSeries } from '$lib/charts/d3/dateSeries';
	import { distribution } from '$lib/charts/d3/distribution';
	import { emptyState } from '$lib/charts/d3/empty';
	import { targetMarks } from '$lib/charts/targetbar';
	import { AXIS_LABEL_GAP_PX, MARGIN, chartWidth, labelWidth, observeWidth } from '$lib/charts/frame';
	import { useChartFrame, useChartLabels } from '$lib/charts/label-context';
	import { readoutOf } from '$lib/charts/readout';
	import { daysInWindow } from '$lib/charts/viewport';
	import { shortDate } from '$lib/format';
	import { formatNumber } from '$lib/number-format';
	import { CONTEXT_LINES, summaryContext, summaryContextSeries } from './summary-context';
	import type { Range } from '$lib/console/queries/window';
	import type { Row } from '$lib/data/ledger';
	import type { ChartConfig } from '$lib/server/config';

	let { title, rows, range, chart, windowDays, minValues }: {
		title: string; rows: readonly Row[]; range: Range; chart: ChartConfig; windowDays: number; minValues: number;
	} = $props();
	let measuredWidth = $state<number | null>(null);
	let inspect = $state(false);
	const frame = useChartFrame(() => chart);
	const labels = useChartLabels();
	const width = $derived(chartWidth(measuredWidth, chart.width_px));
	const box = $derived.by(() => {
		const probe = frame(width, chart.height_px);
		const left = labelWidth(formatNumber(largest, chart.number_format), probe.labels) + AXIS_LABEL_GAP_PX;
		return frame(width, chart.height_px, { ...MARGIN, left: Math.max(MARGIN.left, left) });
	});
	const detailBox = $derived(frame(width, chart.height_px, {
		...MARGIN, right: Math.ceil(labelWidth('100%', labels()) + AXIS_LABEL_GAP_PX)
	}));
	const reading = $derived(summaryContext(rows, daysInWindow({ start: range.from, end: range.to })));
	const numberFormat = $derived(chart.number_format);
	const count = (value: number) => formatNumber(value, numberFormat, { exact: true });
	const tokens = (value: number) => `${count(value)} tokens`;
	const room = (value: number) => value < 0 ? `${tokens(-value)} over capacity` : tokens(value);
	const roomReading = (value: number) => value < 0 ? `${tokens(0)} (${room(value)})` : tokens(value);
	const matched = (measured: number, recorded: number) => `${count(measured)} of ${count(recorded)}`;
	const rule = { declined: 'Slot capacities come from the settings on the summary prompt records.' };
	const largest = $derived(Math.max(0, ...reading.days.flatMap(({ slots }) =>
		slots.map(({ capacity, used }) => Math.max(capacity, used)))));
	const geometry = $derived(dateSeries(summaryContextSeries(reading.days), {
		frame: box, density: chart.tick_density, valueTicks: chart.tick_density,
		padding: 0.25, number_format: numberFormat, rule
	}));
	const readout = $derived(readoutOf({
		type: 'dateSeries', columns: reading.days.map(({ date }) => `${shortDate(date)} UTC`),
		series: [
			...CONTEXT_LINES.map(({ key, label, token, marker, lineStyle }) => ({
				label, swatch: `var(${token})`,
				swatchStyle: marker === 'open' ? 'outline' as const : undefined,
				note: lineStyle === 'step-guide' ? 'dotted limit' : undefined,
				values: reading.days.map(({ slots }) => slots.length === 1 ? slots[0][key] : null),
				format: key === 'room' ? roomReading : tokens
			})),
			{ label: 'Matched prompts', swatch: null,
				values: reading.days.map(({ slots, measured, recorded }) =>
					slots.length === 1 ? `${matched(measured, recorded)} recorded prompts` : null), format: count }
		],
		events: { lines: reading.days.map(({ slots, recorded }) => slots.length < 2 ? [] : slots.map((slot) => ({
			label: `${tokens(slot.capacity)} per slot`,
			value: `${tokens(slot.used)} used at p90; room before reply: ${roomReading(slot.room)}; ${matched(slot.measured, recorded)} recorded prompts`,
			swatch: null
		}))) },
		notMeasured: 'No summary prompts recorded.',
		notMeasuredAt: reading.days.map(({ slots, recorded }) => slots.length > 1
			? 'Multiple slot sizes recorded.' : slots.length === 0 && recorded > 0 ? 'Slot size not recorded.' : null),
		resting: reading.days.reduce((last, day, index) => day.measured > 0 ? index : last, 0)
	}));
	const history = $derived(inspect ? distribution(reading.prompts, {
		frame: detailBox, minValues, valueTicks: chart.tick_density, scale: 'log', number_format: numberFormat
	}) : null);
</script>

<div data-windowed="machine-context" data-window-days={windowDays}>
	<Panel id="context-headroom" {title} heading="h3">
		<div data-panel-question="is it working" use:observeWidth={(px) => (measuredWidth = px)}>
			{#if reading.peak}
				<div data-lede>
					<TargetBar marks={targetMarks(reading.peak.used, reading.peak.capacity, 'lower-is-better')}
						label="Largest measured prompt share"
						valueText={`${formatNumber(100 * reading.peak.share, numberFormat, { si: false })}% of its slot`}
						targetText={`${shortDate(reading.peak.date)} UTC: ${tokens(reading.peak.used)} used of ${tokens(reading.peak.capacity)}; ${reading.peak.used > reading.peak.capacity ? room(reading.peak.capacity - reading.peak.used) : `${room(reading.peak.capacity - reading.peak.used)} left before reply`}.`}
						emptyNote="No prompt with a recorded slot." />
				</div>
			{/if}
			<p data-context-coverage>{matched(reading.measured, reading.prompts.length)} recorded summary prompts have a slot size.</p>
			{#if geometry}
				<p data-comparison="Summary prompts against their own configured slots">
					About 90% of matched prompts use at most the p90 token count for that UTC day and slot size.
					Room reaches zero at the dotted limit. Mixed days show points by slot size, not by time.
				</p>
				<DateSeries {geometry} {readout} empty={emptyState('quiet', 'No matched summary prompts.')}
					name="summary-context" label="Slot capacity, prompt use and room before reply in tokens, by UTC date"
					{width} height={box.height} readoutMaxShare={chart.readout_max_share}
					restingNote=", newest with a recorded slot" />
			{:else}
				<p>No summary prompts have a recorded slot size in this window.</p>
			{/if}
			<details bind:open={inspect} class="inspection">
				<summary>Token counts and extraction cuts</summary>
				<p>{reading.cut === 0 ? 'No extraction cut was recorded in this window.'
					: `${count(reading.cut)} article ${reading.cut === 1 ? 'attempt records' : 'attempts record'} an extraction cut before the prompt.`}</p>
				<p>Positive summary prompt counts, including those without a slot size.</p>
				{#if inspect}
					<Distribution geometry={history} empty={emptyState('quiet', 'Too few recorded summary prompts to draw a distribution.')}
						name="context-summary" label="Summary prompt tokens, logarithmic scale" {width}
						height={detailBox.height} readoutMaxShare={chart.readout_max_share} />
				{/if}
			</details>
		</div>
	</Panel>
</div>

<style>
	.inspection { margin-block-start: var(--console-control-gap); border-block-start: 1px solid var(--color-rule); }
	.inspection summary {
		min-block-size: var(--console-control-min-height);
		align-content: center;
		color: var(--color-accent);
		cursor: pointer;
	}
</style>
