<script lang="ts">
	/** Direction at a glance, inside a card or a list row.
	 *
	 * Drawn as markup rather than by the engine: it is finished before any
	 * script runs, it costs no chunk, and a hundred of them are a hundred
	 * polylines - which is what a failure ledger with one a row needs.
	 *
	 * One colour, never the trend ramp. A rising line is not a good line - a
	 * failure code climbing is the same shape as a published count climbing, and
	 * green on the first would be a verdict nobody agreed to.
	 *
	 * A pointer, a tap or an arrow key names one day of the line and its value.
	 * A line on its own prints that strip under itself. A line in a list hands
	 * every pick to the list, which prints one strip for all of its rows: ten
	 * strips under ten rows would print one date ten times.
	 */
	import { pointerReadout, readoutMarks } from '$lib/charts/readout';
	import ChartCrosshair from '$lib/charts/ChartCrosshair.svelte';
	import TrendDots from '$lib/charts/TrendDots.svelte';
	import { indexedRuns } from '$lib/charts/indexed-runs';
	import {
		SPARKLINE_SWATCH,
		sparklineReadout,
		type SparklineMarks,
		type SparklineRule,
		type SparklineSeries
	} from '$lib/charts/sparkline';
	import ChartReadout from '$lib/components/ChartReadout.svelte';
	import { completeModelRule, ruleEvents, type ModelRule } from '$lib/charts/d3/model-rule';

	/** Where the line's strip is printed. Under the line itself, named `name`;
	 * or by the list the line sits in, which is told every change - a column, or
	 * null when the pointer leaves - and hands its own pick back as `selected`,
	 * so only the row being read shows its marker. */
	type Strip =
		| { name: string; maxShare: number; hint: string; compact?: boolean; ruleContext?: string }
		| { onSelect: (column: number | null) => void; selected: number | null };

	let {
		marks,
		label,
		series,
		strip,
		width = 96,
		height = 22,
		rules = [],
		modelRule
	}: {
		marks: SparklineMarks;
		/** What the line is, for anyone who cannot see it. A sentence. */
		label: string;
		/** What the line measures, and the one formatter its values print by. */
		series: SparklineSeries;
		strip: Strip;
		width?: number;
		height?: number;
		/** Where the series stopped being one comparable thing.
		 *
		 * Each names the drawn point it lands on, so a rule and the day it names
		 * cannot land in two places, and its sentence prints in the strip on that
		 * day. It carries no arrow and no delta: a rule says the ground moved, and
		 * nothing measured says it moved the line. */
		rules?: SparklineRule[];
		modelRule?: ModelRule;
	} = $props();

	const own = $derived('name' in strip ? strip : null);
	/** The day a line that prints its own strip has picked, or null for rest. */
	let picked = $state<number | null>(null);
	const at = $derived('onSelect' in strip ? strip.selected : picked);
	const effectiveRules = $derived(modelRule === undefined ? rules : []);
	const fullRule = $derived(modelRule === undefined ? undefined : completeModelRule(modelRule, marks.measuredDates));
	const boundaries = $derived(fullRule === undefined || 'declined' in fullRule ? [] : fullRule.changes.flatMap((change) => {
		const point = marks.dates.findIndex((date) => date === change.date);
		return point < 0 ? [] : [{ ...change, point }];
	}));
	const readout = $derived.by(() => {
		const result = sparklineReadout(marks, series, effectiveRules);
		if (modelRule === undefined) return result;
		return { ...result, events: ruleEvents(fullRule!, marks.dates).lines.map((lines) => [...lines]) };
	});
	// Shared history carries events once; the tooltip keeps the complete daily reading.
	const stripReadout = $derived(own?.ruleContext === undefined ? readout : {
		...readout, events: readout.events.map(() => [])
	});

	// Inset by the stroke, or a point sitting on the domain's edge is drawn half
	// outside the box.
	const atX = $derived((x: number) => x * (width - 2) + 1);
	const atY = $derived((y: number) => y * (height - 4) + 2);
	const samples = $derived(marks.points.map(({ x, y, column }) => ({ x: atX(x), y: atY(y), column })));
	const byColumn = $derived(new Map(samples.map((point) => [point.column, point])));
	const paths = $derived(indexedRuns(marks.dates, (_, column) => byColumn.has(column))
		.filter((run) => run.length > 1)
		.map((run) => run.map((column) => {
			const point = byColumn.get(column)!;
			return `${point.x},${point.y}`;
		}).join(' ')));
	const columns = $derived(readoutMarks(marks.dates.map((_, column) => atX(column / Math.max(1, marks.dates.length - 1)))));

	function select(column: number | null): void {
		if ('onSelect' in strip) strip.onSelect(column);
		else picked = column;
	}
