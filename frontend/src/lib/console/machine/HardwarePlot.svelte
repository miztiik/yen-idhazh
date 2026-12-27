<script module lang="ts">
	import type { ChartConfig } from '$lib/server/config';
	import { routeKnobs } from '../route-console';

	const lineHeights = () => routeKnobs('machine', ['line_plot_height_px', 'line_plot_height_phone_px']);

	/** The room a line-plot panel holds while it loads; bars hold the shared chart height. */
	export function linePlotReserve(chart: ChartConfig) {
		const { line_plot_height_px: height, line_plot_height_phone_px: phoneHeight } = lineHeights();
		return { width: chart.width_px, height, phoneHeight, record: true };
	}
</script>

<script lang="ts">
	/** Draw Hardware slots with the same responsive axis, keyboard and hover mechanics as the Console. */
	import type { Snippet } from 'svelte';
	import { MediaQuery } from 'svelte/reactivity';
	import DateSeries from '$lib/charts/d3/DateSeries.svelte';
	import { dateSeries, type SeriesGeometry, type SeriesInput } from '$lib/charts/d3/dateSeries';
	import { emptyState } from '$lib/charts/d3/empty';
	import type { ModelRule } from '$lib/charts/d3/model-rule';
	import { chartWidth, observeWidth } from '$lib/charts/frame';
	import { CHART_PIN_TOP } from '$lib/charts/pin-layout';
	import { useChartFrame } from '$lib/charts/label-context';
	import type { ReadoutLine } from '$lib/charts/readout';
	import { shortDate } from '$lib/format';
	import type { HardwareSelection } from './hardware-selection.svelte';
	import { headlineNames, type HardwareSlot } from './hardware-slots';
	import { slotWindow } from './slot-window';

	const noSettingsRule = { declined: 'This reading does not use a model settings baseline.' };
	let {
		name, label, chart, slots, series, selection, events, marks, overlay, top, names, valueFormat, domain, floor, extent, guides, rule = noSettingsRule,
		stacked = false, overlaid = false, integerTicks = false, zero = true, log = false, omitMissing = false,
		markPickedPoints = false, fitCandles = false, stackOrder = 'descending', markBarZeros, showDateAxis = true,
		empty = 'Nothing recorded for this comparison.'
	}: {
		name: string; label: string; chart: ChartConfig; slots: readonly HardwareSlot[];
		series: readonly SeriesInput[]; selection: HardwareSelection;
		events?: readonly (readonly ReadoutLine[])[];
		marks?: Snippet<[SeriesGeometry]>;
		/** Marks drawn over the bars rather than behind them. */
		overlay?: Snippet<[SeriesGeometry]>;
		/** Marks drawn over the lines and dots. */
		top?: Snippet<[SeriesGeometry]>;
		/** What the axis and readout call each slot instead of its date. */
		names?: readonly string[];
		valueFormat?: (value: number) => string; domain?: [number, number]; floor?: number; extent?: readonly number[];
		guides?: readonly { at: number; label: string }[];
		rule?: ModelRule; stacked?: boolean; overlaid?: boolean; integerTicks?: boolean; zero?: boolean; log?: boolean;
		omitMissing?: boolean; markPickedPoints?: boolean; empty?: string;
		/** Draw only the newest runs that keep each candle wide enough to read. */
		fitCandles?: boolean;
		/** 'series' keeps the declared order from the bottom up; 'descending' puts the largest part at the bottom. */
		stackOrder?: 'series' | 'descending';
		/** A zero part of a stack is marked unless the caller says not to. */
		markBarZeros?: boolean;
		showDateAxis?: boolean;
	} = $props();
	const frame = useChartFrame(() => chart);
	const heights = lineHeights();
	const { candle_min_slot_px: minSlot } = routeKnobs('machine', ['candle_min_slot_px']);
	const phone = new MediaQuery('max-width: 639px');
	let measured = $state<number | null>(null);
	// Line plots get a taller box than bars so small differences stay readable.
	const height = $derived(stacked || overlaid ? chart.height_px
		: phone.current ? heights.line_plot_height_phone_px : heights.line_plot_height_px);
	const box = $derived(frame(chartWidth(measured, chart.width_px), height, CHART_PIN_TOP));
	// A day chart keeps every day in the range; only run slots are windowed.
	const shown = $derived(fitCandles && slots[0]?.runId != null
		? slotWindow(slots.length, box.innerWidth, minSlot, selection.held)
		: { start: 0, end: slots.length });
	const shownSlots = $derived(slots.slice(shown.start, shown.end));
	const shownSeries = $derived.by(() => {
		if (shownSlots.length === slots.length) return series;
		const keys = new Set(shownSlots.map((slot) => slot.key));
		return series.map((entry) => ({ ...entry, points: entry.points.filter((point) => keys.has(point.key ?? point.date)) }));
	});
	const local = (index: number | null) => index === null || index < shown.start || index >= shown.end ? null : index - shown.start;
	const geometry = $derived(dateSeries(shownSeries, {
		frame: box, density: chart.tick_density, valueTicks: chart.tick_density, padding: 0.2,
		number_format: chart.number_format, rule, rules: guides, domain, minimumCeiling: floor,
		stacked, overlaid, stackOrder, markBarZeros, integerTicks, zero, valueFormat,
		logZeroLane: log, logTightTop: log, logExtent: log ? extent : undefined, extent: log ? undefined : extent,
		names: names?.slice(shown.start, shown.end)
	}));
	const readout = $derived(geometry === null ? null : {
		...geometry.readout,
		omitMissing,
		columns: shownSlots.map((slot, index) => names !== undefined ? `${names[shown.start + index]} / ${shortDate(slot.date)} UTC`
			: headlineNames(slots, shown.start + index).label),
		...(events === undefined ? {} : { events: geometry.readout.events.map((base, index) => [...base, ...(events[shown.start + index] ?? [])]) })
	});
</script>

<div class="hardware-plot" use:observeWidth={(width) => measured = width}>
	<DateSeries {geometry} {readout} empty={emptyState('quiet', empty)} {name} {label}
		width={box.width} height={box.height} readoutMaxShare={chart.readout_max_share}
		picked={local(selection.picked)} held={local(selection.held)} inspected={local(selection.inspected)} tintPicked
		sharedReadout {showDateAxis} markInspectedPoints {markPickedPoints} footnote={false} plotMarks={marks} plotOverlay={overlay}
		plotTop={top}
		onInspect={(index) => selection.inspect(index === null ? null : index + shown.start)}
		onPick={(index) => selection.pin(index + shown.start)} onClear={selection.clear} />
</div>

<style>
	/* A grey dashed settings line keeps the chart's own marks the only strong colour. */
	.hardware-plot { min-inline-size: 0; --chart-change: var(--color-text-tertiary); }
	.hardware-plot :global(svg [data-model-rule-kind='settings']) { stroke-dasharray: 3 3; stroke-linecap: butt; }
</style>
