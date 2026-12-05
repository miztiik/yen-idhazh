<script lang="ts">
	/** Compare daily recorded proposals and published charts without joining their cohorts. */
	import { onMount } from 'svelte';
	import DateSeries from '$lib/charts/d3/DateSeries.svelte';
	import { dateSeries } from '$lib/charts/d3/dateSeries';
	import { valueAxis } from '$lib/charts/d3/axis';
	import { emptyState } from '$lib/charts/d3/empty';
	import EmptyState from '$lib/charts/d3/EmptyState.svelte';
	import { AXIS_LABEL_GAP_PX, MARGIN, chartWidth, labelWidth, observeWidth } from '$lib/charts/frame';
	import { useChartFrame } from '$lib/charts/label-context';
	import { readoutOf } from '$lib/charts/readout';
	import { PUBLISHED_TOKEN } from '$lib/charts/theme';
	import ChartReadout from '$lib/components/ChartReadout.svelte';
	import { longDate } from '$lib/format';
	import { formatNumber } from '$lib/number-format';
	import type { ChartConfig } from '$lib/server/config';
	import { TYPE_STAGES, TYPE_STAGE_LABELS, type ChartTypeHistory } from './chart-drawing';

	let { history, chart, seriesFloorShare }: { history: ChartTypeHistory; chart: ChartConfig; seriesFloorShare: number } = $props();
	const frame = useChartFrame(() => chart);
	const stages = ['proposed', 'published'] as const;
	const stageTokens = { proposed: '--chart-type-proposed', published: PUBLISHED_TOKEN } as const;
	const rule = { declined: 'Counts come from visual decisions and the final published edition, not model settings.' } as const;
	let mounted = $state(false);
	let picked = $state<{ type: string; plot: string; column: number } | null>(null);
	let measured = $state<Record<string, number>>({});
	onMount(() => { mounted = true; });
	const singleHeight = $derived(Math.round(chart.height_px * 0.65));
	const splitHeight = $derived(Math.round(chart.height_px / 2));
	const columns = $derived(history.dates.map((date) => `${longDate(date)} UTC`));
	const counts = (n: number) => formatNumber(n, chart.number_format, { exact: true });
	const name = (type: string) => type.replaceAll('_', ' ');
	const available = $derived(history.types.some((row) => row.proposed.days > 0 || row.published.days > 0));
	const facets = $derived.by(() => {
		if (!available) return [];
		const probe = frame(chart.width_px, singleHeight);
		const tickWidths = (peak: number, ticks: number) => valueAxis([0, Math.max(1, peak)], probe, {
			along: 'y', ticks, integer: true, number_format: chart.number_format
		}).ticks.map((tick) => labelWidth(tick.text, probe.labels));
		const widestLabel = Math.max(
			labelWidth(counts(1), probe.labels),
			...history.types.flatMap((row) => stages.flatMap((stage) => [
				...tickWidths(row[stage].peak, Math.min(chart.tick_density, 4)),
				...tickWidths(row[stage].peak, Math.min(chart.tick_density, 3))
			]))
		);
		const leftMargin = Math.max(MARGIN.left, Math.ceil(widestLabel + AXIS_LABEL_GAP_PX));
		return history.types.map((row) => {
			const width = chartWidth(measured[row.type] ?? null, chart.width_px);
			const active = TYPE_STAGES.some((stage) => row[stage].peak > 0);
			const larger = Math.max(row.proposed.peak, row.published.peak);
			const smaller = Math.min(row.proposed.peak, row.published.peak);
			const split = smaller > 0 && smaller / larger <= seriesFloorShare;
			const readout = readoutOf({
				type: 'dateSeries', columns, notMeasured: 'Not available', resting: 'last',
				series: [
					{
						label: TYPE_STAGE_LABELS.proposed,
						swatch: row.proposed.days > 0 ? `var(${stageTokens.proposed})` : null,
						swatchStyle: 'outline',
						format: counts,
						values: row.proposed.points.map(({ value }) => value ?? 'Not available')
					},
					{
						label: TYPE_STAGE_LABELS.saved,
						swatch: null,
						format: counts,
						values: row.saved.points.map(({ value }) => value ?? 'Not available')
					},
					{
						label: TYPE_STAGE_LABELS.published,
						swatch: row.published.days > 0 ? `var(${stageTokens.published})` : null,
						format: counts,
						values: row.published.points.map(({ value }) => value ?? 'Not available')
					}
				]
			});
			const box = frame(width, split ? splitHeight : singleHeight, { ...MARGIN, left: leftMargin });
			const overlaid = split || !mounted ? null : dateSeries([
				{ label: TYPE_STAGE_LABELS.proposed, token: stageTokens.proposed, outline: true, points: row.proposed.points },
				{ label: TYPE_STAGE_LABELS.published, token: stageTokens.published, points: row.published.points }
			], {
				frame: box, overlaid: true, integerTicks: true, markBarZeros: true,
				padding: 0.25, density: chart.tick_density, valueTicks: Math.min(chart.tick_density, 4),
				number_format: chart.number_format, rule
			});
			const plots = !split ? [] : stages.map((stage) => ({
				stage,
				geometry: !mounted ? null : dateSeries([{
					label: TYPE_STAGE_LABELS[stage], token: stageTokens[stage], outline: stage === 'proposed', points: row[stage].points
				}], {
					frame: box, stacked: true, integerTicks: true, markBarZeros: true,
					padding: 0.25, density: chart.tick_density, valueTicks: Math.min(chart.tick_density, 3),
					number_format: chart.number_format, rule
				})
			}));
			return { row, width, active, split, readout, overlaid, plots };
		});
	});

	function coverage(reading: ChartTypeHistory['types'][number][typeof TYPE_STAGES[number]]) {
		if (reading.count === null) return 'Unavailable';
		const count = counts(reading.count);
		return reading.days === history.dates.length ? `${count} charts`
			: `${count} recorded in ${counts(reading.days)} of ${counts(history.dates.length)} UTC days`;
	}

	function recordWidth(type: string, next: number) {
		const floored = Math.floor(next);
		if (floored > 0 && measured[type] !== floored) {
			measured = { ...measured, [type]: floored };
		}
	}

	function inspect(type: string, plot: string, column: number | null) {
		if (column !== null) picked = { type, plot, column };
		else if (picked?.type === type && picked.plot === plot) picked = null;
	}
