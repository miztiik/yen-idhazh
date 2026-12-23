<script lang="ts">
	import { atAGlance } from '$lib/console/pipelines/at-a-glance';
	import KpiCard from '$lib/components/KpiCard.svelte';
	import HeadlineMetric from '$lib/components/HeadlineMetric.svelte';
	import ChartReadout from '$lib/components/ChartReadout.svelte';
	import ChartCrosshair from '$lib/charts/ChartCrosshair.svelte';
	import { columnPick, pointerReadout, readoutMarks, readoutOf } from '$lib/charts/readout';
	import { PIPELINE_PUBLISHED_TOKEN, type MovementPolarity } from '$lib/charts/theme';
	import { AXIS_LABEL_GAP_PX, chartWidth, dayTicks, observeWidth } from '$lib/charts/frame';
	import { useChartFrame } from '$lib/charts/label-context';
	import { createDaySelection, type DaySelection } from '$lib/console/sync-day-selection.svelte';
	import { shortDate } from '$lib/format';
	import { countDays } from '$lib/console/span-words';
	import type { ChartDay } from '$lib/server/chart-days';
	import type { TimeWindow } from '$lib/charts/viewport';
	import type { ConsoleConfig, ChartConfig } from '$lib/server/config';
	let { days, publishedItems, window, requestedDays, knobs, chart, daySelection, polarity }: {
		days: ChartDay[]; publishedItems: Readonly<Record<string, number>>; window: TimeWindow; knobs: ConsoleConfig; chart: ChartConfig;
		requestedDays?: number;
		daySelection?: DaySelection<string>;
		polarity: MovementPolarity;
	} = $props();
	const localSelection = createDaySelection<string>();
	const selection = $derived(daySelection ?? localSelection);
	const counts = $derived(atAGlance(days, window, publishedItems));
	const noRule = { declined: 'counts of what published, not how it was written' };
	const frameFor = useChartFrame(() => chart);
	let widths = $state<Record<string, number>>({});
	const cards = $derived([
		{ label: 'Articles published', name: 'articles', strip: counts.articles },
		{ label: 'Visuals published', name: 'visuals', strip: counts.visuals }
	]);
	const measured = $derived(counts.articles.bars.some((bar) => bar.measured));
	const indexOfDay = (bars: readonly { date: string }[], day: string | null): number | null => {
		if (day === null) return null;
		const index = bars.findIndex((bar) => bar.date === day);
		return index < 0 ? null : index;
	};
</script>
<section class="glance" id="at-a-glance"
	data-console-panel="At a glance" data-console-panel-id="at-a-glance"
	data-windowed="at-a-glance" data-window-days={requestedDays}
	aria-label={requestedDays === undefined ? 'At a glance' : `At a glance, selected window ${countDays(requestedDays)}`}>
