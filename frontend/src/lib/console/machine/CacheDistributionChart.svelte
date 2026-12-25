<script lang="ts">
	/** Compare one call's cached share per prompt with its share of all prompt tokens. */
	import HeadlineMetric from '$lib/components/HeadlineMetric.svelte';
	import ShareMeter from '$lib/components/ShareMeter.svelte';
	import type { SeriesInput } from '$lib/charts/d3/dateSeries';
	import type { ModelRule } from '$lib/charts/d3/model-rule';
	import { shareDomain } from '$lib/charts/frame';
	import type { ChartToken, MovementPolarity } from '$lib/charts/theme';
	import type { ChartConfig } from '$lib/server/config';
	import { formatNumber } from '$lib/number-format';
	import HardwarePlot from './HardwarePlot.svelte';
	import CandleMarks from './CandleMarks.svelte';
	import { headlineNames, type HardwareSlot } from './hardware-slots';
	import type { HardwareSelection } from './hardware-selection.svelte';
	import type { cacheDistribution } from './prompt-distributions';

	let { kind, title, chart, slots, selection, readings, token, rule, polarity }: {
		kind: string; title: string; chart: ChartConfig; slots: readonly HardwareSlot[];
		selection: HardwareSelection; readings: readonly ReturnType<typeof cacheDistribution>[];
		token: ChartToken; rule: ModelRule; polarity: MovementPolarity;
	} = $props();
	const pct = (value: number) => `${formatNumber(value, chart.number_format, { si: false })}%`;
	const count = (value: number) => formatNumber(value, chart.number_format, { exact: true });
	const tokenPair = (entry: NonNullable<ReturnType<typeof cacheDistribution>>) => `${count(entry.cached)} / ${count(entry.input)}`;
	const active = $derived(selection.active ?? -1);
	const reading = $derived(readings[active] ?? null);
	const series = $derived<SeriesInput[]>([{
		label: 'Cached / prompt tokens', token, tooltipOnly: true,
		points: slots.map((slot, index) => {
			const entry = readings[index];
			return { date: slot.date, key: slot.key, value: entry?.pooled ?? null,
				shown: entry ? `${pct(entry.pooled)} \u00b7 ${tokenPair(entry)}` : undefined };
		})
	}]);
	const movement = $derived(slots.map((slot, index) =>
		({ day: slot.date, value: readings[index]?.pooled ?? null, ...headlineNames(slots, index) })));
	const candles = $derived(new Map(slots.map((slot, index) => {
		const entry = readings[index];
		return [slot.key, entry ? [entry] : []] as const;
	})));
	const domain = $derived(shareDomain(readings.flatMap((entry) => entry ? [entry.values.min, entry.values.max] : [])));
	const events = $derived(readings.map((entry) => entry === null ? [] : [
		{ label: 'Lowest, median, highest prompt', swatch: null,
			value: [entry.values.min, entry.values.mid, entry.values.max].map(pct).join(' / ') },
		{ label: 'Middle half of prompts', swatch: null,
			value: `${pct(entry.values.low)} to ${pct(entry.values.high)} \u00b7 ${count(entry.calls)} ${entry.calls === 1 ? 'prompt' : 'prompts'}` }
	]));
</script>

<section>
	<h4>{title}</h4>
	<HeadlineMetric series={movement} index={active} {polarity}
		pinnedDay={selection.heldDay} pinnedLabel={selection.heldLabel} onClearPin={selection.clear}
		formatValue={(n) => `${pct(n)} cached`} emptyText="Not recorded" />
	<HardwarePlot name="cache-{kind}" label="{title} cached-share distribution" {chart} {slots} {series} {selection}
		{domain} valueFormat={pct} {rule} {events} fitCandles empty="No calls of this kind in this window.">
		{#snippet marks(geometry)}
			<CandleMarks {geometry} {candles} {token} />
		{/snippet}
	</HardwarePlot>
	<ShareMeter compact share={reading ? reading.pooled / 100 : null} lead="Cached tokens / prompt tokens"
		value={reading ? tokenPair(reading) : 'Not measured'} scale={['0% cached', '100% cached']}
		label="{title} pooled cached share" fill="var({token})" />
</section>

<style>
	section { min-inline-size: 0; }
	h4 {
		margin: 0 0 var(--space-1);
		font-family: var(--font-display);
		font-size: var(--console-subpanel-title-size);
		line-height: var(--console-subpanel-title-leading);
		font-weight: var(--console-subpanel-title-weight);
		letter-spacing: var(--console-subpanel-title-tracking);
	}
	@media (max-width: 639px) {
		/* Two comparison lines are kept, so moving between runs never moves the chart. */
		section :global(.headline-meta) { min-block-size: calc(var(--headline-meta-row) + 1.2 * var(--console-small-size, var(--text-xs))); }
	}
</style>