</script>

<section aria-labelledby="chart-type-counts">
	<h3 id="chart-type-counts">Charts by type and UTC day</h3>
	<p>Proposed and saved count decisions received by assembly. Published counts verified charts in the final edition. These are counts, not a conversion rate.</p>
	<p>Each card overlays Proposed (outline) and Published (solid) counts on one scale, splitting into two rows when counts differ sharply. A baseline mark means zero recorded that day; a gap means the count is unavailable. Read the labelled axes rather than comparing bar heights across types.</p>
	{#if available}
		{#if history.dates.length > 1}
			<p class="note pointer-hint" data-chart-type-hint>Point at a day to read it. Left and Right step through them, Escape returns to the newest.</p>
			<p class="note tap-hint">Tap a day to read its counts.</p>
		{/if}
		<div class="auto-grid type-grid">
			{#each facets as { row, width, active, split, readout, overlaid, plots } (row.type)}
				<section class="type" class:quiet={!active} data-chart-type-history={row.type}
					data-chart-type-state={active ? 'active' : 'quiet'} data-chart-type-layout={split ? 'split' : 'overlaid'}>
					<h4>{name(row.type)}</h4>
					<p class="summary">
						<span><strong>{TYPE_STAGE_LABELS.proposed}:</strong> {coverage(row.proposed)}</span>
						<span><strong>{TYPE_STAGE_LABELS.published}:</strong> {coverage(row.published)}</span>
					</p>
					{#if split}<p class="note">Different count scales keep the smaller series readable.</p>{/if}
					<div class="plots" use:observeWidth={(next) => recordWidth(row.type, next)}>
						{#if split}
							{#each plots as { stage, geometry } (stage)}
								<p class="stage"><strong>{TYPE_STAGE_LABELS[stage]}</strong></p>
								<div style:min-block-size={`${splitHeight}px`}>
									{#if mounted}
										<DateSeries {geometry} {width} height={splitHeight} {readout} empty={emptyState('missing', 'No counts available.')}
											name={`chart-types-${row.type}-${stage}`} label={`${name(row.type)} ${TYPE_STAGE_LABELS[stage]}: charts per UTC day`}
											readoutMaxShare={chart.readout_max_share} sharedReadout
											onInspect={(column) => inspect(row.type, stage, column)}
											onPick={(column) => inspect(row.type, stage, column)} />
									{/if}
								</div>
							{/each}
						{:else}
							<div style:min-block-size={`${singleHeight}px`}>
								{#if mounted}
									<DateSeries geometry={overlaid} {width} height={singleHeight} {readout} empty={emptyState('missing', 'No counts available.')}
										name={`chart-types-${row.type}`} label={`${name(row.type)}: proposed and published charts per UTC day`}
										readoutMaxShare={chart.readout_max_share} sharedReadout
										onInspect={(column) => inspect(row.type, 'overlaid', column)}
										onPick={(column) => inspect(row.type, 'overlaid', column)} />
								{/if}
							</div>
						{/if}
					</div>
					<ChartReadout {readout} at={picked?.type === row.type ? picked.column : null}
						name={`chart-types-${row.type}`} maxShare={chart.readout_max_share} hint="" touchHint={false} />
				</section>
			{/each}
		</div>
		<noscript><p class="note">Daily chart-type bars need JavaScript. Window totals and the resting day reading stay in each card.</p></noscript>
	{:else}
		<div class="missing-window">
			<EmptyState drawing={emptyState('missing', 'Daily chart-type counts are unavailable in this window.')}
				width={chart.width_px} height={singleHeight} name="chart-types" label="Daily chart-type counts" />
		</div>
	{/if}
</section>

<style>
	h3, h4 { margin: 0 0 var(--space-2); }
	h4 { text-transform: capitalize; color: var(--color-text); font-weight: 600; }
	section > p { margin: 0 0 var(--space-2); }
	.type-grid { --auto-grid-min: 19rem; margin-block: var(--console-panel-gap); }
	.missing-window { margin-block: var(--console-panel-gap); }
	.type {
		min-inline-size: 0;
		box-sizing: border-box;
		border: 1px solid var(--color-rule-strong);
		border-radius: var(--console-panel-radius);
		background: var(--color-surface);
		padding: var(--space-3);
	}
	.type.quiet { border-color: var(--color-rule); }
	.type.quiet h4 { color: var(--color-text-secondary); font-weight: 500; }
	.plots { min-inline-size: 0; }
	.note, .summary, .stage { color: var(--color-text-secondary); font-size: var(--console-small-size); line-height: var(--console-small-leading); }
	.summary { display: flex; flex-wrap: wrap; column-gap: var(--space-3); row-gap: var(--space-1); margin: 0 0 var(--space-2); }
	.summary strong, .stage strong { color: var(--color-text); font-weight: 600; }
	.type.quiet .summary strong { color: var(--color-text-secondary); font-weight: 500; }
	.stage { margin: var(--space-2) 0 0; }
	.tap-hint { display: none; }
	@media (hover: none) and (pointer: coarse) {
		.pointer-hint { display: none; }
		.tap-hint { display: block; }
	}
</style>