<h3>At a glance</h3>
{#if !measured}
	<p data-empty="missing">The private published-day record is unavailable in this window.</p>
{:else}
	<div class="auto-grid" data-glance data-range-from={window.start} data-range-to={window.end}>
		{#each cards as card (card.name)}
			{@const strip = card.strip}
			{@const readout = readoutOf({ type: 'dateSeries', columns: strip.bars.map((bar) => shortDate(bar.date)),
				series: [{ label: card.label, swatch: null, values: strip.bars.map((bar) => bar.measured ? bar.published : null), format: String }],
				notMeasured: 'No published-day record', resting: 'newest' })}
			{@const hoveredIndex = indexOfDay(strip.bars, selection.hovered)}
			{@const pinnedIndex = indexOfDay(strip.bars, selection.pinned)}
			{@const shownIndex = hoveredIndex ?? pinnedIndex}
			{@const headlineIndex = shownIndex ?? readout.resting}
			{@const dailySeries = strip.bars.map((bar) => ({ day: bar.date, value: bar.measured ? bar.published : null }))}
			{#snippet headline()}
				<HeadlineMetric
					series={dailySeries}
					index={headlineIndex}
					{polarity}
					pinnedDay={pinnedIndex === null ? null : selection.pinned}
					onClearPin={() => selection.clear()}
				/>
			{/snippet}
			{#snippet trend()}
				{@const width = chartWidth(widths[card.name] ?? null, knobs.chart_width)}
				{@const plotHeight = chart.sparkline_height_px}
				{@const box = frameFor(width, plotHeight)}
				{@const height = plotHeight + box.margin.bottom}
				{@const columns = strip.bars.map((bar) => (bar.x + bar.width / 2) * width)}
				{@const slotWidth = strip.bars.length > 0 ? width / strip.bars.length : width}
				{@const ticks = dayTicks(strip.bars.map((bar) => bar.date),
					{ density: chart.tick_density, columns, bounds: [0, width], labels: box.labels })}
				<div data-readout-columns={readout.columns.length} use:observeWidth={(width) => widths = { ...widths, [card.name]: width }}>
					<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
					<svg {width} {height} viewBox="0 0 {width} {height}" role="img" tabindex="0" aria-label="{card.label}, UTC dates"
						data-chart="published-counts" data-chart-name="published-{card.name}"
						data-published-measure={card.name} data-published-total={strip.total} data-published-days={strip.bars.length}
						onkeydowncapture={(event) => { if (event.key === 'Escape') selection.clear(); }}
						use:pointerReadout={{ marks: readoutMarks(columns), width,
							hover: { name: `published-${card.name}`, readout },
							onSelect: (at) => selection.hover(at === null ? null : strip.bars[at]?.date ?? null) }}
						use:columnPick={{ marks: readoutMarks(columns), width, showing: headlineIndex,
							onPick: (at) => { const day = strip.bars[at]?.date; if (day !== undefined) selection.pin(day); } }}>
						{#snippet selectionColumn(index: number, layer: 'band' | 'pin' | 'line', pinned = false)}
							<ChartCrosshair
								x={columns[index]}
								top={0}
								bottom={plotHeight}
								bandWidth={slotWidth}
								bandLeft={0}
								bandRight={width}
								{pinned}
								{layer}
							/>
						{/snippet}
						{#if pinnedIndex !== null}{@render selectionColumn(pinnedIndex, 'band', true)}{/if}
						{#if hoveredIndex !== null && hoveredIndex !== pinnedIndex}{@render selectionColumn(hoveredIndex, 'band')}{/if}
						{#each strip.bars as bar (bar.date)}
							{@const barHeight = bar.published === 0 ? 0 : Math.max(1, bar.height * plotHeight)}
							<rect x={bar.x * width} width={bar.width * width} y={plotHeight - barHeight} height={barHeight} fill="var({PIPELINE_PUBLISHED_TOKEN})"
								data-published-bar={bar.date} data-published={bar.published} />
						{/each}
						{#each ticks as tick (tick.index)}
							<line x1={columns[tick.index]} x2={columns[tick.index]} y1={plotHeight}
								y2={plotHeight + AXIS_LABEL_GAP_PX / 2} stroke="var(--chart-axis)" />
							{#if tick.text}
								<text x={columns[tick.index]} y={plotHeight + AXIS_LABEL_GAP_PX / 2 + box.labels.fontSize}
									text-anchor={tick.anchor} font-size={box.labels.fontSize}
									fill={tick.index === shownIndex ? 'var(--color-text)' : 'var(--color-text-tertiary)'}
									font-weight={tick.index === shownIndex ? 'var(--console-control-weight)' : undefined}
									data-day-axis={tick.date}>{tick.text}</text>
							{/if}
						{/each}
						{#if hoveredIndex !== null}{@render selectionColumn(hoveredIndex, 'line')}{/if}
						{#if pinnedIndex !== null}{@render selectionColumn(pinnedIndex, 'pin', true)}{/if}
					</svg>
					<ChartReadout {readout} at={shownIndex} name="published-{card.name}" maxShare={chart.readout_max_share} compact hint="" touchHint={false} />
				</div>
			{/snippet}
			<KpiCard label={card.label} value={String(strip.total)} headerMeta={strip.bars.length > 1 ? `${strip.total} total` : null} rule={noRule} {headline} {trend} />
		{/each}
	</div>
	{#if counts.articles.bars.length > 1}<p class="tap-hint">Tap a day to read its count.</p>{/if}
{/if}
</section>
<style>
	.glance { grid-column: 1 / -1; }
	h3 {
		margin: 0 0 var(--console-control-gap);
		font-family: var(--font-display);
		font-size: var(--console-panel-title-size);
		line-height: var(--console-panel-title-leading);
		font-weight: var(--console-panel-title-weight);
	}
	.auto-grid :global(.kpi) {
		padding: var(--console-panel-padding);
		border: 1px solid var(--color-rule);
		border-radius: var(--console-panel-radius);
		background: var(--color-surface);
		box-shadow: var(--shadow-sm);
	}
	.tap-hint { display: none; }
	@media (hover: none) and (pointer: coarse) {
		.tap-hint { display: block; color: var(--color-text-secondary); margin-top: var(--console-control-gap); }
	}
	svg { inline-size: 100%; max-inline-size: 100%; block-size: auto; cursor: crosshair; }
	svg:focus:not(:focus-visible) { outline: none; }
	svg:focus-visible { outline: 2px solid var(--color-focus); outline-offset: 2px; }
	text { font-family: var(--font-data); letter-spacing: var(--console-small-tracking); }
</style>
