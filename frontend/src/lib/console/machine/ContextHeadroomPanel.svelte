<script lang="ts">
	/** Show the recorded room left after summary prompts, before the model replies. */
	import Panel from '$lib/components/Panel.svelte';
	import DateSeries from '$lib/charts/d3/DateSeries.svelte';
	import Distribution from '$lib/charts/d3/Distribution.svelte';
	import ChartMethod from '$lib/components/ChartMethod.svelte';
	import CompactChartKey from '$lib/components/CompactChartKey.svelte';
	import { distribution } from '$lib/charts/d3/distribution';
	import { emptyState } from '$lib/charts/d3/empty';
	import { THERMAL_STRIP } from '$lib/charts/thermal-ramp';
	import { AXIS_LABEL_GAP_PX, MARGIN, chartWidth, labelWidth, observeWidth } from '$lib/charts/frame';
	import { useChartFrame, useChartLabels } from '$lib/charts/label-context';
	import { readoutOf } from '$lib/charts/readout';
	import { daysInWindow } from '$lib/charts/viewport';
	import { shortDate } from '$lib/format';
	import { formatNumber } from '$lib/number-format';
	import { CONTEXT_LINES, contextRoomShare, promptPaint, summaryContextChart } from './summary-context-chart';
	import { summaryContext, type SlotReading } from './summary-context';
	import type { Range } from '$lib/console/queries/window';
	import type { Row } from '$lib/data/ledger';
	import type { ChartConfig } from '$lib/server/config';

	let { title, rows, range, chart, windowDays, minValues }: {
		title: string; rows: readonly Row[]; range: Range; chart: ChartConfig;
		windowDays: number; minValues: number;
	} = $props();
	let measuredWidth = $state<number | null>(null);
	let inspect = $state(false);
	let inspected = $state<number | null>(null);
	let scale = $state<'log' | 'linear'>('log');
	const scaleName = $derived(scale === 'log' ? 'logarithmic' : 'linear');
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
	const share = (slot: SlotReading) => formatNumber(100 * contextRoomShare(slot), numberFormat, { si: false });
	const roomReading = (slot: SlotReading) => slot.room < 0 ? `${tokens(0)} (${room(slot.room)})`
		: `${tokens(slot.room)} (${share(slot)}% of slot)`;
	const matched = (measured: number, recorded: number) => `${count(measured)} of ${count(recorded)}`;
	const rule = { declined: 'Slot capacities come from the settings on the summary prompt records.' };
	const largest = $derived(Math.max(0, ...reading.days.flatMap(({ slots }) =>
		slots.map(({ capacity, used }) => Math.max(capacity, used)))));
	const geometry = $derived(summaryContextChart(reading.days, {
		frame: box, density: chart.tick_density, valueTicks: chart.tick_density,
		padding: 0.25, number_format: numberFormat, rule, logZeroLane: scale === 'log'
	}));
	const readout = $derived(readoutOf({
		type: 'dateSeries', columns: reading.days.map(({ date }) => `${shortDate(date)} UTC`),
		series: [
			...CONTEXT_LINES.map(({ key, label, token, lineStyle }) => ({
				label, swatch: `var(${token})`,
				swatches: key === 'used' ? reading.days.map(({ slots }) => slots.length === 1 ? promptPaint(slots[0]) : null) : undefined,
				note: lineStyle === 'step-guide' ? 'dashed limit' : undefined,
				values: reading.days.map(({ slots }) => slots.length === 1 ? slots[0][key] : null),
				format: (value: number, day: number) => key === 'room' ? roomReading(reading.days[day].slots[0]) : tokens(value)
			})),
			{ label: 'Matched prompts', swatch: null,
				values: reading.days.map(({ slots, measured, recorded }) =>
					slots.length === 1 ? `${matched(measured, recorded)} recorded prompts` : null), format: count }
		],
		events: { lines: reading.days.map(({ slots, recorded }) => slots.length < 2 ? [] : slots.map((slot) => ({
			label: `${tokens(slot.capacity)} per slot`,
			value: `${tokens(slot.used)} used at p90; room before reply: ${roomReading(slot)}; ${matched(slot.measured, recorded)} recorded prompts`,
			swatch: promptPaint(slot)
		}))) },
		notMeasured: 'No summary prompts recorded.',
		notMeasuredAt: reading.days.map(({ slots, recorded }) => slots.length > 1
			? 'Multiple slot sizes recorded.' : slots.length === 0 && recorded > 0 ? 'Slot size not recorded.' : null),
		resting: reading.days.reduce((last, day, index) => day.measured > 0 ? index : last, 0)
	}));
	const day = $derived(reading.days[inspected ?? readout.resting]);
	const peak = $derived(day?.peak ?? null);
	const key = $derived(day?.slots.map((slot) => [
		{ label: 'Used (p90)', value: count(slot.used), swatch: promptPaint(slot) },
		{ label: 'Room left', value: slot.room < 0 ? room(slot.room) : count(slot.room), swatch: 'var(--chart-run-planned)' },
		{ label: 'Slot', value: tokens(slot.capacity), swatch: 'var(--chart-context-limit)', mark: 'dash' as const },
		...(day.slots.length > 1 ? [{ label: 'Prompts', value: count(slot.measured), swatch: null }] : [])
	]) ?? []);
	const history = $derived(inspect ? distribution(reading.prompts, {
		frame: detailBox, minValues, valueTicks: chart.tick_density, scale: 'log', number_format: numberFormat
	}) : null);
</script>

