<script lang="ts">
	import { drawSliceDistribution } from '$lib/charts/d3/drawSliceDistribution';
	import EmptyState from '$lib/charts/d3/EmptyState.svelte';
	import { emptyState } from '$lib/charts/d3/empty';
	import { chartWidth, labelWidth, MARGIN, observeWidth, tickAnchor } from '$lib/charts/frame';
	import { useChartFrame } from '$lib/charts/label-context';
	import { factsOf, markReadout, recordsOf } from '$lib/charts/readout';
	import ChartReadout from '$lib/components/ChartReadout.svelte';
	import Panel from '$lib/components/Panel.svelte';
	import Reserved from '$lib/components/Reserved.svelte';
	import { drawOf, SCORE_MAX } from '$lib/console/judge-draw';
	import { judgeShare, judgeStatus, SAMPLE_STATUS, type PairBucket } from '$lib/console/judge-observations';
	import type { PanelState } from '$lib/console/waiting';
	import type { Row } from '$lib/data/ledger';
	import { numberFormatter } from '$lib/number-format';
	import type { ChartConfig, ConsoleConfig } from '$lib/server/config';

	let { detail, detailState, dayNote, chart, knobs, assemblyFloor }: {
		detail: Row | null; detailState: PanelState; dayNote: string;
		chart: ChartConfig; knobs: ConsoleConfig; assemblyFloor: number;
	} = $props();

	const name = 'judge-draw-histogram';
	const title = 'Drawn pair scores';
	const bands: Record<PairBucket, { label: string; short: string; fill: string }> = {
		fully_dissimilar: { label: 'Lower tail', short: 'Tail', fill: 'var(--judge-draw-lower)' },
		lower_thin: { label: 'Lower sampling band', short: 'Lower', fill: 'var(--judge-draw-lower)' },
		middle_coarse: { label: 'Coarse middle', short: 'Middle', fill: 'var(--judge-draw-middle)' },
		upper_thin: { label: 'Upper sampling band', short: 'Upper', fill: 'var(--judge-draw-upper)' },
		fully_similar: { label: 'High-score checks', short: 'Checks', fill: `url(#${name}-checks)` }
	};
	const number = $derived(numberFormatter(chart.number_format));
	const exact = (n: number) => number(n, { exact: true });
	const score = (n: number) => n.toString();
	const share = (n: number) => judgeShare(n, draw.drawn, chart.number_format);
	let measured = $state<number | null>(null);
	let pointed = $state<number | null>(null);
	const width = $derived(chartWidth(measured, knobs.chart_width));
	const frame = useChartFrame(() => chart);
	const box = $derived.by(() => {
		const labels = frame(width, knobs.chart_height).labels;
		return frame(width, knobs.chart_height, {
			...MARGIN, top: labels.leading * 2, left: labelWidth('100k', labels) + labels.fontSize
		});
	});
	const draw = $derived(drawOf(detail));
	const drawing = $derived(drawSliceDistribution(draw, assemblyFloor, box, chart.tick_density, chart.number_format));
	const inspection = $derived(pointed === null ? null : drawing?.bars[pointed]);
	const unavailable = $derived(detail === null ? dayNote
		: draw.invalidSampling ? 'The draw declaration could not be verified for this attempt.'
		: draw.slices === null ? judgeStatus(detail.sample_status, SAMPLE_STATUS)
		: draw.drawn === 0 ? 'This attempt recorded zero drawn pairs.'
		: 'The saved score ranges cannot be plotted.');
	const records = $derived(recordsOf(drawing?.bars.map((bar) => factsOf(
		`${score(bar.low)} to ${score(bar.high)}${bar.high === SCORE_MAX ? ' (inclusive)' : ' (upper edge excluded)'}`, [
			{ label: 'Band', value: bands[bar.bucket].label },
			{ label: 'Pairs drawn', value: exact(bar.count) },
			{ label: 'Share of all draws', value: share(bar.count) },
			{ label: 'Draw density', value: `${number(bar.density, { si: true })} pp per score unit` }
		], 'No saved draw counts.')) ?? []));
	const resting = $derived(drawing?.bars.reduce((best, bar, index, bars) => bar.count > bars[best].count ? index : best, 0) ?? 0);
	const at = $derived(pointed ?? resting);
	$effect(() => {
		void detail;
		pointed = null;
	});
</script>

