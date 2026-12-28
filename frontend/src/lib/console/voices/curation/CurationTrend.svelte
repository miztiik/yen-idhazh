<script lang="ts">
	/** Draw curation counts with the shared Hardware selection, plot and readout. */
	import type { Snippet } from 'svelte';
	import { lockReadoutHeight } from '$lib/charts/lock-readout-height';
	import { grouped } from '$lib/charts/series';
	import type { ReadoutLine } from '$lib/charts/readout';
	import type { MovementPolarity } from '$lib/charts/theme';
	import CompactChartKey from '$lib/components/CompactChartKey.svelte';
	import HeadlineMetric from '$lib/components/HeadlineMetric.svelte';
	import Panel from '$lib/components/Panel.svelte';
	import PinChip from '$lib/components/PinChip.svelte';
	import HardwarePlot, { linePlotReserve } from '$lib/console/machine/HardwarePlot.svelte';
	import { headlineNames, type HardwareSlot } from '$lib/console/machine/hardware-slots';
	import { useHardwareSelection } from '$lib/console/machine/hardware-selection.svelte';
	import { useConsoleUtcDay } from '$lib/console/window-slot';
	import type { ChartConfig } from '$lib/server/config';
	import { stateOf, type Answer } from '../record';
	import type { CurationGrain } from './curation-grain.svelte';
	import CurationGrainControl from './CurationGrainControl.svelte';
	import { trendKey, trendSeries, type TrendPart } from './trend';

	let { id, title, help, answer, notes, slots, parts, chart, grain, anchor, empty, note, actions = null, footer = null,
		stacked = true, log = false, valueFormat, headlines = [], facts = [], detail = [] }: {
		id: string; title: string; help: readonly string[]; answer: Answer; notes: readonly string[];
		slots: readonly HardwareSlot[]; parts: readonly TrendPart[]; chart: ChartConfig;
		anchor?: string; empty?: string; note?: string;
		grain?: CurationGrain; actions?: Snippet | null; footer?: Snippet<[number | null]> | null;
		stacked?: boolean; log?: boolean; valueFormat?: (value: number) => string;
		headlines?: readonly { label: string; values: readonly (number | null)[]; polarity: MovementPolarity }[];
		facts?: readonly (readonly Omit<ReadoutLine, 'swatch'>[])[];
		/** Further detail belongs in the floating readout, not the standing key. */
		detail?: readonly (readonly Omit<ReadoutLine, 'swatch'>[])[];
	} = $props();
	const count = (value: number) => grouped(value, chart.number_format);
	const selection = useHardwareSelection(() => slots, (index) => parts.some((part) => part.values[index] != null));
	const active = $derived(selection.active ?? -1);
	const label = $derived(headlineNames(slots, active).label);
	const today = useConsoleUtcDay();
	const openDay = $derived(slots[active]?.runId === null && slots[active].date === today());
	const series = $derived(trendSeries(slots, parts, valueFormat));
	const events: ReadoutLine[][] = $derived(slots.map((_, index) => [...facts[index] ?? [], ...detail[index] ?? []]
		.map((line) => ({ ...line, swatch: null }))));
	const reserved = $derived(stacked ? { width: chart.width_px, height: chart.height_px, record: true } : linePlotReserve(chart));
</script>

{#snippet timelineControl()}
	{#if grain}<CurationGrainControl {id} {title} {grain} />{/if}
{/snippet}
<Panel {id} {anchor} {title} {note} heading="h3" question="what happened" wide {help} state={stateOf(answer)} partialNotes={notes}
	actions={grain ? timelineControl : actions} actionsOnTitle {reserved}>
	{#if headlines.length > 0 && active >= 0}
		<div class="headlines" style:--headline-count={headlines.length}>
			{#each headlines as metric (metric.label)}
				<div>
					<p>{metric.label}</p>
					<HeadlineMetric index={active} polarity={metric.polarity} formatValue={count} showComparison={false}
						incomparable={openDay ? 'So far' : null}
						formatDelta={(value) => `${value > 0 ? '+' : ''}${count(value)}`}
						series={slots.map((slot, index) => ({ day: slot.date, value: metric.values[index] ?? null, ...headlineNames(slots, index) }))} />
				</div>
			{/each}
		</div>
	{/if}
	<HardwarePlot name={id} label={title} {chart} {slots} {series} {selection} {stacked} {log} {valueFormat} {empty}
		integerTicks={valueFormat === undefined} markBarZeros={false} stackOrder="series" {events} />
	{#if active >= 0}
		<div use:lockReadoutHeight>
			<CompactChartKey subject={label} groups={[[...trendKey(parts, active, valueFormat ?? count),
				...(facts[active] ?? []).map((line) => ({ ...line, swatch: null }))]]}>
				{#snippet context()}
					{#if selection.heldDay}<PinChip label={selection.heldLabel ?? selection.heldDay} onClear={selection.clear} />
					{:else}{label}{/if}
				{/snippet}
			</CompactChartKey>
		</div>
	{/if}
	{@render footer?.(selection.picked)}
</Panel>

<style>
	.headlines { display: grid; grid-template-columns: repeat(var(--headline-count), minmax(0, 1fr)); gap: var(--space-2); }
	.headlines p { margin: 0; color: var(--color-text-secondary); font-size: var(--console-small-size); }
</style>