<div data-windowed="machine-context" data-window-days={windowDays}>
	<Panel id="context-headroom" {title} heading="h3" wide chartHeading>
		{#snippet titleHelp()}
			<ChartMethod label="How to read prompt room">
				{#snippet children(close)}
					<p>The bar shows the inspected day's largest prompt share. The p90 line runs from blue at low use to red near full, relative to its own slot. Green is room left and the dashed line is capacity. Use the green line or exact readings for tokens left: vertical gaps on the log scale are not token differences.</p>
					<p>About 90% of matched prompts used no more than the p90 reading for that day and slot.</p>
					<p>{matched(reading.measured, reading.prompts.length)} recorded prompts have a slot size.</p>
					<button class="analysis-toggle" type="button" aria-expanded={inspect} aria-controls="prompt-analysis"
						onclick={() => { inspect = !inspect; close(); }}>{inspect ? 'Hide token counts and cuts' : 'Show token counts and cuts'}</button>
				{/snippet}
			</ChartMethod>
		{/snippet}
		<div data-panel-question="is it working" use:observeWidth={(px) => (measuredWidth = px)}>
			{#if geometry}
				<div class="meter" data-prompt-meter-day={day?.date} data-lede>
					<span>Largest measured prompt share</span>
					<span class="track" aria-hidden="true"><span style:background={THERMAL_STRIP}
						style:--unfilled={`${100 * (1 - Math.min(1, peak?.share ?? 0))}%`}></span></span>
					{#if peak}
						<strong>{formatNumber(100 * peak.share, numberFormat, { si: false })}% of its slot</strong>
						<span>{count(peak.used)} of {tokens(peak.capacity)}{peak.used > peak.capacity ? `; ${room(peak.capacity - peak.used)}` : ''}</span>
					{:else}
						<strong>Not recorded</strong>
					{/if}
				</div>
				{#if reading.measured < reading.prompts.length}
					<p data-context-coverage>{matched(reading.measured, reading.prompts.length)} recorded summary prompts have a slot size.</p>
				{/if}
				<div class="prompt-axis">
					<span>Tokens per slot ({scaleName})</span>
					<label>Y-axis
						<select bind:value={scale} aria-label="Y-axis scale">
							<option value="log">Logarithmic</option>
							<option value="linear">Linear</option>
						</select>
					</label>
				</div>
				{#if scale === 'log' && geometry.axis.ticks.some(({ value }) => value === 0)}
					<p class="axis-note">Zero room is marked separately below the log scale.</p>
				{/if}
				<DateSeries {geometry} {readout} empty={emptyState('quiet', 'No matched summary prompts.')}
					name="summary-context" label={`Slot capacity, prompt use and room before reply in tokens, by UTC date, ${scaleName} axis`}
					{width} height={box.height} readoutMaxShare={chart.readout_max_share}
					sharedReadout picked={readout.resting} tintPicked markInspectedPoints onInspect={(column) => inspected = column} />
				<div data-readout="summary-context">
					<CompactChartKey groups={key} subject={day ? `${shortDate(day.date)} UTC` : ''}
						note={key.length > 0 ? undefined : day?.recorded ? 'Slot capacity not recorded.' : 'No summary prompts recorded.'} />
				</div>
			{:else}
				<p>No summary prompts have a recorded slot size in this window.</p>
			{/if}
			<section id="prompt-analysis" hidden={!inspect}>
				{#if inspect}
				<p>{reading.cut === 0 ? 'No extraction cut was recorded in this window.'
					: `${count(reading.cut)} article ${reading.cut === 1 ? 'attempt records' : 'attempts record'} an extraction cut before the prompt.`}</p>
				<p>Positive summary prompt counts, including those without a slot size.</p>
					<Distribution geometry={history} empty={emptyState('quiet', 'Too few recorded summary prompts to draw a distribution.')}
						name="context-summary" label="Summary prompt tokens, logarithmic scale" {width}
						height={detailBox.height} readoutMaxShare={chart.readout_max_share} />
				{/if}
			</section>
		</div>
	</Panel>
</div>

<style>
	.meter {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-2);
		margin-block-end: var(--space-2);
		font-size: var(--console-small-size);
		color: var(--color-text-secondary);
	}
	.meter strong { color: var(--color-text); }
	.track { flex: 1 1 var(--space-8); background: var(--color-surface-sunken); }
	.track, .track span { display: block; block-size: var(--space-2); border-radius: var(--console-control-radius); }
	.track span { clip-path: inset(0 var(--unfilled) 0 0); }
	.prompt-axis { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between;
		gap: var(--console-control-gap); margin-block: var(--console-control-gap);
		font-size: var(--console-small-size); color: var(--color-text-secondary); }
	.prompt-axis label { display: inline-flex; align-items: center; gap: var(--console-control-gap); }
	.prompt-axis select { min-block-size: var(--console-control-min-height); padding-inline: var(--console-control-padding-inline);
		border: 1px solid var(--color-rule-strong); border-radius: var(--console-control-radius);
		background: var(--color-surface); color: var(--color-text); cursor: pointer; }
	.prompt-axis select:focus-visible { outline: var(--console-chart-line-width) solid var(--color-focus); outline-offset: var(--console-chart-axis-width); }
	.axis-note { margin: 0; color: var(--color-text-secondary); font-size: var(--console-small-size); }
	.analysis-toggle { margin-block-start: var(--space-2); color: var(--color-accent); text-decoration: underline; cursor: pointer; }
	#prompt-analysis { margin-block-start: var(--console-control-gap); border-block-start: 1px solid var(--color-rule); }
</style>
