<script lang="ts">
	/** Draw daily Corpus harvester run blocks synchronized with the panel's green day selection. */
	import { onDestroy } from 'svelte';
	import { absentHatch } from '$lib/charts/d3/ordered-colour';
	import { CHART_HOVER_EVENT, type ChartHover } from '$lib/charts/readout-hover';
	import { readoutView } from '$lib/charts/readout-view';
	import { dayMonth } from '$lib/format';
	import {
		corpusHoverFacts,
		corpusRunKey,
		dayTickIndices,
		type CorpusSelection,
		type CorpusView
	} from './corpus-charts';
	import { corpusBucketOf, corpusBucketStyle, type CorpusStatus } from './corpus-run-rows';
	import type { OperationsBlockRules } from './status-block-rules';

	let {
		view,
		selection,
		width,
		density,
		rules,
		formatInt,
		formatPct,
		onHover,
		onPin,
		onStep,
		onClear
	}: {
		view: CorpusView;
		selection: CorpusSelection | null;
		width: number;
		density: number;
		rules: OperationsBlockRules;
		formatInt: (value: number) => string;
		formatPct: (value: number) => string;
		onHover: (next: CorpusSelection | null) => void;
		onPin: (next: CorpusSelection) => void;
		onStep: (delta: 'prev' | 'next' | 'first' | 'last') => void;
		onClear: () => void;
	} = $props();

	const uid = $props.id();
	const vstripeId = `${uid}-vstripe`;
	const dstripeId = `${uid}-dstripe`;
	const hatchId = `${uid}-hatch`;
	const hatch = absentHatch({ degrees: 135, gapPx: 2, linePx: 1 });
	const HEIGHT = 92;
	const LEFT = 44;
	const TOP = 10;
	const BOTTOM = HEIGHT - 24;

	let svgNode = $state<SVGSVGElement | null>(null);
	const plotWidth = $derived(Math.max(120, Math.floor(width) - LEFT - 10));
	const right = $derived(LEFT + plotWidth);
	const slotWidth = $derived(plotWidth / Math.max(1, view.days.length));
	const boxSize = $derived(Math.max(rules.boxMinPx, Math.min(rules.boxMaxPx + 2, Math.floor((slotWidth - 6) / 2))));
	const gap = 2;
	const ticks = $derived(dayTickIndices(view.days.length, plotWidth, density));
	const selectedDayIndex = $derived(selection === null ? -1 : view.days.indexOf(selection.day));

	interface BlockGeometry {
		readonly key: string;
		readonly day: string;
		readonly x: number;
		readonly y: number;
		readonly bucket: keyof typeof corpusBucketStyle;
	}

	const drawnBlocks = $derived.by(() => {
		const out: BlockGeometry[] = [];
		const maxRows = Math.max(1, Math.floor((BOTTOM - TOP - 4) / (boxSize + gap)));
		view.days.forEach((day, dayIndex) => {
			if (view.unavailable.has(day)) return;
			const runs = view.byDay.get(day) ?? [];
			if (runs.length === 0) return;
			const cols = Math.min(rules.maxSubCols, Math.max(1, Math.ceil(runs.length / maxRows)));
			const groupW = cols * boxSize + (cols - 1) * gap;
			const startX = LEFT + dayIndex * slotWidth + (slotWidth - groupW) / 2;
			runs.forEach((run, runIndex) => {
				const col = Math.floor(runIndex / maxRows);
				const row = runIndex % maxRows;
				const bucket = corpusBucketOf(String(run.status) as CorpusStatus);
				out.push({
					key: view.effectiveGrain === 'run' ? corpusRunKey(run) : day,
					day,
					x: startX + col * (boxSize + gap),
					y: BOTTOM - (row + 1) * boxSize - row * gap - 2,
					bucket
				});
			});
		});
		return out;
	});

	function paintFor(bucket: keyof typeof corpusBucketStyle): string {
		if (bucket === 'updated') return corpusBucketStyle.updated.fill;
		if (bucket === 'contended') return `url(#${vstripeId})`;
		if (bucket === 'failed') return `url(#${dstripeId})`;
		return 'none';
	}

	function resolvePointer(event: PointerEvent | MouseEvent): CorpusSelection | null {
		if (svgNode === null || view.days.length === 0) return null;
		const rect = svgNode.getBoundingClientRect();
		if (rect.width <= 0) return null;
		const x = ((event.clientX - rect.left) / rect.width) * Math.max(1, Math.floor(width));
		if (x < LEFT || x > right) return null;
		const dayIndex = Math.min(view.days.length - 1, Math.max(0, Math.floor((x - LEFT) / slotWidth)));
		const day = view.days[dayIndex]!;
		const dayBlocks = drawnBlocks.filter((block) => block.day === day);
		if (dayBlocks.length === 0) return { day, item: null };
		const y = ((event.clientY - rect.top) / rect.height) * HEIGHT;
		let best = dayBlocks[dayBlocks.length - 1]!;
		let bestDist = Infinity;
		for (const block of dayBlocks) {
			const dx = x - (block.x + boxSize / 2);
			const dy = y - (block.y + boxSize / 2);
			const dist = dx * dx + dy * dy;
			if (dist < bestDist) { bestDist = dist; best = block; }
		}
		const item = view.items.find((entry) => entry.key === best.key)
			?? view.items.findLast((entry) => entry.day === day)
			?? null;
		return { day, item };
	}

	function publishHover(next: CorpusSelection | null, event?: PointerEvent) {
		if (svgNode === null) return;
		const reading = next === null
			? null
			: readoutView(corpusHoverFacts('cadence', next.day, next.item, view.unavailable.has(next.day), formatInt, formatPct));
		const detail: ChartHover = reading === null || event === undefined
			? { source: svgNode, reading: null }
			: { source: svgNode, reading, name: 'corpus-cadence', x: event.clientX, y: event.clientY, footnote: false };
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

<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions (Single keyboard tab stop for synchronized cadence inspection.) -->
<svg
	bind:this={svgNode}
	class="plot"
	viewBox="0 0 {Math.max(1, Math.floor(width))} {HEIGHT}"
	width={Math.max(1, Math.floor(width))}
	height={HEIGHT}
	role="group"
	tabindex="0"
	aria-label="Corpus harvester run cadence by UTC day"
	aria-keyshortcuts="ArrowLeft ArrowRight Home End Enter Escape"
	data-chart-type="statusBlocks"
	data-chart-name="corpus-cadence"
	data-chart-hover="corpus-cadence"
	data-readout-records
	onpointermove={handleMove}
	onpointerleave={handleLeave}
	onclick={handleClick}
	onkeydown={handleKeyDown}
>
	<defs>
		<pattern id={vstripeId} width="3.5" height="3.5" patternUnits="userSpaceOnUse">
			<rect width="3.5" height="3.5" fill={corpusBucketStyle.contended.fill} />
			<line x1="2.8" y1="0" x2="2.8" y2="3.5" stroke="var(--color-surface)" stroke-width="1" />
		</pattern>
		<pattern id={dstripeId} width="4" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
			<rect width="4" height="4" fill={corpusBucketStyle.failed.fill} />
			<line x1="3" y1="0" x2="3" y2="4" stroke="var(--color-surface)" stroke-width="1" />
		</pattern>
		<pattern id={hatchId} width={hatch.tile.size} height={hatch.tile.size} patternUnits="userSpaceOnUse" patternTransform={hatch.tile.transform}>
			<line x1={hatch.gapPx} y1="0" x2={hatch.gapPx} y2={hatch.tile.size} stroke={hatch.ink} stroke-width={hatch.linePx} />
		</pattern>
	</defs>

	{#if selectedDayIndex >= 0}
		{@const sx = LEFT + selectedDayIndex * slotWidth}
		<rect x={sx} y={TOP} width={slotWidth} height={BOTTOM - TOP} fill="var(--console-selected)" data-day-selected="true" pointer-events="none" />
		<line x1={sx + slotWidth / 2} y1={TOP} x2={sx + slotWidth / 2} y2={BOTTOM} class="day-guide" pointer-events="none" />
	{/if}

	<line x1={LEFT} y1={BOTTOM + 0.5} x2={right} y2={BOTTOM + 0.5} stroke="var(--chart-axis)" stroke-width="1" />

	{#each view.days as day, dayIndex (day)}
		{#if view.unavailable.has(day)}
			<rect
				x={LEFT + dayIndex * slotWidth + 3}
				y={BOTTOM - 7}
				width={Math.max(4, slotWidth - 6)}
				height="6"
				fill="url(#{hatchId})"
				stroke="var(--chart-grid)"
				stroke-width="1"
				data-block-unavailable={day}
			/>
		{/if}
	{/each}

	{#each drawnBlocks as block (`${block.key}-${block.x}-${block.y}`)}
		{@const isSelected = selection?.item != null && (view.effectiveGrain === 'run' ? selection.item.key === block.key : selection.item.day === block.day)}
		{#if block.bucket === 'unchanged'}
			<rect
				x={block.x + 0.5}
				y={block.y + 0.5}
				width={Math.max(1, boxSize - 1)}
				height={Math.max(1, boxSize - 1)}
				fill="none"
				stroke={corpusBucketStyle.unchanged.fill}
				stroke-width="1.25"
				data-block-tone={block.bucket}
			/>
		{:else}
			<rect x={block.x} y={block.y} width={boxSize} height={boxSize} fill={paintFor(block.bucket)} data-block-tone={block.bucket} />
		{/if}
		{#if isSelected}
			<rect x={block.x - 1.5} y={block.y - 1.5} width={boxSize + 3} height={boxSize + 3} class="selected-outline" />
		{/if}
	{/each}

	<g class="axis" aria-hidden="true">
		{#each ticks as dayIndex (dayIndex)}
			{@const day = view.days[dayIndex]}
			{#if day !== undefined}
				{@const cx = LEFT + (dayIndex + 0.5) * slotWidth}
				<line x1={cx} y1={BOTTOM} x2={cx} y2={BOTTOM + 4} stroke="var(--chart-axis)" stroke-width="1" />
				<text x={cx} y={BOTTOM + 16} text-anchor="middle" class:selected={selection?.day === day}>{dayMonth(day)}</text>
			{/if}
		{/each}
	</g>
</svg>

<style>
	.plot { display: block; inline-size: 100%; block-size: auto; user-select: none; touch-action: pan-y pinch-zoom; }
	.plot:focus-visible { outline: 2px solid var(--color-focus); outline-offset: 2px; }
	.day-guide { stroke: var(--color-accent); stroke-width: 1; stroke-opacity: 0.55; shape-rendering: crispEdges; }
	.selected-outline { fill: none; stroke: var(--color-text); stroke-width: 1.5; pointer-events: none; }
	.axis text { fill: var(--color-text-secondary); font-size: var(--console-small-size); font-variant-numeric: tabular-nums; }
	.axis text.selected { fill: var(--color-text); font-weight: var(--console-panel-title-weight); }
</style>
