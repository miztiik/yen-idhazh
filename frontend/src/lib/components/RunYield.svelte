<script lang="ts">
	/** Articles published against planned, one group a day.
	 *
	 * The shape this replaced was a two-slice donut over the whole manifest set:
	 * one ratio, no window, no days. It could say 92 percent finished and it
	 * could not say which day went wrong, which is the only question an operator
	 * opens this page with. A month that publishes 95 percent on twenty-nine days
	 * and nothing at all on the thirtieth drew the same slice as a month that
	 * lost five percent every day.
	 *
	 * **The three counts are not a partition, and this chart never draws them as
	 * one.** `planned` and `failed` are per-run sums; `published` is the day's
	 * distinct published set, so a story a later run skipped is planned twice and
	 * published once. An item a run skipped belongs to none of the three. That is
	 * why they sit side by side rather than stacked, and why the yield line is
	 * not bounded above by 100 percent - a day over the ceiling draws at the
	 * ceiling and prints its true figure in the readout, never clamped in the
	 * number.
	 *
	 * **It hands its days to whatever stands under it.** `below` is drawn inside
	 * this figure with the very slots the bars were placed by, so a figure under
	 * the chart lands on the chart's days by construction rather than by a second
	 * calculation that happens to agree today. The readout that prints a picked
	 * day is its caller's: `Run health` prints one readout for this chart and the
	 * run squares together.
	 *
	 * The counts come from the committed day-metrics records the page already
	 * opens, so drawing this costs no file the console was not reading.
	 */
	import type { Snippet } from 'svelte';
	import { daySlots, type DaySlots } from '$lib/charts/day-slots';
	import {
		chartWidth,
		coverage,
		coverageRegions,
		dayTicks,
		linearAxis,
		observeWidth
	} from '$lib/charts/frame';
	import { useChartFrame } from '$lib/charts/label-context';
	import { pointerReadout, type Readout } from '$lib/charts/readout';
	import ChartCrosshair from '$lib/charts/ChartCrosshair.svelte';
	import TrendDots from '$lib/charts/TrendDots.svelte';
	import { measuredTrendPath, measuredTrendPoints } from '$lib/charts/measured-trend';
	import {
		placeOnYieldAxis,
		plannedDays,
		yieldCount,
		yieldPercent,
		yieldRuns,
		YIELD_AXIS_TICKS,
		YIELD_LINE_TOKEN,
		YIELD_SERIES,
		type RunYieldDay,
		type RunYieldLoad
	} from '$lib/charts/run-yield';
	import { grouped as formatGrouped } from '$lib/charts/series';
	import { useNumberFormat } from '$lib/number-format-context';
	import { countDays, nameSpan } from '$lib/console/span-words';
	import { shortDate } from '$lib/format';

	let {
		load,
		height,
		width,
		tickDensity,
		readout = null,
		selected = $bindable(null),
		descriptionId,
		onPick,
		below
	}: {
		/** One column a day of the window, from `runYield`. */
		load: RunYieldLoad;
		/** The whole SVG, margins included. */
		height: number;
		/** The column, until the element has been measured. */
		width: number;
		/** The most date labels the day axis may carry - `chart.tick_density`. */
		tickDensity: number;
		readout?: Readout | null;
		/** The day picked on this chart or on a figure beside it, or null for none. */
		selected?: number | null;
		descriptionId?: string;
		/** A deliberate pick on this chart - a step key or a tap, never a hover. */
		onPick?: (index: number) => void;
		/** What stands under the chart's date row, handed the visible frame's day
		 * slots and whether the run squares need their own strip. */
		below?: Snippet<[DaySlots, boolean]>;
	} = $props();
	const numberFormat = useNumberFormat();
	const frame = useChartFrame();
	const grouped = (value: number) => formatGrouped(value, numberFormat);

	/** Room on the right for the yield axis, on the left for an article count
	 * that reaches four digits, and above for the two axis titles - a chart with
	 * two y scales has to say which is which. Same frame as the failure chart,
	 * which is the same shape with the same two scales. */
	const CHART_MARGIN = { top: 26, right: 46, bottom: 26, left: 42 };

	/** Below this visible chart width the squares keep their own date strip. */
	const RUN_STRIP_BELOW_PX = 480;

	/** Leave at least one CSS pixel per bar and one between groups. */
	const GROUP_MAX = 30;
	const GROUP_MIN = YIELD_SERIES.length;

	let measured = $state<number | null>(null);
	let plotScroll = $state<HTMLDivElement>();

	const windowDays = $derived(load.columns.length);
	const visibleWidth = $derived(chartWidth(measured, width));
	const minWidth = $derived(CHART_MARGIN.left + CHART_MARGIN.right + windowDays * (GROUP_MIN + 1));
	const scrolling = $derived(minWidth > visibleWidth);
	const box = $derived(frame(Math.max(visibleWidth, minWidth), height, CHART_MARGIN));
	const plotLeft = $derived(scrolling ? box.left : 0);
	const plotWidth = $derived(scrolling ? box.innerWidth : box.width);
	const slots = $derived(daySlots(box.width, load.columns.length, box.margin));
	const squareSlots = $derived(scrolling ? daySlots(visibleWidth, windowDays, box.margin) : slots);
	const volume = $derived(linearAxis([0, load.peak], [box.bottom, box.top]));
	// A count of items has no half. A domain of two draws ticks at 0.5, and a
	// console cell never prints a decimal.
	const volumeTicks = $derived(volume.ticks.filter((tick) => Number.isInteger(tick)));
	const runStrip = $derived(scrolling || visibleWidth < RUN_STRIP_BELOW_PX);
	const group = $derived(Math.max(GROUP_MIN, Math.min(GROUP_MAX, slots.slot - 2)));
	const barWidth = $derived(group / YIELD_SERIES.length);

	function centre(index: number): number {
		return slots.centres[index] ?? slots.left;
	}

	function barX(index: number, position: number): number {
		return centre(index) - group / 2 + position * barWidth;
	}

	function barTop(value: number): number {
		return volume.scale(value);
	}

	function barHeight(value: number): number {
		return Math.max(value > 0 ? 1 : 0, volume.scale(0) - volume.scale(value));
	}

	/** One bar's sentence, kept on the bar as its name, with the day spelled the
	 * way the strip under the chart heads it. */
	function barTitle(column: RunYieldDay, entry: (typeof YIELD_SERIES)[number]): string {
		const value = yieldCount(column, entry.key);
		return `${shortDate(column.date)}: ${grouped(value)} ${entry.label.toLowerCase()}`;
	}

	const planned = $derived(plannedDays(load.columns));
	const covered = $derived(coverage(planned));
	const emptySpans = $derived(
		coverageRegions(
			covered,
			load.columns.map((column) => column.date),
			slots.centres,
			box
		)
	);

	/** Which columns carry a date. The columns are evenly spaced but the slot is
	 * not the plot, so the centres go to the helper rather than a width. */
	const dateAxis = $derived(
		dayTicks(
			load.columns.map((column) => column.date),
			{ density: tickDensity, columns: slots.centres, labels: box.labels }
		)
	);

	/** Where a share draws, in this frame's pixels. The ceiling rule is the
	 * module's, so the axis cannot drift from the arithmetic that places on it. */
	function rateY(rate: number): number {
		return box.bottom - placeOnYieldAxis(rate) * box.innerHeight;
	}

	/** The day in one sentence: the share, and what it is a share of. Never a
	 * bare percentage - a share with no denominator invites a trend that is not
	 * there. */
	function sentence(column: RunYieldDay): string {
		const day = shortDate(column.date);
		if (column.yield === null) {
			return `${day}: no article was planned`;
		}
		return `${day}: ${grouped(column.published)} published of the ${grouped(column.planned)} planned, ${grouped(column.failed)} failed, share published ${yieldPercent(column.yield)}`;
	}

	const totals = $derived(
		load.columns.reduce(
			(sum, column) => ({
				planned: sum.planned + column.planned,
				published: sum.published + column.published
			}),
			{ planned: 0, published: 0 }
		)
	);

	const headline = $derived(
		`Articles published against planned over ${countDays(windowDays)}: ${grouped(totals.published)} published of the ${grouped(totals.planned)} planned. The line is the share published, on the right axis.`
	);

	/** Where a pointer can land: one mark a day, on the day's own centre. */
	const marks = $derived(slots.centres.map((x) => ({ x: x - plotLeft })));
	const guide = $derived(selected === null ? null : (slots.centres[selected] ?? null));
	const yieldSlots = $derived(load.columns.map((column, index) => column.yield === null ? null : {
		column, index, x: centre(index), y: rateY(column.yield)
	}));
	const samples = $derived(measuredTrendPoints(yieldSlots));
	const paths = $derived(yieldRuns(load.columns).map((run) => measuredTrendPath(run.map((index) => yieldSlots[index]))));

	$effect(() => {
		const newest = windowDays - 1;
		if (!scrolling || !plotScroll) return;
		const request = requestAnimationFrame(() => reveal(newest));
		return () => cancelAnimationFrame(request);
	});

	/** Follow an intentional pick, not hover or the start of a swipe. */
	export function reveal(index: number): void {
		const node = plotScroll;
		const mark = marks[index];
		if (!scrolling || !node || !mark) return;
		const left = mark.x - slots.slot / 2;
		const right = mark.x + slots.slot / 2;
		if (left < node.scrollLeft) node.scrollLeft = left;
		else if (right > node.scrollLeft + node.clientWidth) node.scrollLeft = right - node.clientWidth;
	}
