<script lang="ts">
	/** Share the exact run/day context-slot selection across the usage and percentile panels. */
	import Panel from '$lib/components/Panel.svelte';
	import SlidingGroove from '$lib/components/SlidingGroove.svelte';
	import CompactChartKey from '$lib/components/CompactChartKey.svelte';
	import ChoiceTiles from '$lib/components/ChoiceTiles.svelte';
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
	import { promptDistributions } from './prompt-distributions';

	let { answer, calendar, chart, notes, panels, rule, polarity }: {
		answer: Answer; calendar: readonly string[]; chart: ChartConfig; notes: readonly string[];
		panels: readonly string[]; rule: ModelRule;
		polarity: Readonly<Record<'context-headroom' | 'prompt-used' | 'prompt-left', MovementPolarity>>;
	} = $props();
	type Scale = 'log' | 'linear';
	type Reading = ReturnType<typeof promptDistributions>;
	type Slot = Reading['slots'][number];
	const SCALES: readonly { value: Scale; shown: string; spoken: string }[] = [
		{ value: 'log', shown: 'Logarithmic', spoken: 'Logarithmic' },
		{ value: 'linear', shown: 'Linear', spoken: 'Linear' }
	];
	const USE_HELP = [
		'Lines show the P90 prompt and the longest prompt. P90 is the size nine in ten prompts stay under.',
		'Each dashed limit is a recorded slot size. Both appear when both were used in one run or day. The change compares prompt use only when the slot sizes are unchanged.'
	];
	const EXTREME_HELP = [
		'Each candle is one slot size in one run or UTC day. The whiskers reach the shortest and longest prompts, the body spans P90 to P99, and the line inside is P95.',
		'Room is slot capacity minus the longest prompt in that group. The headlines show the slot with the least room.'
	];
	const CANDLE_KEY: readonly (ReadoutLine & { mark?: 'dash' })[] = [
		{ label: 'Min-max whiskers \u00b7 P90-P99 body \u00b7 P95 line', value: '', swatch: 'var(--chart-measure)' },
		{ label: 'Slot ceiling', value: '', swatch: 'var(--chart-context-limit)', mark: 'dash' }
	];
	let grain = $state<HardwareGrain>('run');
	let scale = $state<Scale>('log');
	const slots = $derived(hardwareSlots(rowsOf(answer), calendar, grain, (row) => ({ date: row.date, runId: row.run_id })));
	const readings = $derived(slots.map((slot) => promptDistributions(slot.rows)));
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
	const spareWords = (value: number) => `${roomTokens(value)} ${value < 0 ? 'this slot' : 'left on this prompt'}`;
	const prompts = (count: number) => `${exact(count)} ${count === 1 ? 'prompt' : 'prompts'}`;
	const slotName = (capacity: number) => `${exact(capacity)}-token slot`;
	const nameAt = (index: number) => headlineNames(slots, index).label;
	const headline = (of: (one: Reading) => number | null) =>
		slots.map((slot, index) => ({ day: slot.date, value: of(readings[index]), ...headlineNames(slots, index) }));
	const points = (of: (one: Reading) => number | null) => slots.map((slot, index) => {
		const value = of(readings[index]);
		return { date: slot.date, key: slot.key, value, shown: value === null ? undefined : tokens(value) };
	});
	const used = $derived(headline((one) => one.p90));
	const longest = $derived(headline((one) => one.tightest?.values.max ?? null));
	const spare = $derived(headline((one) => one.tightest && one.tightest.capacity - one.tightest.values.max));
	const useLines: SeriesInput[] = $derived([
		{ label: 'Used (p90)', token: '--chart-thermal-blue', points: points((one) => one.p90) },
		{ label: 'Peak prompt', token: '--chart-thermal-violet', dash: '3 2', marker: 'open', points: points((one) => one.longest) }
	]);
	const useKey: (ReadoutLine & { mark?: 'dash' })[] = $derived(current ? [
		{ label: 'Used (p90)', value: measured(current.p90), swatch: 'var(--chart-thermal-blue)' },
		{ label: 'Peak prompt', value: measured(current.longest), swatch: 'var(--chart-thermal-violet)', mark: 'dash' as const },
		{ label: 'Slot capacity', value: `${current.slots.map(({ capacity }) => exact(capacity)).join(' / ')} tokens`,
			swatch: 'var(--chart-context-limit)', mark: 'dash' as const }
	] : []);
	const slotEvents = $derived(readings.map((one) => one.slots.map(({ capacity, count, values }) => ({
		label: slotName(capacity), swatch: null, value: `${prompts(count)} \u00b7 ${leftWords(capacity - values.low)} at p90`
	}))));
	const spread = ({ capacity, values }: Slot) => `Min ${exact(values.min)} \u00b7 P90 ${exact(values.low)} \u00b7 ` +
		`P95 ${exact(values.mid)} \u00b7 P99 ${exact(values.high)} \u00b7 Max ${exact(values.max)} \u00b7 ${leftWords(capacity - values.max)}`;
	const candleLines: SeriesInput[] = $derived(capacities.map((capacity) => ({
		label: slotName(capacity), token: '--chart-measure', tooltipOnly: true,
		points: slots.map((slot, index) => {
			const found = readings[index].slots.find((one) => one.capacity === capacity);
			return { date: slot.date, key: slot.key, value: found?.values.max ?? null, shown: found && spread(found) };
		})
	})));
	const candleExtent = $derived(readings.flatMap((one) => one.slots.flatMap(({ capacity, values }) => [capacity, values.min])));
	const strip = ({ capacity, count, values }: Slot): ReadoutLine[] => [
		{ label: slotName(capacity), value: prompts(count), swatch: null },
		...([['Min', values.min], ['P90', values.low], ['P95', values.mid], ['P99', values.high], ['Max', values.max]] as const)
			.map(([label, value]) => ({ label, value: exact(value), swatch: null })),
		{ label: 'Room', value: roomTokens(capacity - values.max), swatch: null }
	];
	const capacityList = (index: number) => readings[index]?.slots.map(({ capacity }) => capacity).join('|');
	/** One dashed line per slot size, unbroken across neighbouring runs or days that used it. */
	const ceilingPath = (capacity: number, columns: readonly number[], step: number, y: number) => {
		const uses = (index: number) => readings[index]?.slots.some((one) => one.capacity === capacity) ?? false;
		return columns.map((column, index) => !uses(index) ? '' :
			`${uses(index - 1) ? '' : `M${column - step / 2} ${y}`}H${column + step / 2}`).join('');
	};
	const reserve = $derived(linePlotReserve(chart));
