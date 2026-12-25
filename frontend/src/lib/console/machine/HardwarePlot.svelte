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
	import { useChartFrame } from '$lib/charts/label-context';
	import type { ReadoutLine } from '$lib/charts/readout';
	import { shortDate } from '$lib/format';
	import type { HardwareSelection } from './hardware-selection.svelte';
	import type { HardwareSlot } from './hardware-slots';

	const noSettingsRule = { declined: 'This reading does not use a model settings baseline.' };
	let {
		name, label, chart, slots, series, selection, events, marks, overlay, top, names, valueFormat, domain, floor, extent, guides, rule = noSettingsRule,
		stacked = false, overlaid = false, integerTicks = false, zero = true, log = false, omitMissing = false,
		markPickedPoints = false, empty = 'Nothing recorded for this comparison.'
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
	} = $props();
	const frame = useChartFrame(() => chart);
	const heights = lineHeights();
	const phone = new MediaQuery('max-width: 639px');
	let measured = $state<number | null>(null);
	// Line plots get a taller box than bars so small differences stay readable.
	const height = $derived(stacked || overlaid ? chart.height_px
		: phone.current ? heights.line_plot_height_phone_px : heights.line_plot_height_px);
	const box = $derived(frame(chartWidth(measured, chart.width_px), height));
	const geometry = $derived(dateSeries(series, {
		frame: box, density: chart.tick_density, valueTicks: chart.tick_density, padding: 0.2,
		number_format: chart.number_format, rule, rules: guides, domain, minimumCeiling: floor,
		stacked, overlaid, stackOrder: 'descending', markBarZeros: stacked, integerTicks, zero, valueFormat,
		logZeroLane: log, logTightTop: log, logExtent: log ? extent : undefined, extent: log ? undefined : extent, names
	}));
	const readout = $derived(geometry === null ? null : {
		...geometry.readout,
		omitMissing,
		columns: slots.map((slot, index) => names !== undefined ? `${names[index]} / ${shortDate(slot.date)} UTC`
			: `${shortDate(slot.date)} UTC${slot.runId === null ? '' : ` / ${slot.runId}`}`),
		...(events === undefined ? {} : { events: geometry.readout.events.map((base, index) => [...base, ...(events[index] ?? [])]) })
	});
</script>

<div class="hardware-plot" use:observeWidth={(width) => measured = width}>
	<DateSeries {geometry} {readout} empty={emptyState('quiet', empty)} {name} {label}
		width={box.width} height={box.height} readoutMaxShare={chart.readout_max_share}
		picked={selection.picked} held={selection.held} inspected={selection.inspected} tintPicked
		sharedReadout markInspectedPoints {markPickedPoints} footnote={false} plotMarks={marks} plotOverlay={overlay}
		plotTop={top}
		onInspect={selection.inspect} onPick={selection.pin} onClear={selection.clear} />
</div>

<style>
	.hardware-plot { min-inline-size: 0; }
</style>
