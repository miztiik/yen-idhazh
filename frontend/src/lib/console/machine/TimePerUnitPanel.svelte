<script lang="ts">
	/** Show how long one finished article or verdict took, in processor time and on the clock. */
	import ChartMethod from '$lib/components/ChartMethod.svelte';
	import ChoiceTiles from '$lib/components/ChoiceTiles.svelte';
	import CompactChartKey from '$lib/components/CompactChartKey.svelte';
	import HeadlineMetric from '$lib/components/HeadlineMetric.svelte';
	import Panel from '$lib/components/Panel.svelte';
	import SlidingGroove from '$lib/components/SlidingGroove.svelte';
	import { measuredTrendArea } from '$lib/charts/measured-trend';
	import type { SeriesGeometry, SeriesInput } from '$lib/charts/d3/dateSeries';
	import type { ModelRule } from '$lib/charts/d3/model-rule';
	import { spreadPaint } from '$lib/charts/d3/spread-paint';
	import type { ChartToken, MovementPolarity } from '$lib/charts/theme';
	import { stateOf, type Answer } from '$lib/console/voices/record';
	import { formatNumber } from '$lib/number-format';
	import type { ChartConfig } from '$lib/server/config';
	import HardwarePlot, { linePlotReserve } from './HardwarePlot.svelte';
	import { hardwareSlots, headlineLabel, HARDWARE_GRAINS, type HardwareGrain } from './hardware-slots';
	import { useHardwareSelection } from './hardware-selection.svelte';
	import type { ReadyWork } from './ready-work';
	import { COUNCIL_PIPELINE, DIGEST_PIPELINE } from './serving-speed';
	import { timePerUnit } from './task-resource-series';

	let { answer, rows, calendar, chart, rule, notes, polarity }: {
		answer: Answer; rows: readonly ReadyWork[]; calendar: readonly string[];
		chart: ChartConfig; rule: ModelRule; notes: readonly string[]; polarity: MovementPolarity;
	} = $props();
	const WORK = [
		{ value: DIGEST_PIPELINE, shown: 'Digest articles', spoken: 'Digest articles', unit: 'article' },
		{ value: COUNCIL_PIPELINE, shown: 'Council verdicts', spoken: 'Council verdicts', unit: 'verdict' }
	] as const;
	let chosen = $state<string>(DIGEST_PIPELINE);
	let grain = $state<HardwareGrain>('run');
	const work = $derived(WORK.find((one) => one.value === chosen) ?? WORK[0]);
	const finished = $derived(rows.filter((row) => row.pipeline === work.value && !!row.completed));
	const slots = $derived(hardwareSlots(finished, calendar, grain, (row) => row));
	const readings = $derived(slots.map((slot) => timePerUnit(slot.rows)));
	const selection = useHardwareSelection(() => slots,
		(index) => readings[index].cpu !== null || readings[index].elapsed !== null);
	const active = $derived(selection.active ?? -1);
	const numeric = (value: number) => formatNumber(value, chart.number_format, { si: false });
	const reserve = $derived(linePlotReserve(chart));
	const help = [
		'Each point is the middle shard of one run, or of one UTC day.',
		'The band on task CPU spans the shards from the 10th to the 90th percentile.'];

	const series = (label: string, token: ChartToken, values: readonly (number | null)[],
		more: Partial<SeriesInput> = {}): SeriesInput => ({
		label, token, unit: ' s', ...more,
		points: slots.map((slot, index) => ({ date: slot.date, key: slot.key, value: values[index] }))
	});
	const keyLine = (label: string, values: readonly (number | null)[], swatch: string, mark?: 'dash') =>
		({ label: `${label} / ${work.unit}`, values, swatch, mark });
	const halves = $derived.by(() => {
		const cpu = readings.map((row) => row.cpu);
		const elapsed = readings.map((row) => row.elapsed);
		const model = readings.map((row) => row.model);
		const spread = series('Task CPU', '--chart-measure', cpu,
			{ spreadLabels: { low: '10th percentile shard', high: '90th percentile shard' } });
		return [
			{
				id: 'cpu', title: `Task CPU per ${work.unit}`, suffix: ' CPU-s', values: cpu, wash: null,
				about: 'Processor work used by the task, divided by how much it completed. It adds time across cores, so it can exceed the time on the clock.',
				series: [{ ...spread, points: spread.points.map((point, index) => {
					const { low, high } = readings[index];
					return low === null || high === null ? point : { ...point, spread: { low, high } };
				}) }],
				key: [keyLine('Task CPU', cpu, 'var(--chart-measure)')]
			},
			{
				id: 'elapsed', title: `Elapsed time per ${work.unit}`, suffix: ' s', values: elapsed, wash: '--chart-published' as const,
				about: 'Time on the clock during the measured work, divided by the number completed. It includes waiting and is a shard average, not the time of a single item.',
				series: [series('Elapsed time', '--chart-published', elapsed),
					series('Model inference', '--chart-3', model, { dash: '5 3', marker: 'open' })],
				key: [keyLine('Elapsed time', elapsed, 'var(--chart-published)'),
					keyLine('Model inference', model, 'var(--chart-3)', 'dash')]
			}
		];
	});

	const washPath = (geometry: SeriesGeometry, values: readonly (number | null)[]) => measuredTrendArea(
		values.map((value, index) => value === null ? null
			: { x: geometry.columns[index], y: geometry.axis.scale(value) }),
		geometry.frame.bottom);
