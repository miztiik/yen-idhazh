<script lang="ts">
	/** Draw each UTC day's or run's additions and removals as one bar, synchronized with the day selection. */
	import { onDestroy } from 'svelte';
	import ChartCrosshair from '$lib/charts/ChartCrosshair.svelte';
	import { CHART_HOVER_EVENT, type ChartHover } from '$lib/charts/readout-hover';
	import { readoutView } from '$lib/charts/readout-view';
	import { roundBarTopPath } from '$lib/charts/round-bar-top';
	import { dayMonth } from '$lib/format';
	import {
		CORPUS_FLOW_SERIES,
		corpusFlowParts,
		corpusHoverFacts,
		dayTickIndices,
		itemRectX,
		type CorpusPlotItem,
		type CorpusSelection,
		type CorpusView
	} from './corpus-charts';

	let { view, selection, pinned = false, width, density, formatInt, onHover, onPin, onStep, onClear }: {
		view: CorpusView;
		selection: CorpusSelection | null;
		pinned?: boolean;
		width: number;
		density: number;
		formatInt: (value: number) => string;
		onHover: (next: CorpusSelection | null) => void;
		onPin: (next: CorpusSelection) => void;
		onStep: (delta: 'prev' | 'next' | 'first' | 'last') => void;
		onClear: () => void;
	} = $props();

	const uid = $props.id();
	const LEFT = 46;
	const HEIGHT = 220;
	const TOP = 22;
	const BOTTOM = HEIGHT - 24;
	const svgWidth = $derived(Math.max(240, Math.floor(width)));
	const plotWidth = $derived(Math.max(120, svgWidth - LEFT - 10));
	const right = $derived(LEFT + plotWidth);
	const slotWidth = $derived(plotWidth / Math.max(1, view.days.length));
	const ticks = $derived(dayTickIndices(view.days.length, plotWidth, density));
	const selectedDayIndex = $derived(selection === null ? -1 : view.days.indexOf(selection.day));
	const barMax = $derived(Math.max(1, ...view.items.map((item) =>
		item.newRows === null ? 0 : item.newRows + item.unreplacedRows)));
	const yAxisTicks = $derived(barMax < 2 ? [0, barMax] : [0, Math.floor(barMax / 2), barMax]);
	const barsPerDay = $derived(view.effectiveGrain === 'run' ? view.peakRuns : 1);
	const positionedItems = $derived(view.items.flatMap((item) => {
		const dayIndex = view.days.indexOf(item.day);
		if (dayIndex < 0) return [];
		const geom = itemRectX(view.days.length, dayIndex, item.indexInDay, item.runsInDay, barsPerDay, LEFT, plotWidth);
		return [{ item, x: geom.x, w: geom.w }];
	}));

	let svgNode = $state<SVGSVGElement | null>(null);

	const yOf = (value: number) => BOTTOM - (value / barMax) * (BOTTOM - TOP);

	function segmentsOf(item: CorpusPlotItem) {
		const parts = corpusFlowParts(item);
		let below = 0;
		return CORPUS_FLOW_SERIES.flatMap((series) => {
			const count = parts[series.key];
			if (count <= 0) return [];
			const bottom = yOf(below);
			below += count;
			// A few removals in a large bar still leave a visible mark.
			const top = Math.min(yOf(below), bottom - 2);
			return [{ key: series.key, y: top, h: bottom - top, fill: `var(${series.token})` }];
		});
	}

	// In By run, the other runs of the selected day step back so the chosen one reads.
	const dimmed = (item: CorpusPlotItem) => selection?.item?.kind === 'run' && selection.day === item.day &&
		selection.item.key !== item.key;

	function resolvePointer(event: PointerEvent | MouseEvent): CorpusSelection | null {
		if (svgNode === null || view.days.length === 0) return null;
		const rect = svgNode.getBoundingClientRect();
		if (rect.width <= 0) return null;
		const x = ((event.clientX - rect.left) / rect.width) * svgWidth;
		if (x < LEFT || x > right) return null;
		const day = view.days[Math.min(view.days.length - 1, Math.max(0, Math.floor((x - LEFT) / slotWidth)))]!;
		const distance = (entry: { x: number; w: number }) => Math.abs(x - (entry.x + entry.w / 2));
		const nearest = positionedItems.filter((entry) => entry.item.day === day)
			.toSorted((a, b) => distance(a) - distance(b))[0];
		return { day, item: nearest?.item ?? null };
	}

	function publishHover(next: CorpusSelection | null, event?: PointerEvent) {
		if (svgNode === null) return;
		const reading = next === null
			? null
			: readoutView(corpusHoverFacts('flow', next.day, next.item, view.unavailable.has(next.day), formatInt));
		const detail: ChartHover = reading === null || event === undefined
			? { source: svgNode, reading: null }
			: { source: svgNode, reading, name: 'corpus-flow', x: event.clientX, y: event.clientY, footnote: false };
		svgNode.dispatchEvent(new CustomEvent<ChartHover>(CHART_HOVER_EVENT, { detail, bubbles: true }));
	}

	function handleMove(event: PointerEvent) {
		if (event.pointerType === 'touch' || event.buttons !== 0) return;
		const hit = resolvePointer(event);
		onHover(hit);
		publishHover(hit, event);
	}

	function handleLeave() {
		onHover(null);
		publishHover(null);
	}

	function handleClick(event: MouseEvent) {
		const hit = resolvePointer(event);
		if (hit !== null) onPin(hit);
	}

	function handleKeyDown(event: KeyboardEvent) {
		if (event.key === 'ArrowLeft') { event.preventDefault(); onStep('prev'); }
		else if (event.key === 'ArrowRight') { event.preventDefault(); onStep('next'); }
		else if (event.key === 'Home') { event.preventDefault(); onStep('first'); }
		else if (event.key === 'End') { event.preventDefault(); onStep('last'); }
		else if (event.key === 'Enter' && selection !== null) { event.preventDefault(); onPin(selection); }
		else if (event.key === 'Escape') { onClear(); publishHover(null); }
	}

	onDestroy(() => publishHover(null));
