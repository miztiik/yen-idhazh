<script lang="ts" generics="S extends TrendSlot">
	/** Draw one top tag as a compact bar timeline over UTC time. */
	import DateSeries from '$lib/charts/d3/DateSeries.svelte';
	import { dateSeries } from '$lib/charts/d3/dateSeries';
	import { LEGACY_MODEL_RULE } from '$lib/charts/d3/model-rule';
	import { emptyState } from '$lib/charts/d3/empty';
	import { MARGIN, chartWidth, observeWidth } from '$lib/charts/frame';
	import { useChartFrame } from '$lib/charts/label-context';
	import type { SeriesInput } from '$lib/charts/d3/dateSeries';
	import type { DaySelection } from '$lib/console/sync-day-selection.svelte';
	import type { ChartConfig } from '$lib/server/config';
	import { consoleKnobs } from '$lib/console/route-console';
	import type { TrendSlot } from './classification-series';

	let {
		series,
		slots,
		selection,
		chart,
		ceiling,
		height
	}: {
		series: SeriesInput;
		slots: readonly S[];
		selection: DaySelection<S>;
		chart: ChartConfig;
		ceiling: number;
		height: number;
	} = $props();

	let measured = $state<number | null>(null);
	const width = $derived(chartWidth(measured, consoleKnobs().chart_width));
	const frame = useChartFrame(() => chart);
	const geometry = $derived(dateSeries([series], {
		frame: frame(width, height, MARGIN),
		density: chart.tick_density,
		valueTicks: 2,
		padding: 0.25,
		rule: LEGACY_MODEL_RULE,
		overlaid: true,
		domain: [0, ceiling],
		number_format: chart.number_format
	}));
	const indexFor = (slot: S | null) => {
		if (slot === null || geometry === null) return null;
		const index = geometry.keys?.indexOf(slot.key) ?? geometry.dates.indexOf(slot.day);
		return index === -1 ? null : index;
	};
	const activeIndex = $derived(indexFor(selection.active) ?? geometry?.readout.resting ?? 0);
</script>

<section class="tag-bar" aria-label={`${series.label} over time`} use:observeWidth={(next) => (measured = next)}>
	<h5>{series.label} <span>{geometry?.readout.series[0]?.values[activeIndex] ?? 'Not recorded'}</span></h5>
	<DateSeries
		{geometry}
		empty={emptyState('quiet', `No ${series.label} tag was recorded.`)}
		name={`voices-tag-${series.label}`}
		label={`${series.label} share of articles by UTC time`}
		{width}
		{height}
		readout={geometry === null ? null : { ...geometry.readout, columns: slots.map((slot) => slot.label) }}
		readoutMaxShare={chart.readout_max_share}
		inspected={indexFor(selection.hovered)}
		picked={indexFor(selection.pinned)}
		sharedReadout
		tintPicked
		pinBadge
		onInspect={(column) => selection.hover(column === null ? null : slots[column] ?? null)}
		onPick={(column) => {
			const slot = slots[column];
			if (slot !== undefined) selection.pin(slot);
		}}
		onClear={() => selection.clear()}
	/>
</section>

<style>
	.tag-bar { min-inline-size: 0; padding-block-start: var(--space-2); border-block-start: 1px solid var(--color-rule); }
	h5 { margin: 0; color: var(--color-text); font-size: var(--text-sm); font-weight: 500; }
	h5 span { color: var(--color-text-secondary); font-variant-numeric: tabular-nums; }
</style>
