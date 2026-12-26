<script lang="ts">
	/** Chart one family of classifier labels: each chart's headline share, stacked bars and key. */
	import { grouped } from '$lib/charts/series';
	import type { MovementPolarity } from '$lib/charts/theme';
	import ChartMethod from '$lib/components/ChartMethod.svelte';
	import CompactChartKey from '$lib/components/CompactChartKey.svelte';
	import HeadlineMetric from '$lib/components/HeadlineMetric.svelte';
	import Panel from '$lib/components/Panel.svelte';
	import SlidingGroove from '$lib/components/SlidingGroove.svelte';
	import HardwarePlot from '$lib/console/machine/HardwarePlot.svelte';
	import type { HardwareSelection } from '$lib/console/machine/hardware-selection.svelte';
	import { HARDWARE_GRAINS, headlineNames, type HardwareGrain, type SlotRows } from '$lib/console/machine/hardware-slots';
	import type { Row } from '$lib/data/slice-shapes';
	import type { ChartConfig } from '$lib/server/config';
	import { classKey, classSeries, percent, type ClassChart } from './classification';
	import { stateOf, type Answer } from './record';

	let { id, title, help, charts, unplotted = [], polarity, view }: {
		id: string; title: string; help: readonly string[]; charts: readonly ClassChart[];
		unplotted?: readonly { question: string; positions: number }[]; polarity: MovementPolarity;
		/** The one read, grain and pin that every panel on the tab shares. */
		view: {
			slots: readonly SlotRows<Row>[]; selection: HardwareSelection; grain: HardwareGrain;
			collapsed: boolean; onGrain: (grain: HardwareGrain) => void; floor: number;
			answer: Answer; notes: readonly string[]; chart: ChartConfig;
		};
	} = $props();
	const { slots, selection, grain, collapsed, onGrain, floor, answer, notes, chart } = $derived(view);

	const active = $derived(selection.active ?? -1);
	const count = (value: number) => grouped(value, chart.number_format);
	const blocks = $derived(charts.map((block) => ({ ...block, series: classSeries(block, slots, floor, count) })));
	const when = $derived(grain === 'run' ? 'by run' : 'by UTC day');
</script>

<Panel {id} {title} heading="h3" question="what happened" wide {help} state={stateOf(answer)} partialNotes={notes}
	reserved={{ width: chart.width_px, height: chart.height_px, record: true }}>
	{#snippet actions()}
		{#if collapsed}<span class="grain-note">Daily grain for this window</span>{/if}
		<SlidingGroove name="{id}-grain" ariaLabel="{title} grain" options={HARDWARE_GRAINS} value={grain}
			disabled={collapsed} onChange={onGrain} />
	{/snippet}
	{#if slots.some((slot) => slot.rows.length > 0)}
		<div class="blocks">
			{#each blocks as block (block.id)}
				{@const subject = block.title ?? title}
				{@const key = classKey(block, active, floor, count)}
				<div>
					{#if block.title !== null}
						<h4>
							<ChartMethod label={`About ${block.title}`} text={block.title}>
								{#snippet children()}{#each block.about as line (line)}<p>{line}</p>{/each}{/snippet}
							</ChartMethod>
						</h4>
					{/if}
					<p class="headline-label">{block.headline.label}</p>
					<HeadlineMetric
						series={slots.map((slot, index) => ({ day: slot.date, value: block.headline.values[index], ...headlineNames(slots, index) }))}
						index={active} emptyText="Too few" formatValue={percent} {polarity}
						pinnedDay={selection.heldDay} pinnedLabel={selection.heldLabel} onClearPin={selection.clear} />
					<HardwarePlot name={block.id} label="{subject}, {when}" {chart} {slots} {selection} series={block.series}
						stacked stackOrder={block.stackOrder} markBarZeros={false} domain={[0, 100]} />
					<CompactChartKey {subject} groups={key.groups} note={key.note} />
				</div>
			{/each}
		</div>
	{:else}
		<p>No published articles were recorded in this window.</p>
	{/if}
	{#if unplotted.length > 0}
		<p class="unplotted">Not charted, because too few articles took a position in this window: {unplotted
			.map(({ question, positions }) => `${question} (${count(positions)})`).join('; ')}.</p>
	{/if}
</Panel>

<style>
	.grain-note { color: var(--color-text-tertiary); font-size: var(--text-sm); }
	.blocks { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(22rem, 100%), 1fr)); gap: var(--space-4); }
	.blocks > div { min-inline-size: 0; }
	h4 { margin: 0; }
	.headline-label { margin: 0; color: var(--color-text-secondary); font-size: var(--text-sm); }
	.unplotted { margin-block: var(--space-2) 0; color: var(--color-text-secondary); font-size: var(--text-sm); }
</style>
