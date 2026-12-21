<script lang="ts">
	import ChartReadout from '$lib/components/ChartReadout.svelte';
	import { AXIS_LABEL_GAP_PX } from '$lib/charts/frame';
	import { markReadout, type ReadoutFacts } from '$lib/charts/readout';
	import EmptyState from './EmptyState.svelte';
	import type { EmptyDrawing } from './empty';
	import type { cutoffBubbles, CutoffBubbleInput } from './cutoffBubbles';

	let { geometry, records, empty, width, height, maxShare, minutes, words }: {
		geometry: ReturnType<typeof cutoffBubbles>;
		records: readonly ReadoutFacts[];
		empty: EmptyDrawing;
		width: number;
		height: number;
		maxShare: number;
		minutes: (value: number) => string;
		words: (value: number) => string;
	} = $props();
	const name = 'call-ending-article-detail';
	const label = 'Article end in UTC and recorded item work in minutes. Circle area shows source words.';
	const endings: readonly { status: CutoffBubbleInput['status']; label: string }[] = [
		{ status: 'cutoff', label: 'Summary cut off' },
		{ status: 'reported', label: 'Other reported summary ending' },
		{ status: 'unknown', label: 'No summary ending reported' }
	];
	const TICK = AXIS_LABEL_GAP_PX / 2;
	let picked = $state<number | null>(null);
	const showing = $derived(picked ?? geometry?.resting ?? 0);
	const hint = $derived(geometry?.marks.length === 1 ? 'Tap the bubble to inspect its record.' :
		'Tap a bubble or its label. Left and Right step through articles; Home and End jump.');
</script>

