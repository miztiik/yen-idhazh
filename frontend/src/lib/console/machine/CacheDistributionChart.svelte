<script lang="ts">
	/** Compare the distribution across calls with the share of all measured prompt tokens served from cache. */
	import HeadlineMetric from '$lib/components/HeadlineMetric.svelte';
	import CompactChartKey from '$lib/components/CompactChartKey.svelte';
	import type { SeriesInput } from '$lib/charts/d3/dateSeries';
	import type { ModelRule } from '$lib/charts/d3/model-rule';
	import type { ChartToken, MovementPolarity } from '$lib/charts/theme';
	import type { ChartConfig } from '$lib/server/config';
	import { formatNumber } from '$lib/number-format';
	import HardwarePlot from './HardwarePlot.svelte';
	import CandleMarks from './CandleMarks.svelte';
	import type { HardwareSlot } from './hardware-slots';
	import type { HardwareSelection } from './hardware-selection.svelte';
	import type { cacheDistribution } from './prompt-distributions';

	let { kind, title, chart, slots, selection, readings, token, rule, polarity }: {
		kind: string; title: string; chart: ChartConfig; slots: readonly HardwareSlot[];
		selection: HardwareSelection; readings: readonly ReturnType<typeof cacheDistribution>[];
		token: ChartToken; rule: ModelRule; polarity: MovementPolarity;
	} = $props();
	const pct = (value: number) => `${formatNumber(value, chart.number_format, { si: false })}%`;
	const count = (value: number) => formatNumber(value, chart.number_format, { exact: true });
	const active = $derived(selection.active ?? -1);
	const reading = $derived(readings[active]);
	const series = $derived<SeriesInput[]>([{
		label: 'Pooled cached share', token, lineStyle: 'points', marker: 'none',
		points: slots.map((slot, index) => ({ date: slot.date, key: slot.key, value: readings[index]?.pooled ?? null }))
	}]);
	const movement = $derived(slots.map((slot, index) => ({ day: slot.date, value: readings[index]?.pooled ?? null })));
	const columns = $derived(readings.map((entry) => entry === null ? [] : [entry]));
	const facts = $derived(readings.map((entry) => entry === null ? [] : [
		{ label: 'Calls', value: count(entry.calls), swatch: null },
		{ label: 'Cached / prompt tokens', value: `${count(entry.cached)} / ${count(entry.input)}`, swatch: null },
		{ label: 'Min, P25, median, P75, max', value: [entry.values.min, entry.values.low, entry.values.mid, entry.values.high, entry.values.max]
			.map(pct).join(' / '), swatch: `var(${token})` }
	]));
</script>

<section>
	<h4>{title}</h4>
	<HeadlineMetric series={movement} index={active} {polarity}
		pinnedDay={selection.heldDay} pinnedLabel={selection.heldLabel} onClearPin={selection.clear}
		formatValue={(n) => `${pct(n)} cached`} emptyText="Not recorded" />
	<HardwarePlot name="cache-{kind}" label="{title} cached-share distribution" {chart} {slots} {series} {selection}
		domain={[0, 100]} valueFormat={pct} {rule} events={facts} empty="No paired prompt-cache counts.">
		{#snippet marks(geometry)}
			<CandleMarks {geometry} {columns} {token} />
		{/snippet}
	</HardwarePlot>
	{#if reading}
		<div class="pooled" style:--cache-ink={`var(${token})`}>
			<span>Cached tokens / prompt tokens <strong>{count(reading.cached)} / {count(reading.input)}</strong></span>
			<div class="track" role="meter" aria-label="{title} pooled cached share" aria-valuemin="0" aria-valuemax="100"
				aria-valuenow={reading.pooled} aria-valuetext={pct(reading.pooled)} style:--at={`${reading.pooled}%`}>
				<span class="fill"></span><span class="knob"></span>
			</div>
		</div>
	{/if}
	<CompactChartKey groups={[facts[active] ?? []]} subject={title} />
</section>

<style>
	section { min-inline-size: 0; }
	.pooled { display: grid; gap: var(--space-1); margin-block: var(--space-2); color: var(--color-text-secondary); }
	.pooled strong { color: var(--color-text); white-space: nowrap; }
	.track { position: relative; margin-inline: var(--space-1); block-size: var(--space-2); border-radius: var(--radius-full); background: var(--color-surface-sunken); }
	.fill { display: block; inline-size: var(--at); block-size: 100%; border-radius: inherit; background: var(--cache-ink); }
	.knob { position: absolute; inset-block-start: 50%; inset-inline-start: var(--at); transform: translate(-50%, -50%); inline-size: var(--space-3); aspect-ratio: 1; border: 1px solid var(--color-rule-strong); border-radius: var(--radius-full); background: var(--color-surface-raised); }
</style>