</script>

<Panel id="article-cost" title="Time per {work.unit} (s)" heading="h3" {help} state={stateOf(answer)} partialNotes={notes}
	reserved={reserve}>
	{#snippet actions()}
		<SlidingGroove name="article-cost-grain" ariaLabel="Time per {work.unit} grain" options={HARDWARE_GRAINS} value={grain}
			onChange={(value) => { grain = value; selection.clear(); }} />
	{/snippet}
	{#snippet filters()}
		<fieldset class="work">
			<legend class="sr-only">Filter by work</legend>
			<ChoiceTiles pill name="article-cost-work" tileAttribute="data-work" items={WORK} selected={chosen}
				onChange={(value) => { chosen = value; selection.clear(); }} />
		</fieldset>
	{/snippet}
	{#if finished.length > 0}
		<div class="halves">
			{#each halves as half (half.id)}
				<div>
					<h4>
						<ChartMethod label={`About ${half.title}`} text={half.title}>
							{#snippet children()}<p>{half.about}</p>{/snippet}
						</ChartMethod>
					</h4>
					<HeadlineMetric
						series={slots.map((slot, index) => ({ day: slot.date, value: half.values[index], label: headlineLabel(slots, index) }))}
						index={active} emptyText="Not recorded" formatValue={(value) => `${numeric(value)}${half.suffix}`} {polarity}
						pinnedDay={selection.heldDay} pinnedLabel={selection.heldLabel} onClearPin={selection.clear} />
					<HardwarePlot name="article-cost-{half.id}" label="{half.title}, {grain === 'run' ? 'by run' : 'by UTC day'}"
						{chart} {slots} {selection} series={half.series} {rule} valueFormat={numeric} zero={false}>
						{#snippet marks(geometry)}
							{#if half.wash}
								<path d={washPath(geometry, half.values)} fill={spreadPaint(half.wash)} />
							{/if}
						{/snippet}
					</HardwarePlot>
					<CompactChartKey subject={half.title} groups={[half.key.flatMap(({ label, values, swatch, mark }) => {
						const value = values[active] ?? null;
						return value === null ? [] : [{ label, value: `${numeric(value)} s`, swatch, mark }];
					})]} />
				</div>
			{/each}
		</div>
	{:else}<p>No finished {work.unit}s were recorded in this window.</p>{/if}
</Panel>

<style>
	.work { min-inline-size: 0; margin: 0; padding: 0; border: 0; }
	.halves { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--space-4); }
	h4 { margin: 0; }
	@media (max-width: 48rem) { .halves { grid-template-columns: minmax(0, 1fr); } }
</style>
