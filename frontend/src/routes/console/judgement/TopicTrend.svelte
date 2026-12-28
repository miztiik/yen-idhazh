<script lang="ts">
	/** How has one level's climb number moved, with a mark at each kept trial and each untrusted night? */
	import DateSeries from '$lib/charts/d3/DateSeries.svelte';
	import { dateSeries } from '$lib/charts/d3/dateSeries';
	import { emptyState } from '$lib/charts/d3/empty';
	import type { ModelRule } from '$lib/charts/d3/model-rule';
	import { MARGIN, chartWidth, observeWidth } from '$lib/charts/frame';
	import { useChartFrame } from '$lib/charts/label-context';
	import type { MetricReading } from '$lib/console/judgement/summarize-topic-metrics';
	import type { ChartConfig } from '$lib/server/config';

	let { reading, calendar, kept, planted, chart, height }: {
		reading: MetricReading;
		calendar: readonly string[];
		kept: readonly { date: string; words: string }[];
		planted: readonly string[];
		chart: ChartConfig;
		height: number;
	} = $props();

	const uid = $props.id();
	const hatch = `${uid}-unmeasured`;
	const frame = useChartFrame(() => chart);
	let measured = $state<number | null>(null);

	const share = $derived(reading.metric.unit === 'share');
	const scale = $derived(share ? 100 : 1);
	const points = $derived(calendar.map((date, at) => {
		const value = reading.days[at]?.value;
		return { date, value: value === undefined ? null : value * scale };
	}));
	const rule = $derived<ModelRule>({
		changes: kept.map(({ date, words }) => ({ date, kind: 'settings' as const, words: `Kept: ${words}` })), note: null
	});
	const width = $derived(chartWidth(measured, chart.width_px));
	const geometry = $derived(dateSeries(
		[{ label: reading.metric.name, token: '--chart-measure', unit: share ? '%' : '', points }],
		{
			frame: frame(width, height, MARGIN), density: chart.tick_density, valueTicks: 3, padding: 0.2, rule,
			rules: reading.metric.chance === undefined ? [] : [{ at: reading.metric.chance * scale, label: 'Chance' }],
			domain: share ? [0, 100] : reading.metric.unit === 'score' ? [0, 1] : undefined,
			number_format: chart.number_format
		}
	));
</script>

<div use:observeWidth={(next) => (measured = next)} data-topic-trend={reading.metric.id}
	data-kept-trials={kept.length} data-planted-failures={planted.length}>
	<DateSeries {geometry} empty={emptyState('quiet', 'The judge has not scored this yet.')} name={`topic-trend-${reading.metric.id}`}
		label={`${reading.metric.name} by UTC day${reading.metric.chance === undefined ? '' : ', with its chance line'}`}
		{width} {height} readout={geometry?.readout ?? null} readoutMaxShare={chart.readout_max_share} footnote={false}>
		{#snippet plotBackground(drawn)}
			<defs>
				<pattern id={hatch} width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
					<line x1="3" y1="0" x2="3" y2="6" stroke="var(--color-rule-strong)" stroke-width="1" />
				</pattern>
			</defs>
			{#each drawn.columns as x, at (drawn.dates[at])}
				{#if points[at]?.value === null}
					<rect x={x - drawn.step / 2} y={drawn.frame.top} width={drawn.step} height={drawn.frame.bottom - drawn.frame.top}
						fill="url(#{hatch})" data-unmeasured-day={drawn.dates[at]} />
				{/if}
			{/each}
		{/snippet}
		{#snippet plotTop(drawn)}
			{#each drawn.dates as date, at (date)}
				{#if planted.includes(date)}
					<path d={`M${drawn.columns[at]! - 4},${drawn.frame.top}l8,8m0,-8l-8,8`} fill="none" stroke="var(--fill-low)"
						stroke-width="2" data-planted-failure={date}>
						<title>The judge missed a planted case on {date}, so its verdicts that day do not count.</title>
					</path>
				{/if}
			{/each}
		{/snippet}
	</DateSeries>
</div>
