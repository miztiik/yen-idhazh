<script lang="ts">
	/** Compare daily recorded proposals and published charts without joining their cohorts. */
	import { onMount } from 'svelte';
	import DateSeries from '$lib/charts/d3/DateSeries.svelte';
	import { dateSeries } from '$lib/charts/d3/dateSeries';
	import { valueAxis } from '$lib/charts/d3/axis';
	import { emptyState } from '$lib/charts/d3/empty';
	import { AXIS_LABEL_GAP_PX, MARGIN, chartWidth, labelWidth, observeWidth } from '$lib/charts/frame';
	import { useChartFrame } from '$lib/charts/label-context';
	import { readoutOf } from '$lib/charts/readout';
	import ChartReadout from '$lib/components/ChartReadout.svelte';
	import { longDate } from '$lib/format';
	import { formatNumber } from '$lib/number-format';
	import type { ChartConfig } from '$lib/server/config';
	import { TYPE_STAGES, TYPE_STAGE_LABELS, type ChartTypeHistory } from './chart-drawing';

	let { history, chart, seriesFloorShare }: { history: ChartTypeHistory; chart: ChartConfig; seriesFloorShare: number } = $props();
	const frame = useChartFrame(() => chart);
	const stages = ['proposed', 'published'] as const;
	const measurement = '--chart-measure';
	let mounted = $state(false);
	let picked = $state<{ type: string; stage: typeof stages[number]; column: number } | null>(null);
	let measured = $state<number | null>(null);
	onMount(() => { mounted = true; });
	const width = $derived(chartWidth(measured, chart.width_px));
	const height = $derived(chart.height_px / stages.length);
	const columns = $derived(history.dates.map((date) => `${longDate(date)} UTC`));
	const counts = (n: number) => formatNumber(n, chart.number_format, { exact: true });
	const name = (type: string) => type.replaceAll('_', ' ');
	const active = $derived(history.types.filter((row) => TYPE_STAGES.some((stage) => row[stage].peak > 0)));
	const inactive = $derived(history.types.filter((row) => !active.includes(row)));
	const facets = $derived.by(() => {
		const probe = frame(width, height);
		const widestLabel = Math.max(0, ...active.flatMap((row) => stages.map((stage) =>
			labelWidth(counts(row[stage].peak || 1), probe.labels))));
		const box = frame(width, height, { ...MARGIN, left: Math.max(MARGIN.left, widestLabel + AXIS_LABEL_GAP_PX) });
		return active.map((row) => {
			const larger = Math.max(row.proposed.peak, row.published.peak);
			const smaller = Math.min(row.proposed.peak, row.published.peak);
			const split = smaller > 0 && smaller / larger <= seriesFloorShare;
			const axis = (top: number) => valueAxis([0, top], box, {
				along: 'y', ticks: chart.tick_density, number_format: chart.number_format
			}).domain;
			const readout = readoutOf({
				type: 'dateSeries', columns, notMeasured: 'Not available', resting: 'last',
				series: TYPE_STAGES.map((stage) => ({
					label: TYPE_STAGE_LABELS[stage], swatch: null, format: counts,
					values: row[stage].points.map(({ value }) => value ?? 'Not available')
				}))
			});
			const plots = stages.map((stage) => {
				const peak = split ? row[stage].peak : larger;
				return {
					stage, geometry: !mounted ? null : dateSeries([{
						label: TYPE_STAGE_LABELS[stage], token: measurement, points: row[stage].points
					}], {
						frame: box, stacked: true, padding: 0.25, density: chart.tick_density, valueTicks: chart.tick_density,
						markBarZeros: true, domain: axis(peak), number_format: chart.number_format,
						rule: { declined: 'Counts come from visual decisions and the final published edition, not model settings.' }
					})
				};
			});
			return { row, plots, readout, split };
		});
	});

	function coverage(reading: ChartTypeHistory['types'][number][typeof TYPE_STAGES[number]]) {
		if (reading.count === null) return 'Unavailable';
		const count = counts(reading.count);
		return reading.days === history.dates.length ? `${count} charts`
			: `${count} recorded in ${counts(reading.days)} of ${counts(history.dates.length)} UTC days`;
	}

	function inspect(type: string, stage: typeof stages[number], column: number | null) {
		if (column !== null) picked = { type, stage, column };
		else if (picked?.type === type && picked.stage === stage) picked = null;
	}
</script>

<section aria-labelledby="chart-type-counts">
	<h3 id="chart-type-counts">Charts by type and UTC day</h3>
	<p>Proposed and saved count decisions received by assembly. Published counts verified charts in the final edition. These are counts, not a conversion rate.</p>
	<p>Each row counts charts. A line at zero means none were recorded that day; a gap means the count is unavailable. Read the labelled axes rather than comparing bar heights across types.</p>
	{#if facets.length}
		<div class="auto-grid type-grid">
			{#each facets as { row, plots, readout, split } (row.type)}
				<section class="type" data-chart-type-history={row.type} use:observeWidth={(next) => measured = next}>
					<h4>{name(row.type)}</h4>
					{#if split}<p class="note">Different count scales keep the smaller series readable.</p>{/if}
					{#each plots as { stage, geometry } (stage)}
						<p class="stage"><strong>{TYPE_STAGE_LABELS[stage]}</strong> <span>{coverage(row[stage])}</span></p>
						<div style:min-block-size={`${height}px`}>
							{#if mounted}
								<DateSeries {geometry} {width} {height} {readout} empty={emptyState('missing', 'No counts available.')}
									name={`chart-types-${row.type}-${stage}`} label={`${name(row.type)} ${TYPE_STAGE_LABELS[stage]}: charts per UTC day`}
									readoutMaxShare={chart.readout_max_share} outlineBars={stage === 'proposed'} sharedReadout
									onInspect={(column) => inspect(row.type, stage, column)}
									onPick={(column) => inspect(row.type, stage, column)} />
							{/if}
						</div>
					{/each}
					<ChartReadout {readout} at={picked?.type === row.type ? picked.column : null}
						name={`chart-types-${row.type}`} maxShare={chart.readout_max_share} />
				</section>
			{/each}
		</div>
	{:else}
		<p class="note">No positive chart-type counts to draw in this window.</p>
	{/if}
	<noscript><p class="note">Daily chart-type bars need JavaScript. The recorded window counts remain below.</p></noscript>
	{#if inactive.length}
		<ul class="inactive">
			{#each inactive as row (row.type)}
				<li><strong>{name(row.type)}</strong>:
					{#each TYPE_STAGES as stage, at (stage)}{at ? '; ' : ''}{TYPE_STAGE_LABELS[stage]}: {coverage(row[stage])}{/each}
				</li>
			{/each}
		</ul>
	{/if}
</section>

<style>
	h3, h4 { margin: 0 0 var(--space-2); }
	h4 { text-transform: capitalize; }
	section > p { margin: 0 0 var(--space-2); }
	.type-grid { margin-block: var(--console-panel-gap); }
	.type { min-inline-size: 0; border-block-start: 1px solid var(--color-rule-strong); padding-block-start: var(--space-3); }
	.note, .stage, .inactive { color: var(--color-text-secondary); font-size: var(--console-small-size); line-height: var(--console-small-leading); }
	.stage { display: flex; flex-wrap: wrap; column-gap: var(--space-2); align-items: baseline; margin: var(--space-2) 0 0; }
	.stage strong { color: var(--color-text); }
	.inactive { margin: var(--space-3) 0 0; padding-inline-start: var(--space-5); }
</style>