</script>

{#snippet axisTitles(right: number)}
	<text x="0" y={box.labels.fontSize} fill="var(--color-text-tertiary)" font-size={box.labels.fontSize}>Articles</text>
	<text x={right} y={box.labels.fontSize} text-anchor="end" fill="var(--color-text-tertiary)" font-size={box.labels.fontSize}
		>Published, % of planned</text>
{/snippet}

{#snippet countAxis()}
	{#each volumeTicks as tick (tick)}
		<text x={box.left - 5} y={volume.scale(tick) + 3.5} text-anchor="end"
			fill="var(--color-text-tertiary)" font-size={box.labels.fontSize}>{grouped(tick)}</text>
	{/each}
	<line x1={box.left} x2={box.left} y1={box.top} y2={box.bottom} stroke="var(--chart-axis)" />
{/snippet}

{#snippet shareAxis()}
	{#each YIELD_AXIS_TICKS as tick (tick)}
		<text x={box.right + 5} y={rateY(tick) + 3.5} text-anchor="start"
			fill="var(--color-text-tertiary)" font-size={box.labels.fontSize}
			data-yield-tick={tick}>{Math.round(tick * 100)}%</text>
	{/each}
	<line x1={box.right} x2={box.right} y1={box.top} y2={box.bottom} stroke="var(--chart-axis)" />
{/snippet}

<figure
	class="mt-4"
	data-run-yield-days={load.columns.length}
	use:observeWidth={(value) => (measured = value)}
>
	{#if load.empty}
		<p class="text-[0.9375rem] text-text-secondary" data-run-yield-empty>
			No run planned an article in {nameSpan(windowDays)}.
		</p>
	{:else}
		<div class="yield-frame" class:scrolling
			style:--count-axis-width={`${box.left}px`} style:--share-axis-width={`${box.width - box.right}px`}>
		{#if scrolling}
			<svg class="axis-titles" width={visibleWidth} height={box.top} aria-hidden="true">
				{@render axisTitles(visibleWidth)}
			</svg>
			<svg class="fixed-axis" width={box.left} height={box.height} aria-hidden="true">
				{@render countAxis()}
			</svg>
		{/if}
		<div class="yield-scroll" data-run-yield-scroll={scrolling ? '' : undefined} bind:this={plotScroll}>
		<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
		<svg
			class="yield-plot block focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
			class:max-w-full={!scrolling}
			width={plotWidth}
			height={box.height}
			viewBox={`${plotLeft} 0 ${plotWidth} ${box.height}`}
			role="img"
			tabindex="0"
			aria-label={headline}
			aria-describedby={descriptionId}
			data-run-yield-chart
			onkeydowncapture={(event) => {
				if (event.key === 'Escape') reveal(windowDays - 1);
			}}
			use:pointerReadout={{
				marks,
				width: plotWidth,
				hover: { name: 'run-health', readout },
				onSelect: (index) => (selected = index),
				selected,
				resting: scrolling ? windowDays - 1 : undefined,
				onPick: (index) => { reveal(index); onPick?.(index); }
			}}
		>
			<!-- The span nothing was planned on, drawn before the grid so the tint sits
			     under every mark rather than over one. It carries no words of its own:
			     the panel says what the tint is, and the strip says of each day in it
			     that nothing was planned. -->
			{#each emptySpans as span (span.from)}
				<rect
					x={span.x}
					y={box.top}
					width={span.width}
					height={box.innerHeight}
					fill="var(--color-surface-sunken)"
					data-coverage-empty={span.from}
					data-coverage-empty-to={span.to}
				/>
			{/each}
			{#if !scrolling}{@render axisTitles(box.width)}{/if}

			{#each volumeTicks as tick (tick)}
				<line
					x1={box.left}
					x2={box.right}
					y1={volume.scale(tick)}
					y2={volume.scale(tick)}
					stroke="var(--chart-grid)"
				/>
			{/each}

			{#if !scrolling}{@render countAxis()}{@render shareAxis()}{/if}
			<line x1={box.left} x2={box.right} y1={box.bottom} y2={box.bottom} stroke="var(--chart-axis)" />

			{#each load.columns as column, index (column.date)}
				{#each YIELD_SERIES as entry, position (entry.key)}
					{#if yieldCount(column, entry.key) > 0}
						<rect
							x={barX(index, position)}
							y={barTop(yieldCount(column, entry.key))}
							width={barWidth}
							height={barHeight(yieldCount(column, entry.key))}
							fill="var({entry.token})"
							role="img"
							aria-label={barTitle(column, entry)}
							data-run-bar={entry.key}
							data-run-bar-day={column.date}
						/>
					{/if}
				{/each}
			{/each}

			<!-- The mark stays where the date was dropped, so a reader counting
			     columns keeps the grid. -->
			{#each dateAxis as tick (tick.index)}
				<line
					x1={centre(tick.index)}
					x2={centre(tick.index)}
					y1={box.bottom}
					y2={box.bottom + 4}
					stroke="var(--color-text-tertiary)"
					data-day-tick={tick.date}
				/>
				{#if tick.text}
					<text
						x={centre(tick.index)}
						y={box.bottom + 16}
						text-anchor={tick.anchor}
						fill="var(--color-text-tertiary)"
						font-size={box.labels.fontSize}
						data-day-axis>{tick.text}</text
					>
				{/if}
			{/each}

			<ChartCrosshair x={guide} top={box.top} bottom={box.bottom} attributes={{ 'data-run-yield-chart': 'guide' }} />
			{#each paths as path, index (index)}
				<path
					d={path}
					fill="none"
					stroke="var({YIELD_LINE_TOKEN})"
					stroke-width="1.75"
					data-yield-line
				/>
			{/each}
			<TrendDots points={samples} paint={`var(${YIELD_LINE_TOKEN})`} active={(sample) => sample.index === selected}
				attributes={({ column }) => ({ 'data-yield-mark': column.date, role: 'img', 'aria-label': sentence(column) })} />
		</svg>
		</div>
		{#if scrolling}
			<svg class="fixed-axis" width={box.width - box.right} height={box.height}
				viewBox={`${box.right} 0 ${box.width - box.right} ${box.height}`} aria-hidden="true">
				{@render shareAxis()}
			</svg>
		{/if}
		</div>
		{#if scrolling}<p class="pan-hint">Scroll the chart for earlier days.</p>{/if}
	{/if}
	{#if below}{@render below(squareSlots, runStrip)}{/if}
</figure>

{#if !load.empty}
	<!-- Every day in words, for a reader who cannot point at a column. The readout
	     under the figures holds one day at a time and a pointer is how it changes. -->
	<ul class="sr-only" data-run-yield-values>
		{#each load.columns as column (column.date)}
			<li>{sentence(column)}</li>
		{/each}
	</ul>
{/if}

<style>
	.yield-frame.scrolling {
		position: relative;
		display: grid;
		grid-template-columns: var(--count-axis-width) minmax(0, 1fr) var(--share-axis-width);
	}
	.scrolling .yield-scroll { overflow-x: auto; }
	.scrolling .yield-plot { max-inline-size: none; outline-offset: calc(-1 * var(--space-1)); }
	.fixed-axis { overflow: visible; }
	.axis-titles { position: absolute; inset-block-start: 0; pointer-events: none; }
	.pan-hint { margin: 0; color: var(--color-text-secondary); font-size: var(--console-small-size); }
</style>
