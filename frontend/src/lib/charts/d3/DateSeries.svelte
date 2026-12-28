<script lang="ts">
	/** Draws a `dateSeries` geometry: lines, or one stacked bar a day, over the days of a window.
	 *
	 * Hand-written SVG from the geometry and nothing else, so the chart is
	 * whole before any script runs and every number on it came out of the one
	 * call that decided it. A dot identifies an inspected or unconnected reading.
	 * A missing day breaks the line; it and reference rules supply no dot.
	 *
	 * Pointer hover and the standing strip share every series of the selected
	 * day. The plot is one tab stop; keys and taps keep the exact strip usable
	 * without hover. Marks need no native `<title>`.
	 * Where the chart opens something on a day - a list of what the day holds -
	 * a click or Enter picks the day, and the day held open is highlighted.
	 *
	 * Two stacked segments of one day are parted by a line of the ground drawn
	 * over where they meet, so two segments of one colour still read as two and
	 * neither loses height to the line.
	 */
	import { columnPick, pointerReadout, readoutMarks, type Readout } from '$lib/charts/readout';
	import type { HoverReadout } from '$lib/charts/readout-hover';
	import { roundBarTopPath, roundBarTopRadius } from '$lib/charts/round-bar-top';
	import ChartReadout from '$lib/components/ChartReadout.svelte';
	import ChartCrosshair from '$lib/charts/ChartCrosshair.svelte';
	import TrendDots from '$lib/charts/TrendDots.svelte';
	import EmptyState from './EmptyState.svelte';
	import type { SeriesBar, SeriesGeometry } from './dateSeries';
	import type { EmptyDrawing } from './empty';
	import type { AbsentHatch } from './ordered-colour';
	import { spreadPaint } from '$lib/charts/d3/spread-paint';
	import { ruleDeclaration } from '$lib/charts/d3/model-rule';
	import type { Snippet } from 'svelte';

	let {
		geometry,
		empty,
		name,
		label,
		width,
		height,
		readout = null,
		readoutMaxShare = 1,
		restingNote = ', the newest day',
		hint = 'Point at a day to read it. Left and Right step through them, Escape returns to the newest.',
		hintOne = '',
		lede = false,
		hatch = null,
		hover = undefined,
		inspected = null,
		picked = null,
		held = null,
		tintPicked = false,
		plotBackground,
		plotMarks,
		plotOverlay,
		plotTop,
		roundStackTops = true,
		markInspectedPoints = false,
		markPickedPoints = false,
		sharedReadout = false,
		showDateAxis = true,
		footnote = true,
		onInspect,
		onPick,
		onClear
	}: {
		geometry: SeriesGeometry | null;
		/** What to draw where there is no geometry. */
		empty: EmptyDrawing;
		name: string;
		label: string;
		width: number;
		height: number;
		/** The strip under the plot, one column a day in the geometry's order. */
		readout?: Readout | null;
		/** `chart.readout_max_share`. */
		readoutMaxShare?: number;
		restingNote?: string;
		hint?: string;
		/** What the strip's hint line says at one column; see `ChartReadout`. */
		hintOne?: string;
		/** True where the marks are the one thing in the panel meant to land first. */
		lede?: boolean;
		/** The stripes a hatched series is drawn in. */
		hatch?: AbsentHatch | null;
		/** A smaller projection for pointer hover; the full non-hover reading stays available. */
		hover?: HoverReadout;
		/** An externally hovered day column shared across sibling plots in a group. */
		inspected?: number | null;
		/** A caller-provided resting column; not proof of a pin. */
		picked?: number | null;
		/** The column the operator has explicitly held open. */
		held?: number | null;
		tintPicked?: boolean;
		/** Non-interactive context painted behind both the grid and the readings. */
		plotBackground?: Snippet<[SeriesGeometry]>;
		/** Extra marks belonging to the same day columns and value axis. */
		plotMarks?: Snippet<[SeriesGeometry]>;
		/** Marks drawn over the bars, under the settings boundaries and the tracker. */
		plotOverlay?: Snippet<[SeriesGeometry]>;
		/** Marks that must not be hidden by a line or a dot. */
		plotTop?: Snippet<[SeriesGeometry]>;
		roundStackTops?: boolean;
		/** Mark the inspected column on lines that otherwise have no dots. */
		markInspectedPoints?: boolean;
		/** Also mark the day supplied by the caller, as in synchronized plots. */
		markPickedPoints?: boolean;
		sharedReadout?: boolean;
		/** Omit the labels when another aligned plot renders the shared dates. */
		showDateAxis?: boolean;
		/** False drops the tooltip's "Also shown on the page" line. */
		footnote?: boolean;
		onInspect?: (column: number | null) => void;
		/** Told of a day a click or Enter picked. */
		onPick?: (column: number) => void;
		onClear?: () => void;
	} = $props();

	function outlinePath(bar: SeriesBar): string {
		const s = bar.strokeWidth ?? 1.5;
		const half = s / 2;
		const left = bar.x + half;
		const right = bar.x + bar.width - half;
		const top = bar.y + half;
		const bottom = bar.y + bar.height;
		if (right <= left) return `M${bar.x + bar.width / 2},${bottom}V${bar.y}`;
		return `M${left},${bottom}V${top}H${right}V${bottom}`;
	}

	/** A tick mark's length, the same as the reserved frame draws. */
	const TICK = 4;
	/** A line is two pixels so it reads over the grid it crosses. */
	const LINE = 2;
	/** The line of ground drawn where two stacked segments meet. */
	const JOIN = 1;

	/** The day a pointer or a key has picked, or null for the resting one. */
	let selected = $state<number | null>(null);
	const supplied = $derived.by(() => {
		if (readout === null) {
			return geometry?.readout ?? null;
		}
		if (geometry?.reconciliation === undefined) return readout;
		if (readout.columns.length !== geometry.dates.length) {
			throw new Error('A work reconciliation readout must contain every drawn day.');
		}
		const { work, overlap } = geometry.reconciliation;
		const labels = [work.label, overlap.label, ...geometry.lines.map((series) => series.label)];
		return {
			...readout,
			series: [...readout.series, ...geometry.readout.series.filter((series) =>
				labels.includes(series.label) && !readout.series.some((supplied) => supplied.label === series.label))]
		};
	});
	/** A day held open is the strip's resting day until it is closed, so a tap
	 * that opened a list leaves that day's numbers under the plot. */
	const activeHover = $derived(selected ?? inspected);
	const resting = $derived(held ?? picked);
	const shown = $derived(activeHover ?? resting);
	const pointColumn = $derived(markPickedPoints ? shown : markInspectedPoints ? activeHover : null);
	const tracker = $derived(activeHover ?? (tintPicked || held !== null ? null : picked));
	const tinted = $derived(activeHover ?? (held === null ? picked : null));
	const marks = $derived(supplied === null ? [] : readoutMarks(geometry?.columns ?? []));
	const showing = $derived(shown ?? supplied?.resting ?? null);
	const pattern = $derived(`${name}-hatch`);
	const stackClip = $derived(`${name}-stack-tops`);
	const selectionBandWidth = $derived(
		geometry === null ? 0
			: geometry.stacked || geometry.overlaid ? geometry.step
			: Math.min(28, Math.max(10, geometry.step * 0.5))
	);
	const stackOutlines = $derived.by(() => {
		if (!roundStackTops || !geometry?.stacked) return [];
		const bounds = new Map<string, { top: SeriesBar; bottom: number }>();
		for (const bar of geometry.bars) {
			if (bar.outline || bar.height <= 0) continue;
			const key = bar.slotKey ?? bar.date;
			const prior = bounds.get(key);
			bounds.set(key, {
				top: prior === undefined || bar.y < prior.top.y ? bar : prior.top,
				bottom: Math.max(bar.y + bar.height, prior?.bottom ?? -Infinity)
			});
		}
		// The total stack, not its last segment, determines whether a corner fits.
		return [...bounds].map(([key, { top, bottom }]) => {
			const height = bottom - top.y;
			return { key, date: top.date, rounded: roundBarTopRadius(top.width, height) > 0,
				path: roundBarTopPath(top.x, top.y, top.width, height) };
		});
	});
	const roundedStackClip = $derived(stackOutlines.some(({ rounded }) => rounded) ? `url(#${stackClip})` : undefined);
	const declaration = $derived(geometry === null ? null : ruleDeclaration(geometry.rule));
	const guides = $derived.by(() => {
		if (geometry === null) return [];
		const { rules, frame: box, lines, bars } = geometry;
		if (rules.length === 0) return [];
		const padX = 6;
		const estimateWidth = (text: string) =>
			(box.labels.measure
				? box.labels.measure(text)
				: text.length * box.labels.fontSize * 0.6) + 8;

		const pointObs: { x: number; y: number; r: number }[] = [];
		const segObs: { x1: number; y1: number; x2: number; y2: number }[] = [];
		for (const series of lines) {
			const pts = series.points;
			for (let i = 0; i < pts.length; i += 1) {
				const p = pts[i]!;
				pointObs.push({ x: p.x, y: p.y, r: series.marker === 'none' && !p.alone ? 3 : 5.5 });
				if (i > 0 && !p.alone) {
					const prev = pts[i - 1]!;
					segObs.push({ x1: prev.x, y1: prev.y, x2: p.x, y2: p.y });
				}
			}
		}
		const rectObs: { x0: number; x1: number; y0: number; y1: number }[] = bars
			.filter((b) => b.height > 0)
			.map((b) => ({ x0: b.x, x1: b.x + b.width, y0: b.y, y1: b.y + b.height }));

		const clearanceFor = (x0: number, x1: number, y0: number, y1: number): number => {
			if (y0 < box.top - 2 || y1 > box.bottom + 1) return -1e6;
			let minClear = Infinity;
			for (const pt of pointObs) {
				const dx = pt.x < x0 ? x0 - pt.x : pt.x > x1 ? pt.x - x1 : 0;
				const dy = pt.y < y0 ? y0 - pt.y : pt.y > y1 ? pt.y - y1 : 0;
				const dist = Math.hypot(dx, dy) - pt.r;
				if (dist < minClear) minClear = dist;
			}
			for (const seg of segObs) {
				const minSegX = Math.min(seg.x1, seg.x2);
				const maxSegX = Math.max(seg.x1, seg.x2);
				if (maxSegX < x0 - 2 || minSegX > x1 + 2) continue;
				const spanX = seg.x2 - seg.x1;
				const sampleXs = [
					Math.max(x0, minSegX),
					(Math.max(x0, minSegX) + Math.min(x1, maxSegX)) / 2,
					Math.min(x1, maxSegX)
				];
				for (const sx of sampleXs) {
					const t = Math.abs(spanX) < 1e-6 ? 0.5 : Math.min(1, Math.max(0, (sx - seg.x1) / spanX));
					const sy = seg.y1 + t * (seg.y2 - seg.y1);
					const dy = sy < y0 ? y0 - sy : sy > y1 ? sy - y1 : -Math.min(sy - y0, y1 - sy);
					if (dy - 2 < minClear) minClear = dy - 2;
				}
			}
			for (const r of rectObs) {
				if (r.x1 < x0 || r.x0 > x1) continue;
				const dy = r.y1 < y0 ? y0 - r.y1 : r.y0 > y1 ? r.y0 - y1 : -Math.min(r.y1 - y0, y1 - r.y0);
				if (dy < minClear) minClear = dy;
			}
			return minClear;
		};

		const ordered = [...rules].sort((a, b) => a.y - b.y);
		return ordered.map((rule) => {
			const w = Math.min(box.innerWidth - 8, estimateWidth(rule.label));
			const h = box.labels.fontSize + 2;
			const candidates: {
				x: number;
				anchor: 'start' | 'end';
				labelAt: number;
				dy: string;
				box: { x0: number; x1: number; y0: number; y1: number };
				bias: number;
			}[] = [
				{
					x: box.right - 2,
					anchor: 'end',
					labelAt: Math.max(box.top + h, rule.y),
					dy: '-0.32em',
					box: { x0: box.right - 2 - w, x1: box.right - 2, y0: Math.max(box.top, rule.y - h - 3), y1: Math.max(box.top + h, rule.y) - 2 },
					bias: 0.5
				},
				{
					x: box.left + padX,
					anchor: 'start',
					labelAt: Math.max(box.top + h, rule.y),
					dy: '-0.32em',
					box: { x0: box.left + padX, x1: box.left + padX + w, y0: Math.max(box.top, rule.y - h - 3), y1: Math.max(box.top + h, rule.y) - 2 },
					bias: 0.25
				},
				{
					x: box.right - 2,
					anchor: 'end',
					labelAt: Math.min(box.bottom - 3, rule.y + h + 2),
					dy: '0em',
					box: { x0: box.right - 2 - w, x1: box.right - 2, y0: rule.y + 2, y1: Math.min(box.bottom - 1, rule.y + h + 3) },
					bias: 0.1
				},
				{
					x: box.left + padX,
					anchor: 'start',
					labelAt: Math.min(box.bottom - 3, rule.y + h + 2),
					dy: '0em',
					box: { x0: box.left + padX, x1: box.left + padX + w, y0: rule.y + 2, y1: Math.min(box.bottom - 1, rule.y + h + 3) },
					bias: 0
				}
			];

			let best = candidates[0]!;
			let bestScore = -Infinity;
			for (const cand of candidates) {
				const clear = clearanceFor(cand.box.x0, cand.box.x1, cand.box.y0, cand.box.y1);
				const capped = Math.min(clear, 8) + cand.bias;
				if (capped > bestScore) {
					bestScore = capped;
					best = cand;
				}
			}
			rectObs.push(best.box);
			return { ...rule, x: best.x, anchor: best.anchor, labelAt: best.labelAt, dy: best.dy };
		});
	});
	const withEvents = $derived(supplied === null || geometry === null ? supplied : {
		...supplied,
		events: supplied.events.map((lines, index) => [
			...lines,
			...(geometry.events.lines[index] ?? []).filter((event) =>
				!lines.some((line) => line.label === event.label && line.value === event.value && line.swatch === event.swatch))
		])
	});
