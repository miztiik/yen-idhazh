<script lang="ts">
	/** Show the recorded room left after summary prompts, before the model replies. */
	import Panel from '$lib/components/Panel.svelte';
	import DateSeries from '$lib/charts/d3/DateSeries.svelte';
	import Distribution from '$lib/charts/d3/Distribution.svelte';
	import TargetBar from '$lib/components/TargetBar.svelte';
	import { dateSeries } from '$lib/charts/d3/dateSeries';
	import { valueAxis } from '$lib/charts/d3/axis';
	import { distribution } from '$lib/charts/d3/distribution';
	import { emptyState } from '$lib/charts/d3/empty';
	import { targetMarks } from '$lib/charts/targetbar';
	import { AXIS_LABEL_GAP_PX, MARGIN, chartWidth, labelWidth, observeWidth } from '$lib/charts/frame';
	import { useChartFrame, useChartLabels } from '$lib/charts/label-context';
	import { readoutOf } from '$lib/charts/readout';
	import { daysInWindow } from '$lib/charts/viewport';
	import { shortDate } from '$lib/format';
	import { formatNumber } from '$lib/number-format';
	import {
		CONTEXT_CAPACITY_TOKEN, CONTEXT_PROMPT_TOKEN, summaryContext, summaryContextBands
	} from './summary-context';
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
	const matched = (measured: number, recorded: number) => `${count(measured)} of ${count(recorded)}`;
	const rule = { declined: 'Slot capacities come from the settings on the summary prompt records.' };
	const bands = $derived(summaryContextBands(reading.days));
	const largest = $derived(Math.max(0, ...bands.map(({ capacity }) => capacity),
		...reading.days.flatMap(({ slots }) => slots.map(({ used }) => used))));
	const domain = $derived(valueAxis([0, largest], box, {
		along: 'y', ticks: chart.tick_density, number_format: numberFormat
	}).domain);
	const fields = [
		{ key: 'used', label: 'Within slot (p90)', token: CONTEXT_PROMPT_TOKEN },
		{ key: 'left', label: 'Room before reply', token: '--chart-grid' },
		{ key: 'excess', label: 'Over capacity', token: '--chart-change' }
	] as const;
	const plots = $derived(bands.map(({ capacity, days }) => ({
		capacity,
		geometry: dateSeries(fields.map(({ key, label, token }) => ({
			label, token, points: days.map((day) => ({ date: day.date, value: day[key] }))
		})), {
			frame: box, density: chart.tick_density, valueTicks: chart.tick_density,
			padding: 0.25, stacked: true, number_format: numberFormat, rule, domain,
			rules: [{ at: capacity, label: 'Slot capacity' }]
		}),
		readout: readoutOf({
			type: 'dateSeries', columns: days.map(({ date }) => `${shortDate(date)} UTC`),
			series: [
				{ label: 'Slot capacity', swatch: `var(${CONTEXT_CAPACITY_TOKEN})`,
					values: days.map((day) => day.slot?.capacity ?? null), format: tokens },
				{ label: 'Prompt used (p90)', swatch: `var(${CONTEXT_PROMPT_TOKEN})`,
					values: days.map((day) => day.slot?.used ?? null), format: tokens },
				{ label: 'Room before reply', swatch: null,
					values: days.map((day) => day.slot?.room ?? null), format: room },
				{ label: 'Matched prompts', swatch: null,
					values: days.map((day) => day.slot ? `${matched(day.slot.measured, day.recorded)} recorded prompts that day` : null), format: count }
			],
			notMeasured: 'No matched summary prompts for this slot size.',
			notMeasuredAt: days.map((day) => day.recorded > 0 && day.measured === 0 ? 'Slot size not recorded.' : null),
			resting: 'newest'
		})
	})));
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
			{:else}
				<p class="lede" data-lede>No comparable summary prompts.</p>
			{/if}
			<p data-context-coverage>{matched(reading.measured, reading.prompts.length)} recorded summary prompts have a slot size.</p>
			<p data-comparison="Summary prompts against their own configured slots">Each UTC day's bars use the p90, the reading at or above about 90% of matched prompts for that slot size.
				Neutral fill is room before reply. Any part above the capacity line is excess, not used reply space.</p>
			{#if plots.length}
				<p class="slot-key">
					<span><i style:background="var({CONTEXT_PROMPT_TOKEN})"></i>Prompt used</span>
					<span><i style:background="var(--chart-grid)"></i>Room before reply</span>
					{#if reading.days.some(({ slots }) => slots.some(({ room }) => room < 0))}
						<span><i style:background="var(--chart-change)"></i>Over capacity</span>
					{/if}
				</p>
				{#each plots as { capacity, geometry, readout } (capacity)}
					<section class="slot-plot" data-context-slot={capacity}>
						<h4>{tokens(capacity)} per slot</h4>
						<DateSeries {geometry} {readout} empty={emptyState('quiet', 'No matched prompts for this slot.')}
							name={`summary-context-${capacity}`} label={`Prompt use and room per ${tokens(capacity)} slot, by UTC date`}
							{width} height={box.height} readoutMaxShare={chart.readout_max_share} />
					</section>
				{/each}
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
	.lede { font-size: var(--console-page-title-size); line-height: var(--console-page-title-leading); font-weight: var(--console-page-title-weight); }
	.slot-plot { border-block-start: 1px solid var(--color-rule-strong); margin-block-start: var(--console-panel-gap); padding-block-start: var(--space-3); }
	.slot-plot h4 { margin: 0; font-size: var(--console-body-size); line-height: var(--console-body-leading); }
	.slot-key { display: flex; flex-wrap: wrap; gap: var(--space-3); color: var(--color-text-secondary); font-size: var(--console-small-size); }
	.slot-key span { display: inline-flex; gap: var(--space-2); align-items: center; }
	.slot-key i { inline-size: var(--space-2); block-size: var(--space-2); border: 1px solid var(--color-rule-strong); }
	.inspection { margin-block-start: var(--console-control-gap); border-block-start: 1px solid var(--color-rule); }
	.inspection summary {
		min-block-size: var(--console-control-min-height);
		align-content: center;
		color: var(--color-accent);
		cursor: pointer;
	}
</style>