</script>

{#snippet line()}
	<!-- One tab stop for the line, never one per day - and none at all in a list,
	     where the list is the stop for every row's line. -->
	<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
	<svg
		class="spark"
		data-sparkline="line"
		width={width}
		height={height}
		viewBox="0 0 {width} {height}"
		role="img"
		aria-label={label}
		aria-describedby={own?.ruleContext}
		tabindex={own === null ? undefined : 0}
		use:pointerReadout={{ marks: columns, width, hover: { name: own?.name ?? series.label, readout }, onSelect: select, selected: at }}
	>
		<!-- Under the line, never over it: the rule is the context and the line is
		     the answer. Its sentence stays on it as its name, and the strip prints
		     it on the day it lands on. -->
		{#each effectiveRules as rule (rule.point)}
			{@const x = columns[rule.point]?.x ?? 0}
			<line
				class="spark-rule"
				data-sparkline-rule={rule.point}
				x1={x}
				x2={x}
				y1="0"
				y2={height}
				role="img"
				aria-label={rule.label}
			/>
		{/each}
		{#each boundaries as boundary (`${boundary.date}-${boundary.kind}`)}
			{@const x = columns[boundary.point]?.x ?? 0}
			<line x1={x} x2={x} y1="0" y2={height} stroke="var(--color-text-tertiary)"
				stroke-dasharray={boundary.kind === 'checker' ? '1 3' : '3 3'}
				data-model-rule-date={boundary.date} data-model-rule-line={boundary.date} data-model-rule-kind={boundary.kind} />
		{/each}
		<ChartCrosshair x={at === null ? null : columns[at]?.x} top={0} bottom={height} />
		{#each paths as points, index (index)}
			<polyline {points} style="stroke: {SPARKLINE_SWATCH}" fill="none" />
		{/each}
		<TrendDots points={samples} paint={SPARKLINE_SWATCH} compact active={(point) => point.column === at}
			attributes={(point) => ({ 'data-sparkline-at': point.column === at ? at : undefined })} />
	</svg>
{/snippet}

{#if marks.empty}
	<!-- A blank of the same size, never a dash. The row keeps its height, so a
	     list where only some rows have a history does not stagger. -->
	<span
		class="spark-empty"
		data-sparkline="empty"
		style="inline-size: {width}px; block-size: {height}px"
		aria-hidden="true"
	></span>
{:else if own !== null && readout !== null}
	<div data-readout-columns={readout.columns.length}>
		{@render line()}
		<ChartReadout
			readout={stripReadout}
			at={picked}
			name={own.name}
			maxShare={own.maxShare}
			hint={own.hint}
			compact={own.compact ?? false}
			eventRoom
		/>
	</div>
{:else}
	{@render line()}
{/if}

<style>
	/* A drawn width is a maximum, not a demand. A card narrower than the line it
	   holds scales the line down rather than pushing a scrollbar under the grid. */
	.spark {
		display: block;
		overflow: visible;
		max-inline-size: 100%;
	}

	.spark:focus-visible {
		outline: 2px solid var(--color-focus);
		outline-offset: 2px;
	}

	.spark polyline {
		fill: none;
		stroke-width: 1.75;
		stroke-linecap: round;
		stroke-linejoin: round;
	}

	.spark-rule {
		stroke: var(--color-rule-strong);
		stroke-width: 1;
		stroke-dasharray: 2 2;
	}

	.spark-empty {
		display: block;
		max-inline-size: 100%;
	}
</style>
