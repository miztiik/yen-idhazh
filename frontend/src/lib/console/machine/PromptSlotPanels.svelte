<script lang="ts">
	/** Share the exact run/day context-slot selection across the usage and percentile panels. */
	import Panel from '$lib/components/Panel.svelte';
	import SlidingGroove from '$lib/components/SlidingGroove.svelte';
	import CompactChartKey from '$lib/components/CompactChartKey.svelte';
	import HeadlineMetric from '$lib/components/HeadlineMetric.svelte';
	import ShareMeter from '$lib/components/ShareMeter.svelte';
	import { THERMAL_STRIP } from '$lib/charts/thermal-ramp';
	import type { SeriesInput } from '$lib/charts/d3/dateSeries';
	import type { MovementPolarity } from '$lib/charts/theme';
	import type { ModelRule } from '$lib/charts/d3/model-rule';
	import type { ReadoutLine } from '$lib/charts/readout';
	import { rowsOf, stateOf, type Answer } from '$lib/console/voices/record';
	import { formatNumber } from '$lib/number-format';
	import type { ChartConfig } from '$lib/server/config';
	import HardwarePlot, { linePlotReserve } from './HardwarePlot.svelte';
	import CandleMarks from './CandleMarks.svelte';
	import { useHardwareSelection } from './hardware-selection.svelte';
	import { hardwareSlots, headlineNames, HARDWARE_GRAINS, type HardwareGrain } from './hardware-slots';
	import { peakContext } from './peak-context';
	import { promptDistributions } from './prompt-distributions';

	let { answer, peaks, calendar, chart, notes, panels, rule, polarity }: {
		answer: Answer; peaks: Answer; calendar: readonly string[]; chart: ChartConfig;
		notes: (panel: string) => readonly string[]; panels: readonly string[]; rule: ModelRule;
		polarity: Readonly<Record<'context-headroom' | 'prompt-used' | 'prompt-left', MovementPolarity>>;
	} = $props();
	type Reading = ReturnType<typeof promptDistributions>;
	type Slot = Reading['slots'][number];
	const USE_HELP = [
		'Largest call is the most any one model call held, input plus response, summary or visual planning, as the model server counted it.',
		'Input is what the model is sent: the system prompt and the article, plus the visual instructions for a planning call. Response is what it writes.',
		'The summary input lines count summary calls only. P90 is the size nine in ten of them stay under.',
		'Each dashed line is a recorded context limit. Both appear when two were used in one run or day, and the change is not compared across them.'
	];
	const EXTREME_HELP = [
		'Each candle is the summary inputs under one context limit in one run or UTC day. The whiskers reach the smallest and largest, the body spans P90 to P99, and the line inside is P95.',
		'Left for its response is the context limit minus the largest summary input. The headlines show the group with the least left.'
	];
	const CANDLE_KEY: readonly (ReadoutLine & { mark?: 'dash' })[] = [
		{ label: 'Min-max whiskers \u00b7 P90-P99 body \u00b7 P95 line', value: '', swatch: 'var(--chart-measure)' },
		{ label: 'Context limit', value: '', swatch: 'var(--chart-context-limit)', mark: 'dash' }
	];
	let grain = $state<HardwareGrain>('run');
	const slots = $derived(hardwareSlots(rowsOf(answer), calendar, grain, (row) => ({ date: row.date, runId: row.run_id })));
	const readings = $derived(slots.map((slot) => promptDistributions(slot.rows)));
	const serverPeaks = $derived(peakContext(rowsOf(peaks), calendar, grain));
	const selection = useHardwareSelection(() => slots, (index) => (readings[index]?.slots.length ?? 0) > 0);
	const active = $derived(selection.active ?? -1);
	const current = $derived(readings[active]);
	const capacities = $derived([...new Set(readings.flatMap((one) => one.slots.map((slot) => slot.capacity)))].sort((a, b) => a - b));
	const ceiling = $derived(capacities.at(-1) ?? 0);
	const mostSlots = $derived(Math.max(0, ...readings.map((one) => one.slots.length)));
	const exact = (value: number) => formatNumber(value, chart.number_format, { exact: true });
	const tick = (value: number) => formatNumber(value, chart.number_format);
	const percent = (share: number) => formatNumber(100 * share, chart.number_format, { si: false });
	const tokens = (value: number) => `${exact(value)} tokens`;
	const measured = (value: number | null) => value === null ? 'Not measured' : tokens(value);
	const room = (value: number) => value < 0 ? `${exact(-value)} over` : exact(value);
	const roomTokens = (value: number) => value < 0 ? `${tokens(-value)} over` : tokens(value);
	const leftWords = (value: number) => value < 0 ? roomTokens(value) : `${roomTokens(value)} left`;
	const summaries = (count: number) => `${exact(count)} ${count === 1 ? 'summary' : 'summaries'}`;
	const limitName = (capacity: number) => `${exact(capacity)}-token limit`;
	const nameAt = (index: number) => headlineNames(slots, index).label;
	const movement = (of: (one: Reading, key: string) => number | null) =>
		slots.map((slot, index) => ({ day: slot.date, value: of(readings[index], slot.key), ...headlineNames(slots, index) }));
	const points = (of: (one: Reading, key: string) => number | null) => slots.map((slot, index) => {
		const value = of(readings[index], slot.key);
		return { date: slot.date, key: slot.key, value, shown: value === null ? undefined : tokens(value) };
	});
	const largestCall = $derived(movement((_, key) => serverPeaks.get(key) ?? null));
	const longest = $derived(movement((one) => one.tightest?.values.max ?? null));
	const spare = $derived(movement((one) => one.tightest && one.tightest.capacity - one.tightest.values.max));
	const useLines: SeriesInput[] = $derived([
		{ label: 'Largest call (input + response)', token: '--chart-hardware-written', points: points((_, key) => serverPeaks.get(key) ?? null) },
		{ label: 'Largest summary input', token: '--chart-thermal-violet', points: points((one) => one.longest) },
		{ label: 'Summary input (p90)', token: '--chart-thermal-blue', points: points((one) => one.p90) }
	]);
	const call = $derived(serverPeaks.get(slots[active]?.key ?? '') ?? null);
	const useKey: (ReadoutLine & { mark?: 'dash' })[] = $derived(current ? [
		{ label: 'Largest call (input + response)', value: measured(call), swatch: 'var(--chart-hardware-written)' },
		{ label: 'Largest summary input', value: measured(current.longest), swatch: 'var(--chart-thermal-violet)' },
		{ label: 'Summary input (p90)', value: measured(current.p90), swatch: 'var(--chart-thermal-blue)' },
		{ label: 'Context limit', value: `${current.slots.map(({ capacity }) => exact(capacity)).join(' / ')} tokens`,
			swatch: 'var(--chart-context-limit)', mark: 'dash' as const }
	] : []);
	// A run or day under two limits has no single limit to hold its largest call against.
	const meter = $derived.by(() => {
		const limit = current?.slots.length === 1 ? current.slots[0].capacity : null;
		if (call === null || limit === null) {
			return { share: null, value: call === null ? 'Not measured' : 'Limit changed', left: '' };
		}
		return { share: call / limit, value: `${percent(call / limit)}% of ${limitName(limit)}`, left: leftWords(limit - call) };
	});
	const slotEvents = $derived(readings.map((one) => one.slots.map(({ capacity, count }) => ({
		label: 'Context limit', swatch: 'var(--chart-context-limit)', value: `${tokens(capacity)} \u00b7 ${summaries(count)}`
	}))));
	const spread = ({ capacity, values }: Slot) => `Min ${exact(values.min)} \u00b7 P90 ${exact(values.low)} \u00b7 ` +
		`P95 ${exact(values.mid)} \u00b7 P99 ${exact(values.high)} \u00b7 Max ${exact(values.max)} \u00b7 ${leftWords(capacity - values.max)}`;
	const candleLines: SeriesInput[] = $derived(capacities.map((capacity) => ({
		label: limitName(capacity), token: '--chart-measure', tooltipOnly: true,
		points: slots.map((slot, index) => {
			const found = readings[index].slots.find((one) => one.capacity === capacity);
			return { date: slot.date, key: slot.key, value: found?.values.max ?? null, shown: found && spread(found) };
		})
	})));
	const candleExtent = $derived(readings.flatMap((one) => one.slots.flatMap(({ capacity, values }) => [capacity, values.min])));
	const candles = $derived(new Map(slots.map((slot, index) => [slot.key, readings[index].slots] as const)));
	const strip = ({ capacity, count, values }: Slot): ReadoutLine[] => [
		{ label: limitName(capacity), value: summaries(count), swatch: null },
		...([['Min', values.min], ['P90', values.low], ['P95', values.mid], ['P99', values.high], ['Max', values.max]] as const)
			.map(([label, value]) => ({ label, value: exact(value), swatch: null })),
		{ label: 'Left for response', value: roomTokens(capacity - values.max), swatch: null }
	];
	const capacityList = (index: number) => readings[index]?.slots.map(({ capacity }) => capacity).join('|');
	/** One dashed line per context limit, unbroken across neighbouring runs or days that used it. */
	const ceilingPath = (capacity: number, columns: readonly number[], step: number, y: number) => {
		const uses = (index: number) => readings[index]?.slots.some((one) => one.capacity === capacity) ?? false;
		return columns.map((column, index) => !uses(index) ? '' :
			`${uses(index - 1) ? '' : `M${column - step / 2} ${y}`}H${column + step / 2}`).join('');
	};
	const reserve = $derived(linePlotReserve(chart));