</script>

{#if geometry === null}
	<EmptyState drawing={empty} {height} {width} {name} {label} />
{:else}
	{@const box = geometry.frame}
	{@const columns = geometry.columns}
	<div class="date-series-plot" data-readout-columns={supplied?.columns.length}
		data-readout-none={supplied === null ? 'This kept caller provides no separate strip; agreed with Susan' : undefined}
		data-model-rule={declaration?.value} data-model-rule-name={name} data-model-rule-none={declaration?.none}
		data-model-rule-from={geometry.dates[0]} data-model-rule-to={geometry.dates.at(-1)}>
		<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
		<svg
			class="date-series"
			viewBox="0 0 {box.width} {box.height}"
			width={box.width}
			height={box.height}
			role="img"
			aria-label={label}
			tabindex={supplied === null ? undefined : 0}
			data-chart-type="dateSeries"
			data-chart-name={name}
			onkeydowncapture={(event) => { if (event.key === 'Escape') onClear?.(); }}
			use:pointerReadout={{ marks, width: box.width, selected, resting: resting === null ? undefined : showing,
				hover: hover ?? { name, readout: withEvents, footnote }, onSelect: (index) => { selected = index; onInspect?.(index); } }}
			use:columnPick={{ marks, width: box.width, showing, onPick: (index) => onPick?.(index) }}
		>
			{#if hatch !== null && geometry.bars.some((bar) => bar.hatched)}
				<defs>
					<pattern
						id={pattern}
						width={hatch.tile.size}
						height={hatch.tile.size}
						patternUnits="userSpaceOnUse"
						patternTransform={hatch.tile.transform}
					>
						<rect x="0" y="0" width={hatch.linePx} height={hatch.tile.size} fill={hatch.ink} />
					</pattern>
				</defs>
			{/if}
			{#if roundedStackClip}
				<defs>
					<clipPath id={stackClip}>
						{#each stackOutlines as stack (stack.key)}
							<path d={stack.path} class:round-stack-top={stack.rounded} data-series-stack-outline={stack.date}
								data-series-stack-slot={stack.key} />
						{/each}
					</clipPath>
				</defs>
			{/if}
			{@render plotBackground?.(geometry)}
			{#snippet heldColumn(layer: 'band' | 'pin')}
				{#if held !== null}
					<ChartCrosshair
						x={columns[held]}
						top={box.top}
						bottom={box.bottom}
						bandWidth={selectionBandWidth}
						bandLeft={box.left}
						bandRight={box.right}
						pinned
						{layer}
						bandAttributes={{ 'data-date-series-held': String(held) }}
					/>
				{/if}
			{/snippet}
			{@render heldColumn('band')}
			{#if tinted !== null && tinted !== held}
				<ChartCrosshair
					x={geometry.columns[tinted]}
					top={box.top}
					bottom={box.bottom}
					bandWidth={selectionBandWidth}
					bandLeft={box.left}
					bandRight={box.right}
					layer="band"
					bandAttributes={activeHover !== null && geometry.overlaid ? { 'data-date-series-column-highlight': '' } : undefined}
				/>
			{/if}
			{#each geometry.axis.ticks as tick (tick.value)}
				<line x1={box.left} x2={box.right} y1={tick.at} y2={tick.at} stroke="var(--chart-grid)"
					stroke-dasharray={geometry.logarithmic && tick.value === 0 ? '2 3' : undefined} />
				{#if tick.text}
					<text
						x={box.left - TICK}
						y={tick.at}
						dy="0.32em"
						text-anchor="end"
						fill="var(--color-text-tertiary)"
						font-size={box.labels.fontSize}>{tick.text}</text
					>
				{/if}
			{/each}
			<line x1={box.left} x2={box.right} y1={box.bottom} y2={box.bottom} stroke="var(--chart-axis)"
				stroke-dasharray={geometry.logarithmic && geometry.axis.ticks.some((tick) => tick.value === 0) ? '2 3' : undefined} />
			{#each showDateAxis ? geometry.ticks : [] as tick (tick.index)}
				<line
					x1={geometry.columns[tick.index]}
					x2={geometry.columns[tick.index]}
					y1={box.bottom}
					y2={box.bottom + TICK}
					stroke="var(--chart-axis)"
				/>
				{#if tick.text}
					<text
						x={geometry.columns[tick.index]}
						y={box.bottom + TICK + box.labels.fontSize}
						data-day-axis
						text-anchor={tick.anchor}
						fill={tick.index === shown ? 'var(--color-text)' : 'var(--color-text-tertiary)'}
						font-weight={tick.index === shown ? 'var(--console-control-weight)' : undefined}
						font-size={box.labels.fontSize}>{tick.text}</text
					>
				{/if}
			{/each}

			{#each geometry.lines.filter((series) => series.spread) as series (series.label)}
				<path d={series.spread} fill={spreadPaint(series.token)} data-series-spread={series.label} />
			{/each}
			{@render plotMarks?.(geometry)}
			<g data-lede={lede ? '' : undefined} data-date-series-marks={name}>
				{#if geometry.stacked || geometry.overlaid}
					{#each geometry.bars.filter((bar) => bar.outline && bar.capBreak?.mode !== 'halo') as bar (`outline:${bar.label} ${bar.slotKey ?? bar.date}`)}
						{#if bar.value === 0}
							{#if bar.zeroSegments}
								{#each bar.zeroSegments as seg, segIndex (segIndex)}
									<line x1={seg.x1} x2={seg.x2} y1={bar.y} y2={bar.y}
										stroke={bar.fill} stroke-width={LINE} stroke-linecap="butt"
										data-series-zero={bar.date} data-series-zero-role="outline" data-readout-key={bar.label} />
								{/each}
							{:else}
								<line x1={bar.x} x2={bar.x + bar.width} y1={bar.y} y2={bar.y}
									stroke={bar.fill} stroke-width={LINE} stroke-linecap="butt"
									data-series-zero={bar.date} data-series-zero-role="outline" data-readout-key={bar.label} />
							{/if}
						{:else}
							<path
								d={outlinePath(bar)}
								fill="none"
								stroke={bar.fill}
								stroke-width={bar.strokeWidth ?? 1.5}
								stroke-linecap="butt"
								stroke-linejoin="miter"
								data-series-bar={bar.label}
								data-series-bar-style="outline"
								data-series-day={bar.date}
								data-series-slot={bar.slotKey}
								data-readout-key={bar.label}
							/>
							{#if bar.capBreak?.mode === 'knockout'}
								<rect
									x={bar.capBreak.x}
									y={bar.y - 1}
									width={bar.capBreak.width}
									height={(bar.strokeWidth ?? 1.5) + 2}
									fill="var(--color-surface)"
									data-series-cap-break={bar.date}
									pointer-events="none"
								/>
							{/if}
						{/if}
					{/each}
					{#each geometry.bars.filter((bar) => !bar.outline && bar.value === 0) as bar (`zero:${bar.label} ${bar.slotKey ?? bar.date}`)}
						<line x1={bar.x} x2={bar.x + bar.width} y1={bar.y} y2={bar.y}
							stroke={bar.fill} stroke-width={LINE} stroke-linecap="butt"
							data-series-zero={bar.date} data-readout-key={bar.label} />
					{/each}
					<g clip-path={roundedStackClip}>
						{#each geometry.bars.filter((bar) => !bar.outline && bar.value !== 0) as bar (`solid:${bar.label} ${bar.slotKey ?? bar.date}`)}
							<rect
								x={bar.x}
								y={bar.y}
								width={bar.width}
								height={bar.height}
								style:fill={bar.hatched && hatch !== null ? `url(#${pattern})` : bar.fill}
								data-series-bar={bar.label}
								data-series-day={bar.date}
								data-series-slot={bar.slotKey}
								data-readout-key={bar.label}
							/>
						{/each}
					</g>
					{#each geometry.bars.filter((bar) => bar.outline && bar.capBreak?.mode === 'halo') as bar (`halo:${bar.label} ${bar.slotKey ?? bar.date}`)}
						{@const s = bar.strokeWidth ?? 1}
						<line
							x1={bar.x}
							x2={bar.x + bar.width}
							y1={bar.y + s / 2}
							y2={bar.y + s / 2}
							stroke="var(--color-surface)"
							stroke-width={s + 2}
							stroke-linecap="butt"
							data-series-cap-halo={bar.date}
							pointer-events="none"
						/>
						<path
							d={outlinePath(bar)}
							fill="none"
							stroke={bar.fill}
							stroke-width={s}
							stroke-linecap="butt"
							stroke-linejoin="miter"
							data-series-bar={bar.label}
							data-series-bar-style="outline"
							data-series-day={bar.date}
							data-readout-key={bar.label}
						/>
					{/each}
					{#if geometry.joins.length}
						<g clip-path={roundedStackClip}>
							{#each geometry.joins as join, at (at)}
								<line
									x1={join.x}
									x2={join.x + join.width}
									y1={join.y}
									y2={join.y}
									stroke="var(--color-surface)"
									stroke-width={JOIN}
									pointer-events="none"
								/>
							{/each}
						</g>
					{/if}
				{/if}
			</g>
			{#if geometry.reconciliation !== undefined}
				{#each geometry.reconciliation.marks as mark (mark.date)}
					{#if mark.overlap > 0}
						<g stroke={`var(${geometry.reconciliation.overlap.token})`} fill="none"
							data-stack-overlap={mark.date} data-overlap-value={mark.overlap}>
							<line x1={mark.bracket} x2={mark.bracket} y1={mark.top} y2={mark.y} />
							<line x1={mark.end} x2={mark.bracket} y1={mark.top} y2={mark.top} />
							<line x1={mark.end} x2={mark.bracket} y1={mark.y} y2={mark.y} />
						</g>
					{/if}
					<line x1={mark.x} x2={mark.end} y1={mark.y} y2={mark.y}
						stroke="var(--color-surface)" stroke-width={LINE + JOIN} />
					<line x1={mark.x} x2={mark.end} y1={mark.y} y2={mark.y}
						stroke={`var(${geometry.reconciliation.work.token})`} stroke-width={LINE}
						data-stack-work={mark.date} data-work-value={mark.work} />
				{/each}
			{/if}
			{@render plotOverlay?.(geometry)}

			{#each guides as rule (rule.label)}
				<line x1={box.left} x2={box.right} y1={rule.y} y2={rule.y} stroke="var(--chart-marker)" stroke-dasharray="3 3" data-series-guide={rule.at} />
			{/each}
			{#each geometry.boundaries as boundary (boundary.date)}
				<line x1={boundary.x} x2={boundary.x} y1={box.top} y2={box.bottom}
					stroke="var(--color-text-tertiary)" stroke-width="1"
					stroke-dasharray={boundary.kind === 'settings' ? '3 3' : '1 3'}
					data-model-rule-line={boundary.date} data-model-rule-kind={boundary.kind} />
			{/each}

			<ChartCrosshair
				x={tracker === null ? null : geometry.columns[tracker]}
				top={box.top}
				bottom={box.bottom}
				layer="line"
				attributes={{ 'data-date-series-guide': '' }}
			/>
			<g class="trends" data-lede={!geometry.stacked && !geometry.overlaid && lede ? '' : undefined}>
				{#each geometry.lines as series, index (series.label)}
					{@const stops = series.strokeStops ?? []}
					{@const start = stops[0]?.x ?? 0}
					{@const end = stops.at(-1)?.x ?? 0}
					{@const gradient = end > start ? `${name}-trace-${index}` : undefined}
					{@const stroke = gradient === undefined ? `var(${series.token})` : `url(#${gradient})`}
					{@const strokeWidth = series.guide || series.thin ? 'var(--console-chart-axis-width)' : LINE}
					{#if gradient !== undefined}
						<defs>
							<linearGradient id={gradient} gradientUnits="userSpaceOnUse" x1={start} x2={end} y1="0" y2="0">
								{#each stops as stop}
									<stop offset={(stop.x - start) / (end - start)} stop-color={stop.paint} />
								{/each}
							</linearGradient>
						</defs>
					{/if}
					{#if series.path}
						{#if geometry.reconciliation}
							<path class="trace-keyline" d={series.path} fill="none" stroke="var(--color-surface)" />
						{/if}
						<!-- A round cap lengthens each dash by the line width, so a dashed line would draw solid. -->
						<path d={series.path} fill="none" {stroke} stroke-width={strokeWidth}
							stroke-dasharray={series.guide ? '3 3' : series.dash ?? (series.dotted ? '1 3' : undefined)}
							style:stroke-linecap={series.dash ? 'butt' : undefined}
							data-series-guide={series.guide ? '' : undefined} data-series-thin={series.thin ? '' : undefined}
							data-series-line={series.label} />
					{/if}
					{#if series.marker === 'none'}
						{#each series.points.filter((point) => point.alone) as point}
							<line x1={point.x - LINE} x2={point.x + LINE} y1={point.y} y2={point.y}
								stroke={point.paint ?? stroke} stroke-width={strokeWidth} data-series-day={point.date}
								data-series-reading={series.label} />
						{/each}
					{/if}
				{/each}
				{#each geometry.lines.filter((series) => !series.guide && series.marker !== 'none') as series (series.label)}
					{@const ringed = markPickedPoints ? shown : activeHover}
					{@const activeSlot = ringed === null ? null : (geometry.keys?.[ringed] ?? geometry.dates[ringed])}
					<TrendDots points={series.points} paint={`var(${series.token})`} open={series.marker === 'open'}
						active={(point) => (point.slotKey ?? point.date) === activeSlot}
						attributes={(point) => ({ 'data-series-day': point.date, ...(point.slotKey ? { 'data-series-slot': point.slotKey } : {}), 'data-series-point': series.label,
							'data-readout-key': series.label })} />
				{/each}
				{#if pointColumn !== null}
					{@const slotKey = geometry.keys?.[pointColumn] ?? geometry.dates[pointColumn]}
					<g class="inspection-points" aria-hidden="true">
						{#each geometry.lines.filter((series) => series.marker === 'none') as series (series.label)}
							<TrendDots points={series.points.filter((point) => (point.slotKey ?? point.date) === slotKey)}
								paint={`var(${series.token})`} open={series.guide} tier={() => series.guide ? 1 : 0}
								active={() => true} showRing={() => false}
								attributes={(point) => ({
									'data-series-day': point.date, ...(point.slotKey ? { 'data-series-slot': point.slotKey } : {}), 'data-series-point': series.label,
									...(point.paint === undefined ? {} : { fill: point.paint })
								})} />
						{/each}
					</g>
				{/if}
			</g>
			{#each guides as rule (rule.label)}
				<text class="guide-label" x={rule.x} y={rule.labelAt} dy={rule.dy} text-anchor={rule.anchor} fill="var(--color-text-secondary)" font-size={box.labels.fontSize}>{rule.label}</text>
			{/each}
			{@render plotTop?.(geometry)}
			{@render heldColumn('pin')}
		</svg>
		{#if geometry.rules.length > 0}
			<p class="guide-caption">
				Dashed guides:
				{#each geometry.rules as rule, index (rule.label)}{index === 0 ? ' ' : '; '}{rule.label}{/each}.
			</p>
		{/if}
		{#if geometry.reconciliation !== undefined}
			{@const { work, overlap, marks: workMarks } = geometry.reconciliation}
			{@const companionLabels = geometry.lines.filter((series) => series.points.length > 0).map((series) => series.label)}
			<p class="model-rule-note" data-stack-reconciliation-key>
				{#if workMarks.length > 0}
					Solid crossbar: {work.label}.
					Bracket beside the stack: {overlap.label}, deducted from the full stage durations.
				{/if}
				{#if companionLabels.length > 0}Separate readings: {companionLabels.join(' and ')}.{/if}
			</p>
		{/if}
		{#if withEvents !== null && !sharedReadout}
			<!-- Below the plot, never over it, and the same strip every chart on this
			     console prints: it is the key as well, so no second key is drawn. -->
			<ChartReadout
				readout={withEvents}
				at={shown}
				{name}
				maxShare={readoutMaxShare}
				{restingNote}
				{hint}
				{hintOne}
			/>
		{/if}
		{#if 'changes' in geometry.rule && geometry.rule.note !== null}
			<p class="model-rule-note" data-model-rule-empty={geometry.rule.changes.length === 0 ? name : undefined}
				data-model-rule-unread={name}
				data-model-rule-note={geometry.rule.changes.length > 0 ? name : undefined}>{geometry.rule.note}</p>
		{/if}
	</div>
{/if}

<style>
	.inspection-points :global(circle) { pointer-events: none; }
	.date-series .trends .trace-keyline {
		stroke-width: calc(var(--console-chart-line-width) + 2 * var(--console-chart-axis-width));
		pointer-events: none;
	}

	.model-rule-note {
		margin: var(--space-2) 0 0;
		font-size: var(--text-sm);
		color: var(--color-text-tertiary);
	}

	/* Drawn at the width its caller measured; until a caller has measured one,
	   the plot shrinks to its column rather than pushing the page sideways. */
	.date-series {
		display: block;
		max-inline-size: 100%;
		block-size: auto;
		cursor: crosshair;
		overflow: visible;
	}

	.date-series:focus:not(:focus-visible) { outline: none; }
	.date-series:focus-visible {
		outline: 2px solid var(--color-focus);
		outline-offset: 2px;
	}

	.guide-label {
		paint-order: stroke;
		stroke: var(--color-surface);
		stroke-width: 3px;
		stroke-linejoin: round;
		pointer-events: none;
	}

	.guide-caption {
		display: none;
		margin: var(--space-2) 0 0;
		color: var(--color-text-secondary);
		font-size: var(--console-small-size);
		line-height: var(--console-small-leading);
	}

	@media (max-width: 1023px) {
		.guide-label { display: none; }
		.guide-caption { display: block; }
	}
</style>