<Panel id={name} {title} heading="h3" wide>
	<div class="draw-histogram" use:observeWidth={(next) => measured = next}
		data-panel-question="Where did this attempt draw pairs on the similarity scale?"
		data-model-rule="no" data-model-rule-name={name} data-model-rule-none="The drawn pairs are one saved attempt."
		data-readout-records={drawing?.bars.length}>
		{#if drawing !== null && draw.drawn !== null}
			<p data-lede><strong>{exact(draw.drawn)} pairs drawn.</strong> The numbers above bars are pair counts.
				Bar height is draw density: each slice's share divided by its score width. Equal counts have equal area, not necessarily equal height.</p>
			<ul class="bands" aria-label="Share of all draws by band">
				{#each drawing.bands as band (band.bucket)}
					<li class:checks={band.bucket === 'fully_similar'}>
						<span class="swatch" style:--swatch={bands[band.bucket].fill} aria-hidden="true"></span>
						{bands[band.bucket].label} <strong>{share(band.count)}</strong>
					</li>
				{/each}
			</ul>
			<ul class="guides" aria-label="Assembly floor and sampling references">
				{#each drawing.guides as guide (guide.edge)}
					<li class:upper={guide.edge === 'upper'} class:floor={guide.edge === 'floor'}>
						{#if guide.at !== null}<span aria-hidden="true"></span>{/if}
						{guide.label}: <strong>{guide.edge === 'floor' ? score(guide.value) : number(guide.value, { si: false })}</strong>{guide.at === null ? ' (outside this zoom)' : ''}
					</li>
				{/each}
			</ul>
			<p class="axis-label">Draw density: 0 to {number(drawing.y.domain[1], { si: false })} percentage points per score unit</p>
		{/if}
		<Reserved record panelState={detailState} {width} height={box.height} {name} label={title}>
			{#if drawing !== null}
				<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
				<svg viewBox="0 0 {box.width} {box.height}" width={box.width} height={box.height}
					role="img" aria-label="Distribution of drawn pairs by similarity score" tabindex="0"
					data-chart-type="drawSliceDistribution" data-chart-name={name}
					use:markReadout={{ count: drawing.bars.length, walk: 'row', selected: pointed,
						onSelect: (next) => pointed = next, hover: { name, readout: records } }}>
					<defs>
						<pattern id="{name}-checks" width={box.labels.leading / 3} height={box.labels.leading / 3}
							patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
							<rect width="100%" height="100%" fill="var(--judge-draw-upper)" />
							<path d="M0,0V{box.labels.leading / 3}" class="stripe" />
						</pattern>
					</defs>
					{#each drawing.y.ticks as tick (tick.value)}
						<line class="grid" x1={box.left} x2={box.right} y1={tick.at} y2={tick.at} />
						{#if tick.text}<text x={box.left} y={tick.at} dx="-0.35em" dy="0.35em" text-anchor="end">{tick.text}</text>{/if}
					{/each}
					{#if draw.sampling !== null}
						{#each drawing.bands as band (band.bucket)}
							{@const left = drawing.x.scale(band.low)}
							{@const right = drawing.x.scale(band.high)}
							{@const y = box.top - box.labels.leading}
							<path class="bracket" d="M{left},{y + box.labels.leading / 3}V{y}H{right}V{y + box.labels.leading / 3}" />
							{#if right - left > labelWidth(bands[band.bucket].short, box.labels) + box.labels.fontSize}
								<text x={(left + right) / 2} {y} dy="-0.3em" text-anchor="middle">{bands[band.bucket].short}</text>
							{/if}
						{/each}
					{/if}
					{#each drawing.bars as bar (bar.low)}
						{@const count = exact(bar.count)}
						{#if bar.count > 0}
							<rect x={bar.start} y={bar.top} width={bar.end - bar.start} height={bar.height}
								fill={bands[bar.bucket].fill} data-drawn-slice={bar.bucket} />
							{#if bar.end - bar.start > labelWidth(count, box.labels) + box.labels.fontSize}
								<text class="count" x={(bar.start + bar.end) / 2} y={bar.top} dy="-0.25em" text-anchor="middle">{count}</text>
							{/if}
						{/if}
					{/each}
					{#each drawing.guides as guide (guide.edge)}
						{#if guide.at !== null}
							<g class="guide" class:upper={guide.edge === 'upper'} class:floor={guide.edge === 'floor'}
								data-draw-guide={guide.edge} aria-hidden="true">
								<line class="halo" x1={guide.at} x2={guide.at} y1={box.top} y2={box.bottom} />
								<line x1={guide.at} x2={guide.at} y1={box.top} y2={box.bottom} />
							</g>
						{/if}
					{/each}
					{#each drawing.bars as bar, index (bar.low)}
						<rect x={bar.start} y={box.top} width={bar.end - bar.start} height={box.innerHeight}
							fill="transparent" data-readout-at={index} aria-hidden="true" />
					{/each}
					{#each drawing.ticks as tick, index (tick.value)}
						<text x={tick.at} y={box.bottom + box.labels.leading} text-anchor={tickAnchor(index, drawing.ticks.length)}>{tick.text}</text>
					{/each}
					{#if inspection}
						{#if inspection.count > 0}
							<rect class="inspection" x={inspection.start} y={inspection.top}
								width={inspection.end - inspection.start} height={inspection.height} aria-hidden="true" />
						{:else}
							<line class="inspection" x1={inspection.start} x2={inspection.end} y1={box.bottom} y2={box.bottom} aria-hidden="true" />
						{/if}
					{/if}
				</svg>
				<p class="axis-label x-label">Similarity score</p>
				{#if drawing.omitted}
					<p class="context"><strong>{exact(drawing.omitted.count)} draws</strong> below {score(drawing.omitted.high)} are outside this zoom.
						They account for {share(drawing.omitted.count)} of all draws.</p>
				{/if}
				<ChartReadout readout={records[at] ?? null} {name} maxShare={chart.readout_max_share} resting={pointed === null} hint="" />
			{:else}
				<EmptyState drawing={emptyState('quiet', unavailable)} {width} height={box.height} {name} label={title} />
			{/if}
		</Reserved>
	</div>
</Panel>

<style>
	.draw-histogram { min-inline-size: 0; }
	p { margin: 0; }
	.bands, .guides {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-1) var(--space-4);
		margin: var(--space-2) 0;
		padding: 0;
		list-style: none;
		font-size: var(--console-small-size);
		line-height: var(--console-small-leading);
	}
	.swatch { display: inline-block; inline-size: var(--space-3); block-size: var(--space-3); background: var(--swatch); }
	.checks .swatch {
		background: repeating-linear-gradient(45deg, var(--judge-draw-upper) 0 var(--space-1), var(--color-surface) var(--space-1) var(--space-2));
	}
	.guides, .axis-label, .context { color: var(--color-text-secondary); }
	.guides span {
		display: inline-block;
		inline-size: var(--space-4);
		vertical-align: middle;
		margin-inline-end: var(--space-1);
		border-block-start: var(--console-chart-axis-width) dotted currentColor;
	}
	.guides .upper span { border-block-start: var(--console-chart-line-width) dashed currentColor; }
	.guides .floor span { border-block-start: var(--console-chart-line-width) solid currentColor; }
	.axis-label, .context { font-size: var(--console-small-size); line-height: var(--console-small-leading); }
	.x-label { text-align: center; }
	.context { margin-block: var(--space-2); }
	svg { display: block; max-inline-size: 100%; font-size: var(--console-small-size); font-variant-numeric: tabular-nums; }
	svg:focus-visible {
		outline: var(--console-chart-line-width) solid var(--color-focus);
		outline-offset: calc(-1 * var(--console-chart-line-width));
	}
	text { fill: var(--color-text-secondary); }
	.count { fill: var(--color-text); }
	.grid { stroke: var(--chart-grid); stroke-width: var(--console-chart-grid-width); }
	.bracket { fill: none; stroke: var(--chart-axis); stroke-width: var(--console-chart-axis-width); }
	.stripe { stroke: var(--color-surface); stroke-width: var(--console-chart-axis-width); }
	.guide {
		--guide-width: var(--console-chart-axis-width);
		stroke: var(--color-text);
		stroke-width: var(--guide-width);
		stroke-dasharray: 0 var(--space-1);
		stroke-linecap: round;
	}
	.guide.upper {
		--guide-width: var(--console-chart-line-width);
		stroke-dasharray: var(--space-1) var(--space-1);
		stroke-linecap: butt;
	}
	.guide.floor {
		--guide-width: var(--console-chart-line-width);
		stroke-dasharray: none;
		stroke-linecap: butt;
	}
	.guide .halo {
		stroke: var(--color-surface);
		stroke-width: calc(var(--guide-width) + 2 * var(--console-chart-grid-width));
	}
	.inspection { fill: none; stroke: var(--color-text); stroke-width: var(--console-chart-line-width); pointer-events: none; }
</style>
