<script lang="ts">
	/** Share the exact run/day context-slot selection across the usage and percentile panels. */
	import Panel from '$lib/components/Panel.svelte';
	import SlidingGroove from '$lib/components/SlidingGroove.svelte';
	import CompactChartKey from '$lib/components/CompactChartKey.svelte';
	import HeadlineMetric from '$lib/components/HeadlineMetric.svelte';
	import { THERMAL_STRIP } from '$lib/charts/thermal-ramp';
	import type { SeriesInput } from '$lib/charts/d3/dateSeries';
	import type { ChartToken } from '$lib/charts/theme';
	import type { ModelRule } from '$lib/charts/d3/model-rule';
	import { rowsOf, stateOf, type Answer } from '$lib/console/voices/record';
	import { formatNumber } from '$lib/number-format';
	import type { ChartConfig } from '$lib/server/config';
	import HardwarePlot from './HardwarePlot.svelte';
	import CandleMarks from './CandleMarks.svelte';
	import { useHardwareSelection } from './hardware-selection.svelte';
	import { hardwareSlots, HARDWARE_GRAINS, type HardwareGrain } from './hardware-slots';
	import { promptDistributions } from './prompt-distributions';

	let { answer, calendar, chart, notes, panels, rule }: {
		answer: Answer; calendar: readonly string[]; chart: ChartConfig; notes: readonly string[];
		panels: readonly string[]; rule: ModelRule;
	} = $props();
	let grain = $state<HardwareGrain>('run');
	let scale = $state<'log' | 'linear'>('log');
	const slots = $derived(hardwareSlots(rowsOf(answer), calendar, grain, (row) => ({ date: row.date, runId: row.run_id })));
	const readings = $derived(slots.map((slot) => promptDistributions(slot.rows)));
	const selection = useHardwareSelection(() => slots, (index) => (readings[index]?.measured ?? 0) > 0);
	const active = $derived(selection.active ?? -1);
	const current = $derived(readings[active]);
	const movement = $derived(slots.map((slot, index) => ({ day: slot.date, value: readings[index].peak?.used ?? null })));
	const remaining = $derived(slots.map((slot, index) => {
		const peak = readings[index].peak;
		return { day: slot.date, value: peak === null ? null : peak.capacity - peak.used };
	}));
	const comparableCapacity = $derived.by(() => {
		const prior = readings[active - 1];
		if (!prior?.peak || !current?.peak) return false;
		return prior.peak.capacity === current.peak.capacity && current.slots.length === prior.slots.length &&
			current.slots.every((slot, index) => slot.capacity === prior.slots[index].capacity);
	});
	const capacities = $derived([...new Set(readings.flatMap((one) => one.slots.map((slot) => slot.capacity)))].sort((a, b) => a - b));
	const byCapacity = $derived(readings.map((one) => new Map(one.slots.map((slot) => [slot.capacity, slot.values]))));
	const numeric = (value: number) => formatNumber(value, chart.number_format, { si: false });
	const tickTokens = (value: number) => formatNumber(value, chart.number_format);
	const tokens = (value: number) => `${formatNumber(value, chart.number_format, { exact: Number.isInteger(value), si: false })} tokens`;
	const remainingTokens = (value: number) => value < 0 ? `${tokens(-value)} over` : tokens(value);
	const room = (value: number) => value < 0 ? `${remainingTokens(value)} capacity` : `${tokens(value)} left`;
	const trace = (label: string, token: ChartToken, values: readonly (number | null)[], lineStyle?: SeriesInput['lineStyle'], marker?: SeriesInput['marker']): SeriesInput => ({
		label, token, lineStyle, marker, points: slots.map((slot, index) => ({ date: slot.date, key: slot.key, value: values[index] }))
	});
	const series = $derived(capacities.flatMap((cap) => {
		const values = byCapacity.map((slot) => slot.get(cap)?.low ?? null);
		return [
			trace(`P90 used / ${tokens(cap)}`, '--chart-measure', values),
			trace(`P90 room / ${tokens(cap)}`, '--chart-run-planned', values.map((value) => value === null ? null : Math.max(0, cap - value))),
			trace(`${tokens(cap)} per slot`, '--chart-context-limit', values.map((value) => value === null ? null : cap), 'step-guide', 'none')
		];
	}));
	const candles = $derived([trace('Slot ceiling or longest prompt', '--chart-measure', readings.map((one) =>
		one.measured ? Math.max(...one.slots.map(({ capacity, values }) => Math.max(capacity, values.max))) : null), 'points', 'none')]);
	const extent = $derived(readings.flatMap((one) => one.slots.flatMap(({ capacity, values }) => [capacity, values.min, values.max])));
	const floor = $derived(extent.reduce((highest, value) => Math.max(highest, value), 0));
	const facts = $derived(readings.map((one) => one.slots.map(({ capacity, count, values }) => ({
		label: tokens(capacity), swatch: 'var(--chart-measure)',
		value: `${count} prompts; P90 ${tokens(values.low)}; P95 ${tokens(values.mid)}; P99 ${tokens(values.high)}; ` +
			`min ${tokens(values.min)}; max ${tokens(values.max)}; ${room(capacity - values.max)} after longest`
	}))));
	const reserve = $derived({ width: chart.width_px, height: chart.height_px, record: true });
