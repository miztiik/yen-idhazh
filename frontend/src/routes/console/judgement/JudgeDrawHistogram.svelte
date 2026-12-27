<script lang="ts">
	import { DRAW_DENSITY_UNIT, drawSliceDistribution } from '$lib/charts/d3/drawSliceDistribution';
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
	import { longDate } from '$lib/format';
	import { numberFormatter } from '$lib/number-format';
	import type { ChartConfig, ConsoleConfig } from '$lib/server/config';

	let {
		detail, detailState, dayNote, chart, knobs, assemblyFloor, date, tailShare,
		previous, previousDate, previousNote, onPreviousRetry
	}: {
		detail: Row | null; detailState: PanelState; dayNote: string;
		chart: ChartConfig; knobs: ConsoleConfig; assemblyFloor: number;
		date: string | null; tailShare: number | null; previous: Row | null;
		previousDate: string | null; previousNote: string; onPreviousRetry?: () => void;
	} = $props();

	const name = 'judge-draw-histogram';
	const title = 'Drawn pair scores';
	const bands: Record<PairBucket, { label: string; short: string; fill: string }> = {
		fully_dissimilar: { label: 'Lower tail', short: 'Tail', fill: 'var(--judge-draw-lower)' },
		lower_thin: { label: 'Lower sampling band', short: 'Lower', fill: 'var(--judge-draw-lower)' },
		middle_coarse: { label: 'Coarse middle', short: 'Middle', fill: 'var(--judge-draw-middle)' },
		upper_thin: { label: 'Upper sampling band', short: 'Upper',
			fill: 'linear-gradient(90deg in oklab, var(--judge-draw-lower), var(--judge-draw-upper))' },
		fully_similar: { label: 'High-score checks', short: 'Checks', fill: `url(#${name}-checks)` }
	};
	const number = $derived(numberFormatter(chart.number_format));
	const exact = (n: number) => number(n, { exact: true });
	const score = (n: number) => n.toString();
	const share = (n: number) => judgeShare(n, draw.drawn, chart.number_format);
	const interval = (low: number, high: number) => `${score(low)} to ${score(high)}`;
	const unit = `${DRAW_DENSITY_UNIT} of similarity score`;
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
	const prior = $derived(drawOf(previous));
	const drawing = $derived(drawSliceDistribution(draw, assemblyFloor, box, chart.tick_density, chart.number_format,
		tailShare, prior));
	// The upper band is where NO turns into YES, so each of its bars shades toward YES with its score.
	const upperBand = $derived(drawing?.bands.find((band) => band.bucket === 'upper_thin'));
	function barFill(bar: { bucket: PairBucket; low: number; high: number }): string {
		if (bar.bucket !== 'upper_thin' || !upperBand) return bands[bar.bucket].fill;
		const share = ((bar.low + bar.high) / 2 - upperBand.low) / (upperBand.high - upperBand.low);
		return `color-mix(in oklab, var(--judge-draw-upper) ${100 * share}%, var(--judge-draw-lower))`;
	}
	const tailBand = $derived(drawing?.bands.find((band) => band.bucket === 'fully_dissimilar'));
	const tailLabel = $derived(tailBand ? `${exact(tailBand.count)} draws` : '');
	const tailShareLabel = $derived(tailBand ? share(tailBand.count) ?? '' : '');
	const tailCallout = $derived(drawing?.tail && box.innerHeight >= 4 * box.labels.leading && drawing.tail.end - drawing.tail.start >
		Math.max(labelWidth(tailLabel, box.labels), labelWidth(tailShareLabel, box.labels)) + box.labels.fontSize);
	const inspection = $derived(pointed === null ? null : drawing?.bars[pointed]);
	const unavailable = $derived(detail === null ? dayNote
		: draw.invalidSampling ? 'The draw declaration could not be verified for this attempt.'
		: draw.slices === null ? judgeStatus(detail.sample_status, SAMPLE_STATUS)
		: draw.drawn === 0 ? 'This attempt recorded zero drawn pairs.'
		: 'The saved score ranges cannot be plotted.');
	const priorUnavailable = $derived(previous === null ? previousNote
		: prior.invalidSampling ? 'The saved draw declaration could not be verified.'
		: prior.slices === null ? judgeStatus(previous.sample_status, SAMPLE_STATUS)
		: prior.drawn === 0 ? 'This digest recorded zero drawn pairs.'
		: 'There are no comparable saved score intervals.');
	const records = $derived(recordsOf(drawing?.bars.map((bar) => factsOf(
		`${interval(bar.low, bar.high)}${bar.high === SCORE_MAX ? ' (inclusive)' : ' (upper edge excluded)'}`, [
			{ label: 'Band', value: bands[bar.bucket].label },
			{ label: 'Pairs drawn', value: exact(bar.count) },
			{ label: 'Share of all draws', value: share(bar.count) },
			{ label: `Share per ${unit}`, value: `${number(bar.density, { si: false })}%` },
			...(bar.comparison === null ? [] : [
				...(bar.comparison.low === bar.low && bar.comparison.high === bar.high ? [] : [{
					label: `Selected draw in ${interval(bar.comparison.low, bar.comparison.high)}`,
					value: `${exact(bar.comparison.drawn)} (${share(bar.comparison.drawn)})`
				}]),
				{
					label: `Previous draw in ${interval(bar.comparison.low, bar.comparison.high)}`,
					value: `${exact(bar.comparison.previous)} (${judgeShare(bar.comparison.previous, prior.drawn, chart.number_format)})`
				}
			])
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
			<p data-lede><strong>{date === null ? '' : `${longDate(date)} (UTC): `}{exact(draw.drawn)} pairs drawn.</strong>
				Bar labels are pair counts. A {DRAW_DENSITY_UNIT}-wide bar at 6% holds 6% of all draws.
				Colors show the answer each band is expected to give, not what the judge said.</p>
			{#if previousDate !== null}
				<p class="comparison">
					{#if drawing.trace.length > 0 && prior.drawn !== null}
						<span class="trace-key" aria-hidden="true"></span>
						{longDate(previousDate)} (UTC) dashed line: <strong>{exact(prior.drawn)} pairs drawn</strong>.
						{#if drawing.coarsened}The line uses whole score intervals shared by both days.{/if}
					{:else}
						Previous digest, {longDate(previousDate)} (UTC): {priorUnavailable}
						{#if onPreviousRetry}
							<button type="button" onclick={onPreviousRetry}>Retry previous draw</button>
						{/if}
					{/if}
				</p>
			{/if}
			<ul class="bands" aria-label="Share of all draws by band">
				{#each drawing.bands.filter((band) => !drawing.tail || band.bucket !== 'fully_dissimilar') as band (band.bucket)}
					<li class:checks={band.bucket === 'fully_similar'}>
						<span class="swatch" style:--swatch={bands[band.bucket].fill} aria-hidden="true"></span>
						{bands[band.bucket].label} <strong>{share(band.count)}</strong>
					</li>
				{/each}
			</ul>
			<ul class="guides" aria-label="Assembly floor and sampling references">
				{#each drawing.guides as guide (guide.edge)}
					<li class:upper={guide.edge === 'upper'} class:floor={guide.edge === 'floor'}>
						<span aria-hidden="true"></span>
						{guide.label}: <strong>{guide.edge === 'floor' ? score(guide.value) : number(guide.value, { si: false })}</strong>
					</li>
				{/each}
			</ul>
			<p class="axis-label">Share of all draws per {unit}</p>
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
					{#if drawing.tail}
						<rect class="tail-ground" x={drawing.tail.start} y={box.top} width={drawing.tail.end - drawing.tail.start}
							height={box.innerHeight} aria-hidden="true" />
					{/if}
					{#each drawing.y.ticks as tick (tick.value)}
						<line class="grid" x1={box.left} x2={drawing.tail?.end ?? box.right} y1={tick.at} y2={tick.at} />
						{#if drawing.tail}
							<line class="grid" x1={drawing.tail.next} x2={box.right} y1={tick.at} y2={tick.at} />
						{/if}
						{#if tick.text}<text x={box.left} y={tick.at} dx="-0.35em" dy="0.35em" text-anchor="end">{tick.text}</text>{/if}
					{/each}
					{#if draw.sampling !== null}
						{#each drawing.bands as band (band.bucket)}
							{@const { start: left, end: right } = band}
							{@const y = box.top - box.labels.leading}
							<path class="bracket" d="M{left},{y + box.labels.leading / 3}V{y}H{right}V{y + box.labels.leading / 3}" />
							{#if right - left > labelWidth(bands[band.bucket].short, box.labels) + box.labels.fontSize}
								<text x={(left + right) / 2} {y} dy="-0.3em" text-anchor="middle">{bands[band.bucket].short}</text>
							{/if}
						{/each}
					{/if}
					{#each drawing.bars as bar (bar.low)}
						{#if bar.count > 0}
							<rect x={bar.start} y={bar.top} width={bar.end - bar.start} height={bar.height}
								fill={barFill(bar)} data-drawn-slice={bar.bucket} />
						{/if}
					{/each}
					{#if drawing.tail}
						{@const center = (drawing.tail.end + drawing.tail.next) / 2}
						{@const edge = (drawing.tail.next - drawing.tail.end) / 4}
						<path class="bracket" data-draw-axis-break d="M{center - 2 * edge},{box.bottom + edge}l{edge},{-2 * edge}
							M{center},{box.bottom + edge}l{edge},{-2 * edge}" aria-hidden="true" />
					{/if}
					{#each drawing.trace as trace}
						{@const points = trace.map(({ x, y }) => `${x},${y}`).join(' ')}
						<polyline class="trace halo" {points} aria-hidden="true" />
						<polyline class="trace" {points} data-draw-comparison aria-hidden="true" />
					{/each}
					{#each drawing.guides as guide (guide.edge)}
						<g class="guide" class:upper={guide.edge === 'upper'} class:floor={guide.edge === 'floor'}
							data-draw-guide={guide.edge} aria-hidden="true">
							<line class="halo" x1={guide.at} x2={guide.at} y1={box.top} y2={box.bottom} />
							<line x1={guide.at} x2={guide.at} y1={box.top} y2={box.bottom} />
						</g>
					{/each}
					{#each drawing.bars as bar (bar.low)}
						{@const count = exact(bar.count)}
						{#if bar.count > 0 && !(tailCallout && bar.bucket === 'fully_dissimilar') &&
							bar.end - bar.start > labelWidth(count, box.labels) + box.labels.fontSize}
							<text class="count" x={(bar.start + bar.end) / 2} y={bar.top} dy="-0.25em" text-anchor="middle">{count}</text>
						{/if}
					{/each}
					{#if drawing.tail && tailCallout}
						{@const center = (drawing.tail.start + drawing.tail.end) / 2}
						<text class="count" x={center} y={box.bottom - 3 * box.labels.leading} text-anchor="middle">{tailLabel}</text>
						<text class="count" x={center} y={box.bottom - 2 * box.labels.leading} text-anchor="middle">{tailShareLabel}</text>
					{/if}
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
				{#if tailBand}
					<p class="context">Lower tail below {score(tailBand.high)}:
						<strong>{exact(tailBand.count)} draws ({share(tailBand.count)} of all draws)</strong>.
						{#if drawing.tail}The score axis is compressed here; compare shares, not bar areas, across the break.{/if}
					</p>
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
	.axis-label, .context, .comparison { font-size: var(--console-small-size); line-height: var(--console-small-leading); }
	.comparison { margin-block-start: var(--space-2); }
	.comparison button { margin-inline-start: var(--space-1); color: var(--color-accent); text-decoration: underline; }
	.trace-key {
		display: inline-block;
		inline-size: var(--space-5);
		margin-inline-end: var(--space-1);
		vertical-align: middle;
		border-block-start: var(--console-chart-axis-width) dashed currentColor;
	}
	.x-label { text-align: center; }
	.context { margin-block: var(--space-2); }
	svg { display: block; max-inline-size: 100%; font-size: var(--console-small-size); font-variant-numeric: tabular-nums; }
	svg:focus-visible {
		outline: var(--console-chart-line-width) solid var(--color-focus);
		outline-offset: calc(-1 * var(--console-chart-line-width));
	}
	text { fill: var(--color-text-secondary); }
	.count { fill: var(--color-text); paint-order: stroke; stroke: var(--color-surface); stroke-width: var(--console-chart-line-width); }
	.tail-ground { fill: var(--judge-draw-tail-bg); }
	.grid { stroke: var(--chart-grid); stroke-width: var(--console-chart-grid-width); }
	.bracket { fill: none; stroke: var(--chart-axis); stroke-width: var(--console-chart-axis-width); }
	.stripe { stroke: var(--color-surface); stroke-width: var(--console-chart-axis-width); }
	.trace {
		fill: none;
		stroke: var(--color-text);
		stroke-width: var(--console-chart-axis-width);
		stroke-dasharray: var(--space-2) var(--space-1);
	}
	.trace.halo { stroke: var(--color-surface); stroke-width: var(--console-chart-line-width); }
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
