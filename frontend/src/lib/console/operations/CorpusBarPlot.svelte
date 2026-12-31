<script lang="ts">
	/** Draw synchronized UTC bars for Corpus storage, removals, historical replacement, and intake yield. */
	import { onDestroy } from 'svelte';
	import ChartCrosshair from '$lib/charts/ChartCrosshair.svelte';
	import { CHART_HOVER_EVENT, type ChartHover } from '$lib/charts/readout-hover';
	import { readoutView } from '$lib/charts/readout-view';
	import { roundBarTopPath, roundBarTopRadius } from '$lib/charts/round-bar-top';
	import { thermalPaint } from '$lib/charts/thermal-ramp';
	import { dayMonth } from '$lib/format';
	import {
		CORPUS_YIELD_SERIES,
		corpusHoverFacts,
		dayTickIndices,
		itemRectX,
		type CorpusPlotItem,
		type CorpusSelection,
		type CorpusView
	} from './corpus-charts';

	let {
		kind,
		view,
		selection,
		pinned = false,
		width,
		density,
		defaultCapacity,
		defaultMonthlyTarget,
		storedSummary,
		formatInt,
		formatPct,
		onHover,
		onPin,
		onStep,
		onClear
	}: {
		kind: 'stored' | 'replaced' | 'removed' | 'yield';
		view: CorpusView;
		selection: CorpusSelection | null;
		pinned?: boolean;
		width: number;
		density: number;
		defaultCapacity: number;
		defaultMonthlyTarget: number;
		storedSummary: { rowsAfter: number; capacityRows: number } | null;
		formatInt: (value: number) => string;
		formatPct: (value: number) => string;
		onHover: (next: CorpusSelection | null) => void;
		onPin: (next: CorpusSelection) => void;
		onStep: (delta: 'prev' | 'next' | 'first' | 'last') => void;
		onClear: () => void;
	} = $props();

	const uid = $props.id();
	const LEFT = 46;
	const RIGHT_PAD = 10;
	const HEIGHT = $derived(kind === 'yield' ? 190 : 200);
	const TOP = $derived(kind === 'yield' ? 14 : 22);
	const BOTTOM = $derived(HEIGHT - 24);
	const svgWidth = $derived(Math.max(240, Math.floor(width)));
	const plotWidth = $derived(Math.max(120, svgWidth - LEFT - RIGHT_PAD));
	const plotHeight = $derived(BOTTOM - TOP);
	const right = $derived(LEFT + plotWidth);
	const slotWidth = $derived(plotWidth / Math.max(1, view.days.length));
	const ticks = $derived(dayTickIndices(view.days.length, plotWidth, density));
	const selectedDayIndex = $derived(selection === null ? -1 : view.days.indexOf(selection.day));
	const chartName = $derived(`corpus-${kind}`);
	const ariaLabel = $derived(
		kind === 'stored'
			? 'Articles stored against capacity over UTC time'
			: kind === 'replaced'
				? 'Monthly older articles replaced over UTC time'
				: kind === 'removed' ? 'Articles removed over UTC time' : 'Normalized 100 percent intake yield and rejections'
	);

	let svgNode = $state<SVGSVGElement | null>(null);

	const verifiedStored = $derived(view.items.filter((item) => item.rowsAfter !== null));
	const verifiedReplaced = $derived(
		view.items.filter((item) => item.monthReplacedAfter !== null && item.monthTargetRows !== null)
	);
	const storageCap = $derived(
		Math.max(defaultCapacity, ...verifiedStored.map((item) => item.capacityRows ?? defaultCapacity))
	);
	const storageMax = $derived(
		Math.max(storageCap, ...verifiedStored.map((item) => item.rowsAfter ?? 0))
	);
	const replacementTarget = $derived(
		Math.max(1, ...verifiedReplaced.map((item) => item.monthTargetRows ?? defaultMonthlyTarget), defaultMonthlyTarget)
	);
	const replacementMax = $derived(
		Math.max(replacementTarget, ...verifiedReplaced.map((item) => item.monthReplacedAfter ?? 0))
	);
	const removalMax = $derived(Math.max(1, ...view.items.map(item => item.evictedRows ?? 0)));
	const yAxisTicks = $derived(
		kind === 'stored'
			? [0, Math.round(storageCap / 2), storageCap]
			: kind === 'replaced'
				? [0, Math.round(replacementTarget / 2), replacementTarget]
				: kind === 'removed' ? (removalMax < 2 ? [0, removalMax] : [0, Math.floor(removalMax / 2), removalMax])
					: [0, 50, 100]
	);
	const allZeroReplaced = $derived(
		verifiedReplaced.length > 0 && verifiedReplaced.every((item) => item.monthReplacedAfter === 0)
	);
	const lastStoredKey = $derived(verifiedStored.at(-1)?.key ?? null);

	function yOf(value: number): number {
		const max = kind === 'stored' ? storageMax : kind === 'replaced' ? replacementMax : kind === 'removed' ? removalMax : 100;
		return BOTTOM - (value / Math.max(1, max)) * plotHeight;
	}

	function tickLabel(value: number): string {
		return kind === 'yield' ? `${value}%` : formatInt(value);
	}

	const positionedItems = $derived.by(() => {
		const list: { item: CorpusPlotItem; dayIndex: number; x: number; w: number }[] = [];
		for (const item of view.items) {
			const dayIndex = view.days.indexOf(item.day);
			if (dayIndex < 0) continue;
			if (kind === 'stored' && item.rowsAfter === null) continue;
			if (kind === 'replaced' && (item.monthReplacedAfter === null || item.monthTargetRows === null)) continue;
			const geom = itemRectX(view.days.length, dayIndex, item.indexInDay, item.runsInDay, LEFT, plotWidth);
			list.push({ item, dayIndex, x: geom.x, w: geom.w });
		}
		return list;
	});

	const monthResets = $derived(
		kind !== 'replaced'
			? []
			: view.days
				.map((day, index) => ({ day, index, x: LEFT + index * slotWidth }))
				.filter(({ day, index }) => index > 0 && day.endsWith('-01'))
	);

	const runGroupBrackets = $derived.by(() => {
		if (kind !== 'yield' || view.effectiveGrain !== 'run') return [];
		const out: { day: string; x1: number; x2: number }[] = [];
		view.days.forEach((day, index) => {
			const runs = view.byDay.get(day) ?? [];
			if (runs.length > 1) {
				const geom = itemRectX(view.days.length, index, 0, runs.length, LEFT, plotWidth);
				out.push({ day, x1: geom.groupX, x2: geom.groupX + geom.groupW });
			}
		});
		return out;
	});

	function yieldSegments(item: CorpusPlotItem) {
		if (item.parts === null) return [];
		const segments: { key: string; y: number; h: number; joinY: number | null; fill: string }[] = [];
		let cumulative = 0;
		for (const series of CORPUS_YIELD_SERIES) {
			const val = item.parts[series.key];
			if (val <= 0) continue;
			const sharePct = (val / item.parts.obs) * 100;
			const yLow = yOf(cumulative);
			cumulative += sharePct;
			const yHigh = yOf(Math.min(100, cumulative));
			const segH = yLow - yHigh;
			if (segH < 1) continue;
			segments.push({
				key: series.key,
				y: yHigh,
				h: segH,
				joinY: segments.length > 0 ? yLow : null,
				fill: `var(${series.token})`
			});
		}
		return segments;
	}

	function resolvePointer(event: PointerEvent | MouseEvent): CorpusSelection | null {
		if (svgNode === null || view.days.length === 0) return null;
		const rect = svgNode.getBoundingClientRect();
		if (rect.width <= 0) return null;
		const x = ((event.clientX - rect.left) / rect.width) * svgWidth;
		if (x < LEFT || x > right) return null;
		const dayIndex = Math.min(view.days.length - 1, Math.max(0, Math.floor((x - LEFT) / slotWidth)));
		const day = view.days[dayIndex]!;
		const dayItems = positionedItems.filter((entry) => entry.item.day === day);
		if (dayItems.length === 0) {
			const fallback = view.items.findLast((entry) => entry.day === day) ?? null;
			return { day, item: fallback };
		}
		let best = dayItems[0]!;
		let bestDist = Infinity;
		for (const entry of dayItems) {
			const dist = Math.abs(x - (entry.x + entry.w / 2));
			if (dist < bestDist) { bestDist = dist; best = entry; }
		}
		return { day, item: best.item };
	}

	function publishHover(next: CorpusSelection | null, event?: PointerEvent) {
		if (svgNode === null) return;
		const reading = next === null
			? null
			: readoutView(corpusHoverFacts(kind, next.day, next.item, view.unavailable.has(next.day), formatInt, formatPct));
		const detail: ChartHover = reading === null || event === undefined
			? { source: svgNode, reading: null }
			: { source: svgNode, reading, name: chartName, x: event.clientX, y: event.clientY, footnote: false };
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
	aria-label={ariaLabel}
	aria-keyshortcuts="ArrowLeft ArrowRight Home End Enter Escape"
	data-chart-type="dateSeries"
	data-chart-name={chartName}
	data-chart-hover={chartName}
	data-readout-records
	onpointermove={handleMove}
	onpointerleave={handleLeave}
	onclick={handleClick}
	onkeydown={handleKeyDown}
>
	<defs>
		{#each positionedItems as entry, index (entry.item.key)}
			{#if kind === 'stored' && entry.item.rowsAfter !== null}
				{@const topY = yOf(entry.item.rowsAfter)}
				{@const h = Math.max(1.5, BOTTOM - topY)}
				{@const r = roundBarTopRadius(entry.w, h)}
				{#if r > 0}
					<clipPath id="{uid}-clip-{index}">
						<rect x={entry.x} y={topY} width={entry.w} height={h + r} rx={r} ry={r} />
					</clipPath>
				{/if}
			{:else if kind === 'replaced' && entry.item.monthReplacedAfter !== null && entry.item.monthReplacedAfter > 0}
				{@const topY = yOf(entry.item.monthReplacedAfter)}
				{@const h = Math.max(2, BOTTOM - topY)}
				{@const r = roundBarTopRadius(entry.w, h)}
				{#if r > 0}
					<clipPath id="{uid}-clip-{index}">
						<rect x={entry.x} y={topY} width={entry.w} height={h + r} rx={r} ry={r} />
					</clipPath>
				{/if}
			{:else if kind === 'yield' && entry.item.parts !== null}
				{@const r = roundBarTopRadius(entry.w, plotHeight)}
				{#if r > 0}
					<clipPath id="{uid}-clip-{index}">
						<rect x={entry.x} y={TOP} width={entry.w} height={plotHeight + r} rx={r} ry={r} />
					</clipPath>
				{/if}
			{/if}
		{/each}
	</defs>

	{#if kind === 'stored'}
		<rect x={LEFT} y={yOf(storageCap)} width={plotWidth} height={BOTTOM - yOf(storageCap)} class="reservoir" />
	{/if}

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

	{#each monthResets as reset (reset.day)}
		<line x1={reset.x} y1={TOP} x2={reset.x} y2={BOTTOM} class="reset-line" />
		<text x={reset.x + 4} y={TOP + 10} text-anchor="start" class="ceiling-text">{dayMonth(reset.day)} reset</text>
	{/each}

	{#each yAxisTicks as val, idx (idx)}
		{@const y = yOf(val)}
		{@const isCeiling = (kind === 'stored' && val === storageCap) || (kind === 'replaced' && val === replacementTarget)}
		<line x1={LEFT} y1={y} x2={right} y2={y} class={val === 0 ? 'axis-line' : isCeiling ? 'ceiling-line' : 'grid-line'} />
		<text x={LEFT - 6} y={y} text-anchor="end" dominant-baseline="central" class="axis-text">{tickLabel(val)}</text>
	{/each}

	{#if kind === 'stored'}
		<text x={right - 2} y={yOf(storageCap) - 6} text-anchor="end" class="ceiling-text">{formatInt(storageCap)} capacity</text>
	{:else if kind === 'replaced'}
		<text x={right - 2} y={yOf(replacementTarget) - 6} text-anchor="end" class="ceiling-text">{formatInt(replacementTarget)} monthly goal</text>
	{/if}

	<line x1={LEFT} y1={TOP} x2={LEFT} y2={BOTTOM} class="axis-line" />

	{#each runGroupBrackets as bracket (bracket.day)}
		<line x1={bracket.x1} y1={BOTTOM + 3} x2={bracket.x2} y2={BOTTOM + 3} stroke="var(--color-rule-strong)" stroke-width="1.5" />
	{/each}

	{#each positionedItems as entry, index (entry.item.key)}
		{@const item = entry.item}
		{@const isSel = selection?.item?.key === item.key}

		{#if kind === 'stored' && item.rowsAfter !== null}
			{@const totalY = yOf(item.rowsAfter)}
			{@const totalH = Math.max(1.5, BOTTOM - totalY)}
			{@const r = roundBarTopRadius(entry.w, totalH)}
			{@const admitted = Math.max(0, item.newRows ?? 0)}
			{@const heldBefore = Math.max(0, item.rowsAfter - admitted)}
			{@const heldY = yOf(heldBefore)}
			{@const admittedH = heldY - totalY}
			<g clip-path={r > 0 ? `url(#${uid}-clip-${index})` : undefined} data-corpus-stored-bar={item.key}>
				{#if admitted > 0 && admittedH >= 1}
					{#if heldBefore > 0}
						<rect x={entry.x} y={heldY} width={entry.w} height={BOTTOM - heldY} fill="var(--chart-measure)" />
					{/if}
					<rect x={entry.x} y={totalY} width={entry.w} height={admittedH} fill="var(--chart-published)" />
					{#if heldBefore > 0 && BOTTOM - heldY >= 2}
						<line x1={entry.x} y1={heldY} x2={entry.x + entry.w} y2={heldY} stroke="var(--color-surface-raised)" stroke-width="1" />
					{/if}
				{:else}
					<rect x={entry.x} y={totalY} width={entry.w} height={totalH} fill="var(--chart-measure)" />
				{/if}
			</g>
			{#if isSel}
				<path d={roundBarTopPath(entry.x - 0.75, totalY - 0.75, entry.w + 1.5, totalH + 1.5, r > 0 ? r + 0.5 : 0)} class="selected-outline" />
			{/if}
			{#if item.key === lastStoredKey && (item.rowsAfter / storageCap) * 100 < 35}
				{@const tx = Math.min(right - 36, Math.max(LEFT + 36, entry.x + entry.w / 2))}
				<text x={tx} y={Math.max(TOP + 12, totalY - 6)} text-anchor="middle" class="callout-text">
					{formatInt(item.rowsAfter)} ({formatPct((item.rowsAfter / storageCap) * 100)}%)
				</text>
			{/if}
		{:else if kind === 'replaced' && item.monthReplacedAfter !== null && item.monthTargetRows !== null}
			{@const cum = item.monthReplacedAfter}
			{#if cum === 0}
				<rect x={entry.x} y={BOTTOM - 2.5} width={entry.w} height="2.5" fill="var(--chart-thermal-ice)" data-corpus-replaced-zero={item.key} />
				{#if isSel}
					<rect x={entry.x - 1} y={BOTTOM - 4} width={entry.w + 2} height="5" class="selected-outline" />
				{/if}
			{:else}
				{@const topY = yOf(cum)}
				{@const barH = Math.max(2, BOTTOM - topY)}
				{@const r = roundBarTopRadius(entry.w, barH)}
				{@const evicted = Math.max(0, item.monthEvictedRows ?? 0)}
				{@const share = Math.min(1, Math.max(0, cum / Math.max(1, item.monthTargetRows)))}
				{@const fullCol = thermalPaint(share)}
				{@const mutedCol = `color-mix(in srgb, ${fullCol} 55%, var(--color-surface-raised))`}
				{@const prior = Math.max(0, cum - evicted)}
				{@const priorY = yOf(prior)}
				{@const stepH = priorY - topY}
				<g clip-path={r > 0 ? `url(#${uid}-clip-${index})` : undefined} data-corpus-replaced-bar={item.key}>
					{#if evicted > 0 && stepH >= 1}
						{#if prior > 0}
							<rect x={entry.x} y={priorY} width={entry.w} height={BOTTOM - priorY} fill={mutedCol} />
						{/if}
						<rect x={entry.x} y={topY} width={entry.w} height={stepH} fill={fullCol} />
						{#if prior > 0 && BOTTOM - priorY >= 2}
							<line x1={entry.x} y1={priorY} x2={entry.x + entry.w} y2={priorY} stroke="var(--color-surface-raised)" stroke-width="1" />
						{/if}
					{:else}
						<rect x={entry.x} y={topY} width={entry.w} height={barH} fill={mutedCol} />
					{/if}
				</g>
				{#if isSel}
					<path d={roundBarTopPath(entry.x - 0.75, topY - 0.75, entry.w + 1.5, barH + 1.5, r > 0 ? r + 0.5 : 0)} class="selected-outline" />
				{/if}
			{/if}
		{:else if kind === 'removed' && item.evictedRows !== null}
			{#if item.evictedRows === 0}
				<line x1={entry.x} x2={entry.x + entry.w} y1={BOTTOM} y2={BOTTOM} stroke="var(--chart-measure)"
					data-corpus-removed-zero={item.key} />
			{:else}
				{@const height = Math.max(2, BOTTOM - yOf(item.evictedRows))}
				{@const top = BOTTOM - height}
				<path d={roundBarTopPath(entry.x, top, entry.w, height, roundBarTopRadius(entry.w, height))}
					fill="var(--chart-measure)" data-corpus-removed-bar={item.key} />
				{#if isSel}
					<path d={roundBarTopPath(entry.x - 0.75, top - 0.75, entry.w + 1.5, height + 1.5, roundBarTopRadius(entry.w, height))}
						class="selected-outline" />
				{/if}
			{/if}
		{:else if kind === 'yield'}
			{#if item.parts === null}
				<line x1={entry.x} y1={BOTTOM - 2} x2={entry.x + entry.w} y2={BOTTOM - 2} class="unread-mark" data-corpus-yield-unread={item.key} />
				{#if isSel}
					<rect x={entry.x - 1} y={BOTTOM - 6} width={entry.w + 2} height="6" class="selected-outline" />
				{/if}
			{:else}
				{@const r = roundBarTopRadius(entry.w, plotHeight)}
				{@const segs = yieldSegments(item)}
				<g clip-path={r > 0 ? `url(#${uid}-clip-${index})` : undefined} data-corpus-yield-bar={item.key}>
					{#each segs as seg (seg.key)}
						<rect x={entry.x} y={seg.y} width={entry.w} height={seg.h} fill={seg.fill} />
						{#if seg.joinY !== null}
							<line x1={entry.x} y1={seg.joinY} x2={entry.x + entry.w} y2={seg.joinY} stroke="var(--color-surface)" stroke-width="1" />
						{/if}
					{/each}
				</g>
				{#if isSel}
					<path d={roundBarTopPath(entry.x - 0.75, TOP - 0.75, entry.w + 1.5, plotHeight + 1.5, r > 0 ? r + 0.5 : 0)} class="selected-outline" />
				{/if}
			{/if}
		{/if}
	{/each}

	{#if kind === 'replaced' && allZeroReplaced && storedSummary !== null && storedSummary.rowsAfter < storedSummary.capacityRows}
		<text x={LEFT + plotWidth / 2} y={TOP + plotHeight * 0.48} text-anchor="middle" class="note-in-plot">
			No evictions while filling vacancies ({formatInt(storedSummary.rowsAfter)} / {formatInt(storedSummary.capacityRows)})
		</text>
	{/if}

	<g class="axis" aria-hidden="true">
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
	.reservoir { fill: color-mix(in srgb, var(--color-surface-sunken) 48%, transparent); }
	.grid-line { stroke: var(--chart-grid); stroke-width: 1; shape-rendering: crispEdges; }
	.axis-line { stroke: var(--chart-axis); stroke-width: 1; shape-rendering: crispEdges; }
	.ceiling-line { stroke: var(--color-rule-strong); stroke-width: 1; stroke-dasharray: 5 4; shape-rendering: crispEdges; }
	.reset-line { stroke: var(--color-rule-strong); stroke-width: 1; stroke-dasharray: 3 3; shape-rendering: crispEdges; }
	.unread-mark { stroke: var(--color-text-tertiary); stroke-width: 2; stroke-dasharray: 3 2; }
	.selected-outline { fill: none; stroke: var(--color-text); stroke-width: 1.5; pointer-events: none; }
	.axis-text, .ceiling-text, .axis text {
		fill: var(--color-text-secondary);
		font-size: var(--console-small-size);
		font-variant-numeric: tabular-nums;
	}
	.axis text.selected { fill: var(--color-text); font-weight: var(--console-panel-title-weight); }
	.callout-text {
		fill: var(--color-text);
		font-size: var(--console-small-size);
		font-weight: var(--console-panel-title-weight);
		font-variant-numeric: tabular-nums;
	}
	.note-in-plot { fill: var(--color-text-secondary); font-size: var(--console-small-size); }
</style>