</script>

<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions (Single keyboard tab stop for synchronized bar inspection.) -->
<svg
	bind:this={svgNode}
	class="plot"
	viewBox="0 0 {svgWidth} {HEIGHT}"
	width={svgWidth}
	height={HEIGHT}
	role="group"
	tabindex="0"
	aria-label="Articles added and removed over UTC time"
	aria-keyshortcuts="ArrowLeft ArrowRight Home End Enter Escape"
	data-chart-type="dateSeries"
	data-chart-name="corpus-flow"
	data-chart-hover="corpus-flow"
	data-readout-records
	onpointermove={handleMove}
	onpointerleave={handleLeave}
	onclick={handleClick}
	onkeydown={handleKeyDown}
>
	{#if selectedDayIndex >= 0}
		<ChartCrosshair
			x={LEFT + (selectedDayIndex + 0.5) * slotWidth}
			top={TOP}
			bottom={BOTTOM}
			bandWidth={slotWidth}
			bandLeft={LEFT}
			bandRight={right}
			{pinned}
			bandAttributes={{ 'data-day-selected': 'true' }}
		/>
	{/if}

	{#each yAxisTicks as value (value)}
		<line x1={LEFT} y1={yOf(value)} x2={right} y2={yOf(value)} class={value === 0 ? 'axis-line' : 'grid-line'} />
		<text x={LEFT - 6} y={yOf(value)} text-anchor="end" dominant-baseline="central">{formatInt(value)}</text>
	{/each}
	<line x1={LEFT} y1={TOP} x2={LEFT} y2={BOTTOM} class="axis-line" />

	{#each positionedItems as entry, index (entry.item.key)}
		{#if entry.item.newRows === null}
			<line x1={entry.x} y1={BOTTOM - 2} x2={entry.x + entry.w} y2={BOTTOM - 2} class="uncounted"
				data-corpus-flow-uncounted={entry.item.key} />
		{:else}
			{@const segments = segmentsOf(entry.item)}
			{@const top = segments.at(-1)?.y ?? BOTTOM}
			<g class:dimmed={dimmed(entry.item)} data-corpus-flow-bar={entry.item.key}>
				<!-- A full-height target keeps a short or empty bar hoverable. -->
				<rect x={entry.x} y={TOP} width={entry.w} height={BOTTOM - TOP} fill="transparent" />
				{#if segments.length > 0}
					<clipPath id="{uid}-clip-{index}"><path d={roundBarTopPath(entry.x, top, entry.w, BOTTOM - top)} /></clipPath>
					<g clip-path="url(#{uid}-clip-{index})">
						{#each segments as segment (segment.key)}
							<rect x={entry.x} y={segment.y} width={entry.w} height={segment.h} fill={segment.fill} />
						{/each}
					</g>
				{/if}
			</g>
		{/if}
	{/each}

	<g aria-hidden="true">
		{#each ticks as dayIndex (dayIndex)}
			{@const day = view.days[dayIndex]}
			{#if day !== undefined}
				{@const cx = LEFT + (dayIndex + 0.5) * slotWidth}
				<line x1={cx} y1={BOTTOM} x2={cx} y2={BOTTOM + 4} class="axis-line" />
				<text x={cx} y={BOTTOM + 16} text-anchor="middle" class:selected={selection?.day === day}>{dayMonth(day)}</text>
			{/if}
		{/each}
	</g>
</svg>

<style>
	.plot { display: block; inline-size: 100%; block-size: auto; user-select: none; touch-action: pan-y pinch-zoom; cursor: crosshair; }
	.plot:focus-visible { outline: 2px solid var(--color-focus); outline-offset: 2px; }
	.grid-line { stroke: var(--chart-grid); stroke-width: 1; shape-rendering: crispEdges; }
	.axis-line { stroke: var(--chart-axis); stroke-width: 1; shape-rendering: crispEdges; }
	.uncounted { stroke: var(--color-text-tertiary); stroke-width: 2; stroke-dasharray: 3 2; }
	.dimmed { opacity: 0.35; }
	text { fill: var(--color-text-secondary); font-size: var(--console-small-size); font-variant-numeric: tabular-nums; }
	text.selected { fill: var(--color-text); font-weight: var(--console-panel-title-weight); }
</style>
