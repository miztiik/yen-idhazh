<script lang="ts">
	/** Chart one mix panel: each chart's headline, stacked bars and key. */
	import type { Snippet } from 'svelte';
	import { grouped } from '$lib/charts/series';
	import type { MovementPolarity } from '$lib/charts/theme';
	import ChartMethod from '$lib/components/ChartMethod.svelte';
	import CompactChartKey from '$lib/components/CompactChartKey.svelte';
	import HeadlineMetric from '$lib/components/HeadlineMetric.svelte';
	import Panel from '$lib/components/Panel.svelte';
	import SlidingGroove from '$lib/components/SlidingGroove.svelte';
	import HardwarePlot from '$lib/console/machine/HardwarePlot.svelte';
	import { HARDWARE_GRAINS, headlineNames } from '$lib/console/machine/hardware-slots';
	import { useConsoleUtcDay } from '$lib/console/window-slot';
	import type { MixView } from './mix-view.svelte';
	import { countStillGrowing, mixKey, mixSeries, percent, type SlotMix } from './slot-mix';

	let { id, title, help, charts, unplotted = [], polarity, view,
		empty = 'No published articles were recorded in this window.', footer = null }: {
		id: string; title: string; help: readonly string[]; charts: readonly SlotMix[];
		unplotted?: readonly { question: string; positions: number }[]; polarity: MovementPolarity;
		/** The read, grain and pin behind these charts. */
		view: MixView; empty?: string;
		/** What the panel adds under its charts. */
		footer?: Snippet | null;
	} = $props();
	const { slots, selection, grain, collapsed, onGrain, floor, state, loading, notes, chart, recorded } = $derived(view);

	const active = $derived(selection.active ?? -1);
	const count = (value: number) => grouped(value, chart.number_format);
	const blocks = $derived(charts.map((block) => ({ ...block, series: mixSeries(block, slots, floor, count) })));
	const when = $derived(grain === 'run' ? 'by run' : 'by UTC day');
	const utcDay = useConsoleUtcDay();
</script>

{#snippet grainChoice()}
	{#if collapsed}<span class="grain-note">Daily grain for this window</span>{/if}
	<SlidingGroove name="{id}-grain" ariaLabel="{title} grain" options={HARDWARE_GRAINS} value={grain}
		disabled={collapsed} onChange={onGrain} />
{/snippet}

<Panel {id} {title} heading="h3" question="what happened" wide {help} {state} {loading} partialNotes={notes}
	reserved={{ width: chart.width_px, height: chart.height_px, record: true }}
	actions={view.dayOnly ? null : grainChoice}>
	{#if recorded && charts.length > 0}
		<div class="blocks">
			{#each blocks as block (block.id)}
				{@const subject = block.title ?? title}
				{@const key = mixKey(block, active, floor, count)}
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
						index={active} emptyText={block.headline.unit === 'share' && block.totals[active] > 0 ? 'Too few' : 'Not recorded'}
						formatValue={block.headline.unit === 'share' ? percent : count} {polarity}
						incomparable={countStillGrowing(block.headline, grain, slots[active]?.date, utcDay()) ? 'So far' : null}
						pinnedDay={selection.heldDay} pinnedLabel={selection.heldLabel} onClearPin={selection.clear} />
					<HardwarePlot name={block.id} label="{subject}, {when}" {chart} {slots} {selection} series={block.series}
						stacked stackOrder={block.stackOrder} markBarZeros={false}
						domain={block.measure === 'share' ? [0, 100] : block.ceiling === undefined ? undefined : [0, block.ceiling]}
						integerTicks={block.measure === 'count'} />
					<CompactChartKey {subject} groups={key.groups} note={key.note} />
				</div>
			{/each}
		</div>
	{:else if unplotted.length === 0}
		<p>{empty}</p>
	{/if}
	{#if unplotted.length > 0}
		<p class="unplotted">Not charted, because too few articles took a position in this window: {unplotted
			.map(({ question, positions }) => `${question} (${count(positions)})`).join('; ')}.</p>
	{/if}
	{@render footer?.()}
</Panel>

<style>
	.grain-note { color: var(--color-text-tertiary); font-size: var(--text-sm); }
	.blocks { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(22rem, 100%), 1fr)); gap: var(--space-4); }
	.blocks > div { min-inline-size: 0; }
	h4 { margin: 0; }
	.headline-label { margin: 0; color: var(--color-text-secondary); font-size: var(--text-sm); }
	.unplotted { margin-block: var(--space-2) 0; color: var(--color-text-secondary); font-size: var(--text-sm); }
</style>
