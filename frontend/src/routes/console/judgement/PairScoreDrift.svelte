<script lang="ts">
	import { tickStep } from 'd3-array';
	import Panel from '$lib/components/Panel.svelte';
	import Reserved from '$lib/components/Reserved.svelte';
	import DateSeries from '$lib/charts/d3/DateSeries.svelte';
	import { dateSeries, type SeriesGeometry } from '$lib/charts/d3/dateSeries';
	import { emptyState } from '$lib/charts/d3/empty';
	import { MARGIN, chartWidth, labelWidth, observeWidth, type Frame } from '$lib/charts/frame';
	import { useChartFrame } from '$lib/charts/label-context';
	import { readoutOf } from '$lib/charts/readout';
	import {
		DRIFT_STATUS, judgeDecimal, judgeDriftBaseline, judgeNumber, judgeStatus, psiInterpretation,
		psiNumber, type JudgeReading
	} from '$lib/console/judge-observations';
	import type { PanelState } from '$lib/console/waiting';
	import type { Row } from '$lib/data/ledger';
	import { longDate } from '$lib/format';
	import { numberFormatter } from '$lib/number-format';
	import type { ChartConfig, ConsoleConfig } from '$lib/server/config';

	let { calendar, windowDays, readings, selected, detail, historyState, dayNote, noteFor, low, high, knobs, chart, onPick }: {
		calendar: readonly string[];
		windowDays: number;
		readings: ReadonlyMap<string, JudgeReading>;
		selected: string | null;
		detail: Row | null;
		historyState: PanelState;
		dayNote: string;
		noteFor: (date: string) => string;
		low: number;
		high: number;
		knobs: ConsoleConfig;
		chart: ChartConfig;
		onPick: (date: string) => void;
	} = $props();

	const name = 'pair-score-drift';
	const label = 'Population Stability Index by UTC digest date';
	const rule = { declined: 'Incoming scores do not compare summary settings.' };
	let measured = $state<number | null>(null);
	const frame = useChartFrame(() => chart);
	const width = $derived(chartWidth(measured, knobs.chart_width));
	const number = $derived(numberFormatter(chart.number_format));
	const exact = (value: number) => number(value, { exact: true });
	const psi = (value: number) => psiNumber(value, low, high, chart.number_format);
	const interpretation = (value: number) => psiInterpretation(value, low, high);
	const measuredText = (value: unknown) => {
		const n = judgeNumber(value);
		return n === null ? 'Not recorded' : number(n, { si: false });
	};
	const lowGuide = $derived(judgeDecimal(low, chart.number_format));
	const highGuide = $derived(judgeDecimal(high, chart.number_format));
	const points = $derived(calendar.map((date) => ({ date, value: judgeNumber(readings.get(date)?.cells.score_psi) })));
	const picked = $derived(selected === null ? -1 : calendar.indexOf(selected));
	const selectedPsi = $derived(points[picked]?.value ?? null);
	const baseline = $derived(judgeDriftBaseline(detail?.score_drift_baseline));
	const bands = $derived([
		{ from: 0, to: low, label: 'No significant drift', range: `Below ${lowGuide}`, paint: '--judge-psi-quiet' },
		{ from: low, to: high, label: 'Moderate drift', range: `${lowGuide} through ${highGuide}`, paint: '--judge-psi-moderate' },
		{ from: high, to: null, label: 'Significant drift', range: `Above ${highGuide}`, paint: '--judge-psi-significant' }
	]);
	const plot = $derived.by(() => {
		const normal = frame(width, knobs.chart_height, MARGIN);
		const { labels } = normal;
		const gutter = Math.max(...bands.map(({ label, range }) => labelWidth(label, labels) + labelWidth(range, labels)))
			+ 3 * labels.fontSize;
		const draw = (box: Frame) => dateSeries([{ label: 'PSI', token: '--chart-measure', points }], {
			frame: box, density: chart.tick_density, valueTicks: 4, padding: 0.25,
			number_format: chart.number_format, rule, minimumCeiling: high + tickStep(0, high, chart.tick_density)
		});
		if (normal.innerWidth > 2 * gutter) {
			const geometry = draw(frame(width, knobs.chart_height, { ...MARGIN, right: gutter }));
			if (geometry === null || bands.every(({ from, to }) =>
				geometry.axis.scale(from) - geometry.axis.scale(to ?? geometry.axis.domain[1]) >= labels.leading)) {
				return { geometry, inlineLabels: true };
			}
		}
		return { geometry: draw(normal), inlineLabels: false };
	});
	const readout = $derived(readoutOf({
		type: 'dateSeries', columns: calendar.map(longDate),
		series: [
			{ label: 'PSI', swatch: 'var(--chart-measure)', values: points.map((point) => point.value), format: psi },
			{ label: 'Interpretation', swatch: null, values: points.map((point) => point.value === null ? null : interpretation(point.value)), format: psi }
		],
		notMeasured: 'Not recorded.',
		notMeasuredAt: calendar.map((date) => date === selected && detail !== null
			? judgeStatus(detail.score_drift_status, DRIFT_STATUS) : readings.has(date) ? 'No PSI saved for this digest.' : noteFor(date)),
		resting: picked
	}));