</script>

{#each panels as id (id)}
	{@const extremes = id === 'prompt-length-extremes'}
	<Panel {id} title={extremes ? 'Summary input range vs context limit' : 'Largest model call vs context limit'} heading="h3"
		help={extremes ? EXTREME_HELP : USE_HELP} state={stateOf(answer)} partialNotes={notes(id)} reserved={reserve}>
		{#snippet actions()}
			<SlidingGroove name="{id}-grain" ariaLabel="Grain on {extremes ? 'summary input range' : 'largest model call'}"
				options={HARDWARE_GRAINS} value={grain} onChange={(value) => { grain = value; selection.clear(); }} />
		{/snippet}
		{#snippet headline()}
			{#if current?.tightest}
				{#if extremes}
					{@const changed = current.tightest.capacity === readings[active - 1]?.tightest?.capacity ? null : 'Context limit changed'}
					<div class="extreme-headlines" data-lede>
						<div data-prompt-extreme="used">
							<h4>Largest summary input</h4>
							<HeadlineMetric series={longest} index={active} formatValue={exact} polarity={polarity['prompt-used']}
								incomparable={changed} hideDay />
						</div>
						<div data-prompt-extreme="left">
							<h4>Left for its response</h4>
							<HeadlineMetric series={spare} index={active} formatValue={room} polarity={polarity['prompt-left']}
								incomparable={changed} hideDay pinnedDay={selection.heldDay} pinnedLabel={selection.heldLabel}
								onClearPin={selection.clear} />
						</div>
					</div>
					<p class="scope">{nameAt(active)} &middot; Tightest {limitName(current.tightest.capacity)}</p>
				{:else}
					<div class="usage-headline" data-lede>
						<HeadlineMetric series={largestCall} index={active} formatValue={(value) => `${tokens(value)} in the largest call`}
							polarity={polarity['context-headroom']} emptyText="Not measured"
							incomparable={capacityList(active) === capacityList(active - 1) ? null : 'Context limit changed'}
							pinnedDay={selection.heldDay} pinnedLabel={selection.heldLabel} onClearPin={selection.clear} />
					</div>
				{/if}
			{/if}
		{/snippet}
		{#if current?.tightest}
			{#if extremes}
				<CompactChartKey groups={[CANDLE_KEY]} subject="Chart key" />
				<HardwarePlot name={id} label="Summary input percentiles by context limit by {grain}" {chart} {slots} {selection}
					series={candleLines} valueFormat={tick} extent={candleExtent} floor={ceiling} {rule}
					log omitMissing fitCandles>
					{#snippet marks(geometry)}
						<CandleMarks {geometry} {candles} token="--chart-measure" />
					{/snippet}
				</HardwarePlot>
				<!-- A hidden copy holds the row of a limit this run or day did not use. -->
				{#each Array.from({ length: mostSlots }, (_, index) => current.slots[index]) as slot, index (index)}
					<div style:visibility={slot ? null : 'hidden'}>
						<CompactChartKey groups={[strip(slot ?? current.slots[0])]} subject="Summary inputs under one context limit" />
					</div>
				{/each}
			{:else}
				<CompactChartKey groups={[useKey]} subject="Exact readings" />
				<HardwarePlot name={id} label="Largest call, summary input and context limit by {grain}" {chart} {slots}
					{selection} series={useLines} valueFormat={tick} extent={capacities} floor={ceiling} {rule}
					log events={slotEvents}>
					{#snippet marks({ columns, step, axis })}
						{#each capacities as capacity (capacity)}
							<path d={ceilingPath(capacity, columns, step, axis.scale(capacity))} fill="none"
								stroke="var(--chart-context-limit)" stroke-width="1.45" stroke-dasharray="5 4"
								data-slot-capacity-line={capacity} />
						{/each}
					{/snippet}
				</HardwarePlot>
				<ShareMeter share={meter.share} lead={`${nameAt(active)} \u00b7 Largest call's share of the context limit`}
					value={meter.value} scale={['0%', meter.left, '100% of limit']}
					label="Largest model call's share of the context limit" fill={THERMAL_STRIP} faint />
			{/if}
		{:else}<p>No summary inputs have a recorded context limit in this window.</p>{/if}
	</Panel>
{/each}

<style>
	.extreme-headlines { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--space-3); }
	.extreme-headlines :global(:is(.headline-primary, .headline-meta)) { flex-wrap: wrap; white-space: normal; row-gap: var(--space-1); }
	.extreme-headlines :global(.headline-metric) { grid-template-rows: auto auto; }
	h4 {
		margin: 0 0 var(--space-1);
		font-family: var(--font-display);
		font-size: var(--console-subpanel-title-size);
		line-height: var(--console-subpanel-title-leading);
		font-weight: var(--console-subpanel-title-weight);
		letter-spacing: var(--console-subpanel-title-tracking);
	}
	.scope {
		margin: 0;
		font-family: var(--font-data);
		font-variant-numeric: tabular-nums;
		font-size: var(--console-small-size, var(--text-xs));
		color: var(--color-text-tertiary);
	}
	@media (max-width: 639px) {
		/* The badge and the comparison keep the same rows, so hovering never moves the chart. */
		:is(.usage-headline, .extreme-headlines) :global(.headline-primary) { flex-direction: column; align-items: flex-start; }
		.extreme-headlines :global(.headline-meta) { min-block-size: calc(var(--headline-meta-row) + 1.2 * var(--console-small-size, var(--text-xs))); }
	}
</style>