</script>

{#each panels as id (id)}
	{@const extremes = id === 'prompt-length-extremes'}
	<Panel {id} title={extremes ? 'Prompt length extremes and slot room' : 'Summary prompt use and room left'} heading="h3"
		help={extremes ? EXTREME_HELP : USE_HELP} state={stateOf(answer)} partialNotes={notes} reserved={reserve}>
		{#snippet actions()}
			<SlidingGroove name="{id}-grain" ariaLabel="Summary prompt grain on {extremes ? 'extremes' : 'usage'}"
				options={HARDWARE_GRAINS} value={grain} onChange={(value) => { grain = value; selection.clear(); }} />
		{/snippet}
		{#if current?.peak && current.tightest}
			{#if extremes}
				{@const changed = current.tightest.capacity === readings[active - 1]?.tightest?.capacity ? null : 'Slot size changed'}
				<div class="extreme-headlines" data-lede>
					<div data-prompt-extreme="used">
						<h4>Peak tokens used</h4>
						<HeadlineMetric series={longest} index={active} formatValue={exact} polarity={polarity['prompt-used']}
							incomparable={changed} hideDay />
					</div>
					<div data-prompt-extreme="left">
						<h4>Tokens left</h4>
						<HeadlineMetric series={spare} index={active} formatValue={room} polarity={polarity['prompt-left']}
							incomparable={changed} hideDay pinnedDay={selection.heldDay} pinnedLabel={selection.heldLabel}
							onClearPin={selection.clear} />
					</div>
				</div>
				<p class="scope">{nameAt(active)} &middot; Tightest {slotName(current.tightest.capacity)}</p>
				<CompactChartKey groups={[CANDLE_KEY]} subject="Chart key" />
				<HardwarePlot name={id} label="Prompt length percentiles by slot size by {grain}" {chart} {slots} {selection}
					series={candleLines} valueFormat={tick} extent={candleExtent} floor={ceiling} {rule}
					log={scale === 'log'} omitMissing>
					{#snippet marks(geometry)}
						<CandleMarks {geometry} columns={readings.map((one) => one.slots)} token="--chart-measure" />
					{/snippet}
				</HardwarePlot>
				<!-- A hidden copy holds the row of a slot size this run or day did not use. -->
				{#each Array.from({ length: mostSlots }, (_, index) => current.slots[index]) as slot, index (index)}
					<div style:visibility={slot ? null : 'hidden'}>
						<CompactChartKey groups={[strip(slot ?? current.slots[0])]} subject="Prompt lengths for one slot size" />
					</div>
				{/each}
			{:else}
				<div class="context-controls">
					<div data-lede>
						<HeadlineMetric series={used} index={active} formatValue={(value) => `${tokens(value)} used (p90)`}
							polarity={polarity['context-headroom']}
							incomparable={capacityList(active) === capacityList(active - 1) ? null : 'Slot sizes changed'}
							pinnedDay={selection.heldDay} pinnedLabel={selection.heldLabel} onClearPin={selection.clear} />
					</div>
					<fieldset class="scale">
						<legend class="sr-only">Token axis scale</legend>
						<ChoiceTiles pill name="context-headroom-scale" tileAttribute="data-token-scale" items={SCALES}
							selected={scale} onChange={(value) => { scale = value; }} />
					</fieldset>
				</div>
				<CompactChartKey groups={[useKey]} subject="Exact prompt slot readings" />
				<HardwarePlot name={id} label="P90 prompt, longest prompt and slot capacity by {grain}" {chart} {slots}
					{selection} series={useLines} valueFormat={tick} extent={capacities} floor={ceiling} {rule}
					log={scale === 'log'} events={slotEvents}>
					{#snippet marks({ columns, step, axis })}
						{#each capacities as capacity (capacity)}
							<path d={ceilingPath(capacity, columns, step, axis.scale(capacity))} fill="none"
								stroke="var(--chart-context-limit)" stroke-width="1.45" stroke-dasharray="5 4"
								data-slot-capacity-line={capacity} />
						{/each}
					{/snippet}
				</HardwarePlot>
				<ShareMeter share={current.peak.share} lead={`${nameAt(active)} \u00b7 Largest summary prompt share`}
					value="{percent(current.peak.share)}% of {exact(current.peak.capacity)} token slot"
					scale={['0% used', spareWords(current.peak.capacity - current.peak.used), '100% used']}
					label="Largest summary prompt share against slot capacity" fill={THERMAL_STRIP} faint />
			{/if}
		{:else}<p>No summary prompts have a recorded slot capacity in this window.</p>{/if}
	</Panel>
{/each}

<style>
	.context-controls { display: flex; flex-wrap: wrap; align-items: start; justify-content: space-between; gap: var(--space-2); }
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
	.scale { min-inline-size: 0; margin: 0; padding: 0; border: 0; }
	@media (max-width: 639px) {
		/* The badge and the comparison keep the same rows, so hovering never moves the chart. */
		:is(.context-controls, .extreme-headlines) :global(.headline-primary) { flex-direction: column; align-items: flex-start; }
		.extreme-headlines :global(.headline-meta) { min-block-size: calc(var(--headline-meta-row) + 1.2 * var(--console-small-size, var(--text-xs))); }
	}
</style>