{#if geometry === null}
	<EmptyState drawing={empty} {height} {width} {name} {label} />
{:else}
	{@const { box, gap, bracket, baseline } = geometry}
	<p class="axis-title">Recorded item work (min)</p>
	<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
	<svg class="plot" viewBox="0 0 {box.width} {box.height}" width={box.width} height={box.height}
		role="img" aria-label={label} tabindex="0" data-chart-type="cutoffBubbles" data-chart-name={name}
		data-readout-records={records.length}
		use:markReadout={{ count: records.length, walk: 'row', selected: picked, hover: { name, readout: records },
			onSelect: (index) => picked = index }}>
		{#each geometry.y.ticks as tick (tick.value)}
			<line x1={box.left} x2={box.right} y1={tick.at} y2={tick.at} stroke="var(--chart-grid)" />
			{#if tick.text}
				<text x={box.left - TICK} y={tick.at} dy="0.32em" text-anchor="end" font-size={box.labels.fontSize}>{tick.text}</text>
			{/if}
		{/each}
		<line x1={box.left} x2={box.right} y1={baseline} y2={baseline} stroke="var(--chart-axis)" />
		{#each geometry.ticks as tick (tick.x)}
			<line x1={tick.x} x2={tick.x} y1={baseline} y2={baseline + TICK} stroke="var(--chart-axis)" />
		{/each}
		{#each geometry.xLabels as tick (tick.x)}
			<text x={tick.x} y={box.bottom + TICK + box.labels.fontSize} text-anchor={tick.anchor}
				font-size={box.labels.fontSize} data-cutoff-time-tick>{tick.text}</text>
		{/each}
		{#if bracket}
			<g class="bracket" aria-hidden="true" data-cutoff-work-range>
				<line x1={bracket.x} x2={bracket.x} y1={bracket.longest.y} y2={bracket.shortest.y} />
				<line x1={bracket.x - TICK} x2={bracket.x} y1={bracket.longest.y} y2={bracket.longest.y} />
				{#if bracket.shortest.y !== bracket.longest.y}
					<line x1={bracket.x - TICK} x2={bracket.x} y1={bracket.shortest.y} y2={bracket.shortest.y} />
				{/if}
			</g>
		{/if}
		{#each geometry.paintOrder as mark (mark.index)}
			{@const visibleRadius = mark.radius || gap}
			<g data-readout-at={mark.index} data-cutoff-ending={mark.status}
				data-cutoff-source-words={mark.words} class="bubble">
				<circle class="hit" cx={mark.x} cy={mark.y} r={visibleRadius + gap} />
				<circle class="core {mark.status}" cx={mark.x} cy={mark.y} r={visibleRadius}
					data-cutoff-zero-words={mark.words === 0 ? '' : undefined} />
				{#if mark.status === 'cutoff'}
					<circle class="cutoff-ring" cx={mark.x} cy={mark.y} r={visibleRadius + gap} />
				{/if}
			</g>
		{/each}
		{#each geometry.callouts as callout (callout.index)}
			<g data-readout-at={callout.index} data-cutoff-callout>
				<line class="leader" x1={callout.fromX} x2={callout.toX} y1={callout.fromY} y2={callout.toY} />
				<text class="callout" x={callout.rect.left} y={(callout.rect.top + callout.rect.bottom) / 2}
					dominant-baseline="central" font-size={box.labels.fontSize}>{callout.text}</text>
			</g>
		{/each}
		{#if picked !== null && geometry.marks[picked]}
			{@const mark = geometry.marks[picked]}
			<circle class="picked" cx={mark.x} cy={mark.y} r={(mark.radius || gap) + 2 * gap} aria-hidden="true" />
		{/if}
	</svg>
	<p class="axis-title time">Article end (UTC)</p>
	{#if bracket}
		<p class="extent">
			Observed cutoff range: {minutes(bracket.shortest.workMinutes)}{bracket.shortest.workMinutes === bracket.longest.workMinutes
				? '' : ` to ${minutes(bracket.longest.workMinutes)}`} min of recorded work for the plotted cutoffs. This is not a cutoff threshold.
		</p>
	{/if}

	<div class="keys">
		<div class="key">
			<p>Summary ending</p>
			<ul>
				{#each endings.filter(({ status }) => geometry.marks.some((mark) => mark.status === status)) as ending (ending.status)}
					<li>
						<svg viewBox="0 0 16 16" class="ending-key" aria-hidden="true">
							<circle class="core {ending.status}" cx="8" cy="8" r="3" />
							{#if ending.status === 'cutoff'}<circle class="cutoff-ring" cx="8" cy="8" r="6" />{/if}
						</svg>
						{ending.label}
					</li>
				{/each}
			</ul>
		</div>
		<div class="key">
			<p>Circle area: post-cap article words</p>
			<ul>
				{#each geometry.legend as size (size.words)}
					{@const middle = geometry.legendDiameter / 2}
					<li>
						<svg viewBox="0 0 {geometry.legendDiameter} {geometry.legendDiameter}"
							width={geometry.legendDiameter} height={geometry.legendDiameter} aria-hidden="true">
							<circle class="core reported" cx={middle} cy={middle} r={size.radius || gap} />
						</svg>
						{words(size.words)}{size.words === 0 ? ' (point only)' : ''}
					</li>
				{/each}
			</ul>
		</div>
	</div>
	<ChartReadout readout={records[showing] ?? null} {name} {maxShare} resting={picked === null} {hint} />
	{#if records.length > 1}
		<div class="touch-step">
			<button type="button" disabled={showing === 0} onclick={() => picked = showing - 1}>Previous article</button>
			<span>{words(showing + 1)} of {words(records.length)}</span>
			<button type="button" disabled={showing === records.length - 1} onclick={() => picked = showing + 1}>Next article</button>
		</div>
	{/if}
{/if}

<style>
	.plot { display: block; max-inline-size: 100%; block-size: auto; }
	.plot:focus-visible { outline: var(--console-chart-line-width) solid var(--color-focus); outline-offset: var(--space-1); }
	text { fill: var(--color-text-secondary); }
	.axis-title, .extent, .keys { color: var(--color-text-secondary); font-size: var(--console-small-size); line-height: var(--console-small-leading); }
	.axis-title { margin: 0; }
	.time { text-align: end; }
	.extent { margin: var(--space-2) 0 0; }
	.hit { fill: transparent; pointer-events: all; }
	.core { stroke-width: var(--console-chart-axis-width); }
	.core.reported { fill: var(--chart-8); fill-opacity: var(--chart-spread-mix); stroke: var(--chart-8); }
	.core.unknown { fill: none; stroke: var(--color-text-secondary); stroke-dasharray: calc(2 * var(--console-chart-axis-width)); }
	.core.cutoff { fill: color-mix(in srgb, var(--chart-measure) calc(var(--chart-spread-mix) * 100%), var(--color-surface)); stroke: var(--chart-measure); }
	.cutoff-ring, .picked { fill: none; stroke-width: var(--console-chart-line-width); pointer-events: none; }
	.cutoff-ring, .bracket, .leader { stroke: var(--chart-measure); }
	.bracket, .leader { stroke-width: var(--console-chart-axis-width); }
	.picked { stroke: var(--color-focus); }
	.callout { fill: var(--color-text); }
	.keys { display: flex; flex-wrap: wrap; gap: var(--space-2) var(--space-4); margin-block-start: var(--space-3); }
	.key { min-inline-size: 0; }
	.key p { margin: 0; font-weight: var(--console-small-weight); color: var(--color-text); }
	.key ul { display: flex; flex-wrap: wrap; gap: var(--space-1) var(--space-3); list-style: none; margin: 0; padding: 0; }
	.key li { display: inline-flex; align-items: center; gap: var(--space-1); }
	.key svg { flex: none; }
	.ending-key { inline-size: var(--space-4); block-size: var(--space-4); }
	.touch-step { display: none; }
	@media (any-pointer: coarse) {
		.touch-step {
			display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2);
			margin-block-start: var(--space-2);
			color: var(--color-text-secondary); font-size: var(--console-small-size);
		}
		.touch-step button {
			min-block-size: var(--console-control-min-height); padding-inline: var(--console-control-gap);
			border: 1px solid var(--color-rule-strong); border-radius: var(--radius-sm);
			background: var(--color-surface); color: var(--color-text);
		}
		.touch-step button:disabled { color: var(--color-text-tertiary); }
		.touch-step button:focus-visible { outline: var(--console-chart-line-width) solid var(--color-focus); outline-offset: var(--space-1); }
	}
</style>
