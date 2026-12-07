<script lang="ts">
	/** Draw evaluated word-length boxes and independently observed extraction cutoffs. */
	import type { SeriesGeometry } from '$lib/charts/d3/dateSeries';
	import { spreadPaint } from '$lib/charts/d3/spread-paint';
	import type { InputDay } from './summary-input-days';
	import type { InputCutDay } from './article-input-cuts';

	let { geometry, inputs, cuts, cap }: {
		geometry: SeriesGeometry; inputs: ReadonlyMap<string, InputDay>;
		cuts: ReadonlyMap<string, InputCutDay>; cap: number;
	} = $props();
	const halfBox = $derived(Math.min(17, geometry.bandwidth / 2));
	const end = $derived(halfBox / 2);
	const diamond = $derived(Math.min(4.5, geometry.bandwidth / 2));
	const y = $derived(geometry.axis.scale);
</script>

{#if cap > 0}
	<line x1={geometry.frame.left} x2={geometry.frame.right} y1={y(cap)} y2={y(cap)}
		class="cap-line" data-input-cap={cap} />
{/if}
{#each geometry.dates as day, index (day)}
	{@const input = inputs.get(day)}
	{@const x = geometry.columns[index]}
	{#if input !== undefined}
		<g class="word-box" data-input-box={day} data-input-min={input.min} data-input-max={input.max}
			data-input-p25={input.p25} data-input-median={input.median} data-input-p75={input.p75}>
			<line x1={x} x2={x} y1={y(input.max)} y2={y(input.min)} />
			<line x1={x - end} x2={x + end} y1={y(input.max)} y2={y(input.max)} />
			<line x1={x - end} x2={x + end} y1={y(input.min)} y2={y(input.min)} />
			<rect x={x - halfBox} y={y(input.p75)} width={2 * halfBox}
				height={y(input.p25) - y(input.p75)} fill={spreadPaint('--chart-measure')} />
			<line x1={x - halfBox} x2={x + halfBox} y1={y(input.median)} y2={y(input.median)} class="median" />
		</g>
	{/if}
	{#each cuts.get(day)?.caps ?? [] as observed (observed)}
		{@const at = y(observed)}
		<path d="M{x},{at - diamond}L{x + diamond},{at}L{x},{at + diamond}L{x - diamond},{at}Z"
			class="cut-diamond" data-input-cut-day={day} data-input-cut-words={observed} />
	{/each}
{/each}

<style>
	.word-box { stroke: var(--chart-measure); stroke-width: var(--console-chart-axis-width); }
	.median { stroke-width: var(--console-chart-line-width); }
	.cap-line, .cut-diamond { stroke: var(--chart-context-limit); stroke-width: var(--console-chart-axis-width); }
	.cap-line { stroke-dasharray: 3 3; }
	.cut-diamond { fill: var(--color-surface); }
</style>