</script>

{#each panels as id (id)}
	{@const extremes = id === 'prompt-length-extremes'}
	<Panel {id} title={extremes ? 'Prompt length extremes' : 'Summary prompt use'} heading="h3"
		note={extremes ? 'Whiskers show the shortest and longest prompts. The shaded body spans P90 to P99; the line inside is P95.'
			: 'P90 use and room before reply, compared only with the recorded capacity of the same slot.'}
		state={stateOf(answer)} partialNotes={notes} reserved={reserve}>
		{#snippet actions()}
			<SlidingGroove name="{id}-grain" ariaLabel="Summary prompt grain on {extremes ? 'extremes' : 'usage'}"
				options={HARDWARE_GRAINS} value={grain} onChange={(value) => { grain = value; selection.clear(); }} />
		{/snippet}
		{#if extent.length > 0}
			{#if current?.peak}
				<div class="prompt-readout" data-lede>
					{#if extremes}
						<div class="extreme-headlines">
							<div data-prompt-extreme="used">
								<span>Peak tokens used</span>
								<HeadlineMetric series={movement} index={active} formatValue={tokens}
									polarity={comparableCapacity ? 'lower-is-better' : 'no-agreed-direction'} />
							</div>
							<div data-prompt-extreme="left">
								<span>Tokens left</span>
								<HeadlineMetric series={remaining} index={active} formatValue={remainingTokens}
									pinnedDay={selection.heldDay} pinnedLabel={selection.heldLabel} onClearPin={selection.clear}
									polarity={comparableCapacity ? 'higher-is-better' : 'no-agreed-direction'} />
							</div>
						</div>
						<span>Same tightest recorded slot / {tokens(current.peak.capacity)} per slot</span>
					{:else}
						<HeadlineMetric series={movement} index={active} formatValue={tokens}
							pinnedDay={selection.heldDay} pinnedLabel={selection.heldLabel} onClearPin={selection.clear}
							polarity={comparableCapacity ? 'lower-is-better' : 'no-agreed-direction'} />
						<span>Longest prompt in the tightest slot / {tokens(current.peak.capacity)} per slot</span>
						<span>{room(current.peak.capacity - current.peak.used)} in the tightest recorded slot</span>
						<div class="share" role="meter" aria-label="Peak used share of its slot"
							aria-valuemin="0" aria-valuemax="100" aria-valuenow={Math.min(100, 100 * current.peak.share)}
							aria-valuetext={`${numeric(100 * current.peak.share)}% used`}>
							<span style:background={THERMAL_STRIP} style:--left={`${100 * (1 - Math.min(1, current.peak.share))}%`}></span>
						</div>
					{/if}
					<span>{current.measured} of {current.recorded} recorded prompts with measured slot capacity</span>
				</div>
			{/if}
			<label class="scale">Tokens per slot <select aria-label="Token axis scale" bind:value={scale}><option value="log">Logarithmic</option><option value="linear">Linear</option></select></label>
			<HardwarePlot name={id} label="{extremes ? 'Prompt percentiles in tokens' : 'P90 prompt use, room and slot capacity in tokens'} by {grain}"
				{chart} {slots} {selection} series={extremes ? candles : series} valueFormat={tickTokens}
				{extent} {floor} {rule} log={scale === 'log'} events={facts}>
				{#snippet marks(geometry)}
					{#if extremes}<CandleMarks {geometry} columns={readings.map((entry) => entry.slots)} token="--chart-measure" />{/if}
				{/snippet}
			</HardwarePlot>
			<CompactChartKey groups={[facts[active] ?? []]} subject="Exact prompt slot readings" />
		{:else}<p>No summary prompts have a recorded slot capacity in this window.</p>{/if}
	</Panel>
{/each}

<style>
	.prompt-readout { display: grid; gap: var(--space-1); max-inline-size: 45ch; }
	.prompt-readout > span, .scale { color: var(--color-text-secondary); }
	.extreme-headlines { display: flex; flex-wrap: wrap; gap: var(--space-3); }
	.extreme-headlines > div { flex: 1 1 14ch; min-inline-size: 0; }
	.extreme-headlines :global(.headline-primary) { flex-wrap: wrap; white-space: normal; row-gap: var(--space-1); }
	.extreme-headlines :global(.headline-metric) { grid-template-rows: auto auto; }
	.share { block-size: var(--space-2); border-radius: var(--radius-full); background: var(--color-surface-sunken); }
	.share span { display: block; block-size: 100%; border-radius: inherit; clip-path: inset(0 var(--left) 0 0); }
	.scale { display: flex; flex-wrap: wrap; gap: var(--space-2); align-items: baseline; }
</style>
