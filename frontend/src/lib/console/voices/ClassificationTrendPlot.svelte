<script lang="ts" generics="S extends TrendSlot">
	/** Draw one classification trend with shared hover and pin across sibling charts. */
	import { dateSeries } from '$lib/charts/d3/dateSeries';
	import DateSeries from '$lib/charts/d3/DateSeries.svelte';
	import CompactChartKey from '$lib/components/CompactChartKey.svelte';
	import { emptyState } from '$lib/charts/d3/empty';
	import { MARGIN, chartWidth, observeWidth } from '$lib/charts/frame';
	import { useChartFrame } from '$lib/charts/label-context';
	import { LEGACY_MODEL_RULE } from '$lib/charts/d3/model-rule';
	import { consoleKnobs } from '$lib/console/route-console';
	import type { DaySelection } from '$lib/console/sync-day-selection.svelte';
	import type { DailySeriesPoint } from '$lib/console/compute-day-delta';
	import HeadlineMetric from '$lib/components/HeadlineMetric.svelte';
	import type { ChartConfig } from '$lib/server/config';
	import type { TrendDefinition, TrendSlot } from './classification-series';
	import ClassificationSingleBar from './ClassificationSingleBar.svelte';

	let {
		definition,
		slots,
		selection,
		chart,
		height,
		head
	}: {
		definition: TrendDefinition;
		slots: readonly S[];
		selection: DaySelection<S>;
		chart: ChartConfig;
		/** The height of one chart in this plot, in pixels. */
		height: number;
		/** The share the bars cover on each UTC day; with it the chart opens with that share and its change since the day before. */
		head?: readonly DailySeriesPoint[];
	} = $props();

	let measuredWidth = $state<number | null>(null);
	const width = $derived(chartWidth(measuredWidth, consoleKnobs().chart_width));
	const frame = useChartFrame(() => chart);
	const geometry = $derived(definition.mode === 'bars' ? null : dateSeries(definition.series, {
		frame: frame(width, height, MARGIN),
		density: chart.tick_density,
		valueTicks: 2,
		padding: 0.24,
		rule: LEGACY_MODEL_RULE,
		stacked: definition.mode === 'stacked',
		stackOrder: definition.stackOrder,
		stackTies: 'series',
		domain: definition.mode === 'stacked' && definition.scale !== 'count' ? [0, 100] : undefined,
		integerTicks: definition.scale === 'count',
		number_format: chart.number_format
	}));
	const tagCeiling = $derived(Math.max(1, ...definition.series.flatMap((series) =>
		series.points.map((point) => point.value ?? 0))));
	const indexFor = (slot: S | null) => {
		if (slot === null || geometry === null) return null;
		const key = slot.key;
		const index = geometry.keys?.indexOf(key) ?? geometry.dates.indexOf(slot.day);
		return index === -1 ? null : index;
	};
	const hoveredIndex = $derived(indexFor(selection.hovered));
	const pinnedIndex = $derived(indexFor(selection.pinned));
	const activeSlot = $derived(slots.find((slot) => slot.key === selection.active?.key) ?? slots.at(-1) ?? null);
	const activeIndex = $derived(hoveredIndex ?? pinnedIndex ?? geometry?.readout.resting ?? 0);
	const key = $derived((geometry?.readout.series ?? []).map(({ label, swatch, values }) => {
		if (definition.scale !== 'count' || activeSlot === null || activeSlot.total === 0) {
			return { label, swatch, value: values[activeIndex] ?? 'Not recorded' };
		}
		const count = definition.series.find((entry) => entry.label === label)?.points[activeIndex]?.value ?? 0;
		return { label, swatch, value: `${count} (${(count / activeSlot.total * 100).toFixed(1)}%)` };
	}));
	const stance = $derived(definition.id.startsWith('stance-'));
	const excludedEntry = $derived(
		activeSlot === null ? null : definition.excluded?.find((entry) => entry.key === activeSlot.key) ?? null
	);
	const headIndex = $derived.by(() => {
		const found = head?.findIndex((point) => point.day === activeSlot?.day) ?? -1;
		return found === -1 ? (head?.length ?? 1) - 1 : found;
	});
	// What the bars leave out is a legend row of its own, never a bar segment.
	const excludedLine = $derived(excludedEntry === null || activeSlot === null ? [] : [{
		label: definition.excludedLabel ?? 'Left out',
		swatch: 'var(--color-text-tertiary)',
		mark: 'outline' as const,
		value: `${(excludedEntry.share * 100).toFixed(1)}% (${excludedEntry.count} of ${activeSlot.total})`
	}]);
</script>

<div class="trend-plot" data-classification-plot={definition.id} use:observeWidth={(next) => (measuredWidth = next)}>
	{#if head !== undefined && head.length > 0 && definition.headLabel !== undefined}
		<div class="head" data-classification-head={definition.id}>
			<span class="head-label">{definition.headLabel}</span>
			<HeadlineMetric series={head} index={headIndex} polarity={definition.headPolarity ?? 'no-agreed-direction'}
				formatValue={(value) => `${value.toFixed(1)}%`} />
		</div>
	{/if}
	{#if definition.mode === 'bars'}
		{#if definition.series.length === 0}
			<p class="bar-empty">{slots.length > 0
				? 'No tag was assigned to an article in this published window.'
				: 'No published articles are available for this window.'}</p>
		{:else}
			<div class="tag-bars">
				{#each definition.series as series (series.label)}
					<ClassificationSingleBar {series} {slots} {selection} {chart} {height} ceiling={tagCeiling} />
				{/each}
			</div>
		{/if}
	{:else}
		<DateSeries
			{geometry}
			empty={emptyState('quiet', stance
				? 'No articles took a position on this axis in the selected window.'
				: `No ${definition.label.toLowerCase()} to plot in this window.`)}
			name={`voices-${definition.id}`}
			label={`${definition.label} by UTC ${slots.some((slot) => slot.run !== null) ? 'run' : 'day'}. ${definition.note}`}
			{width}
			{height}
			readout={geometry === null ? null : { ...geometry.readout, columns: slots.map((slot) => slot.label) }}
			readoutMaxShare={chart.readout_max_share}
			inspected={hoveredIndex}
			picked={pinnedIndex}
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
		{#if key.length > 0 || excludedLine.length > 0}
			<CompactChartKey groups={[key, excludedLine]} subject={activeSlot?.label ?? definition.label} showSubject />
		{/if}
	{/if}
</div>

<style>
	.trend-plot { display: grid; min-inline-size: 0; gap: var(--space-2); }
	.head { display: grid; gap: var(--space-1); }
	.head-label { color: var(--color-text-secondary); font-size: var(--text-sm); }
	.tag-bars { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--space-3); }
	.bar-empty {
		margin: 0;
		min-block-size: 8rem;
		display: grid;
		place-items: center;
		border: 1px dashed var(--color-rule-strong);
		border-radius: var(--radius-md);
		color: var(--color-text-secondary);
		text-align: center;
		font-size: var(--text-sm);
	}
	@media (max-width: 639px) {
		.tag-bars { grid-template-columns: 1fr; }
	}
</style>