</script>

{#snippet driftBackground({ frame: box, axis }: SeriesGeometry)}
	{@const right = plot.inlineLabels ? box.width - box.labels.fontSize : box.right}
	<g aria-hidden="true" pointer-events="none">
		{#each bands as band (band.from)}
			{@const top = axis.scale(band.to ?? axis.domain[1])}
			{@const bottom = axis.scale(band.from)}
			<rect x={box.left} y={top} width={right - box.left} height={bottom - top} fill="var({band.paint})"
				data-psi-band={band.label} />
			{#if plot.inlineLabels}
				<text x={box.right + box.labels.fontSize} y={(top + bottom) / 2} dy="0.35em"
					fill="var(--color-text)" font-size={box.labels.fontSize}>{band.label}</text>
				<text x={right} y={(top + bottom) / 2} dy="0.35em" text-anchor="end"
					fill="var(--color-text-secondary)" font-size={box.labels.fontSize}>{band.range}</text>
			{/if}
		{/each}
		{#each [low, high] as guide (guide)}
			<line x1={box.left} x2={right} y1={axis.scale(guide)} y2={axis.scale(guide)}
				stroke="var(--chart-axis)" data-series-guide={guide} />
		{/each}
	</g>
{/snippet}

<Panel id={name} title="Pair-score drift over time" heading="h3" wide>
	<div use:observeWidth={(next) => measured = next} data-windowed={name} data-window-days={windowDays}
		data-panel-question="How much did the mix of incoming pair scores change?"
		data-model-rule="no" data-model-rule-name={name} data-model-rule-none={rule.declined}>
		<div class="drift-reading" data-judge-digest={selected}>
			<p data-comparison="The eligible pairs score pool against its saved baseline.">
				Population Stability Index (PSI) compares the eligible pairs score pool, not just the judged sample.
			</p>
			<p data-lede>{#if selected !== null}<strong>{longDate(selected)}</strong> (UTC digest).{/if}
				{#if selectedPsi !== null}
					<strong>PSI {psi(selectedPsi)}</strong> &mdash; {interpretation(selectedPsi)}.
				{:else}
					{detail === null ? dayNote : judgeStatus(detail.score_drift_status, DRIFT_STATUS)}
				{/if}
			</p>
			{#if baseline}
				<p>Baseline: {exact(baseline.days)} of {exact(baseline.required)} source days{#if baseline.first && baseline.last}
					{baseline.first === baseline.last ? ` on ${longDate(baseline.first)}` :
						` from ${longDate(baseline.first)} through ${longDate(baseline.last)}`}{/if}.</p>
			{/if}
		</div>
		<Reserved record panelState={historyState} {width} height={knobs.chart_height} {name} {label}>
			<DateSeries geometry={plot.geometry} empty={emptyState('quiet', 'No PSI reading is available in this window.')}
				{name} {label} {width} height={knobs.chart_height} {readout} readoutMaxShare={chart.readout_max_share}
				plotBackground={driftBackground}
				picked={picked} onPick={(index) => onPick(calendar[index]!)} restingNote=" (selected digest)"
				hint="Left and Right inspect dates. Click, tap or press Enter to select a digest for the judge group."
				hintOne="Click, tap or press Enter to select this digest." />
		</Reserved>
		<div class="drift-notes">
			<ul class="drift-bands" class:sr-only={plot.inlineLabels && plot.geometry !== null} aria-label="PSI rules of thumb">
				{#each bands as band (band.from)}
					<li><span style:--swatch="var({band.paint})" aria-hidden="true"></span>
						<strong>{band.label}:</strong> {band.range}
					</li>
				{/each}
			</ul>
			{#if selectedPsi !== null}
				{#if detail}
					<p>Binned Wasserstein: {measuredText(detail.score_wasserstein_distance)} score units.
						Binned KS: {measuredText(detail.score_ks_distance)} cumulative-share gap.</p>
				{:else}
					<p>{dayNote}</p>
				{/if}
			{/if}
			<p>
				<strong>Rules of thumb only.</strong> Verify quality before retraining or recalibrating.
				No alert is sent and nothing changes automatically.
			</p>
		</div>
	</div>
</Panel>

<style>
	p { margin: 0; overflow-wrap: anywhere; }
	.drift-reading, .drift-notes { display: grid; gap: var(--space-2); }
	.drift-reading { margin-block-end: var(--space-3); }
	.drift-notes { margin-block-start: var(--space-3); }
	.drift-bands { display: flex; flex-wrap: wrap; gap: var(--space-2) var(--space-4); list-style: none; margin: 0; padding: 0; }
	.drift-bands span {
		background: var(--swatch);
		border: 1px solid var(--chart-axis);
		display: inline-block;
		inline-size: var(--space-3);
		block-size: var(--space-3);
		margin-inline-end: var(--space-1);
	}
</style>
