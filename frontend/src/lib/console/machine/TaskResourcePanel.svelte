<script lang="ts">
	/** Draw one resource per panel, with independent units, coverage and job selection. */
	import Panel from '$lib/components/Panel.svelte';
	import SlidingGroove from '$lib/components/SlidingGroove.svelte';
	import HeadlineMetric from '$lib/components/HeadlineMetric.svelte';
	import CompactChartKey from '$lib/components/CompactChartKey.svelte';
	import ChoiceTiles from '$lib/components/ChoiceTiles.svelte';
	import { FLEET_PALETTE } from '$lib/charts/fleet-identity';
	import type { ChartToken, MovementPolarity } from '$lib/charts/theme';
	import type { SeriesInput } from '$lib/charts/d3/dateSeries';
	import type { ModelRule } from '$lib/charts/d3/model-rule';
	import type { ReadoutLine } from '$lib/charts/readout';
	import { formatNumber } from '$lib/number-format';
	import { stateOf, type Answer } from '$lib/console/voices/record';
	import type { ChartConfig } from '$lib/server/config';
	import HardwarePlot, { linePlotReserve } from './HardwarePlot.svelte';
	import { hardwareSlots, headlineLabel, HARDWARE_GRAINS, type HardwareGrain } from './hardware-slots';
	import { useHardwareSelection } from './hardware-selection.svelte';
	import type { ReadyWork } from './ready-work';
	import { processorUse, taskSpend } from './task-resource-series';

	type PanelId = 'task-cpu' | 'shard-elapsed' | 'processor-use';
	let { id, answer, rows, calendar, chart, rule, notes, polarity, limitCores }: {
		id: PanelId; answer: Answer; rows: readonly ReadyWork[]; calendar: readonly string[];
		chart: ChartConfig; rule: ModelRule; notes: readonly string[]; polarity: MovementPolarity; limitCores: number;
	} = $props();
	const definitions = {
		'task-cpu': { title: 'Task CPU across jobs', unit: 'CPU-h', help: [
			'CPU-hours add active processor time, including helpers inside the task.',
			'The total grows with the number of items. Time per article compares one finished article or verdict.'] },
		'shard-elapsed': { title: 'Elapsed shard time', unit: 'shard-h', help: [
			'Shard-hours add elapsed clock time across measured shards.',
			'Shards can overlap, so the total is not how long the run took to finish.'] },
		'processor-use': { title: 'Processor use', unit: 'cores', help: [
			'Task cores are CPU seconds divided by elapsed seconds, shown for the median shard. This is not peak parallelism.',
			'Outside the task is whole-runner cores minus task cores on shards that recorded both. It does not name a process.'] }
	} as const;
	const definition = $derived(definitions[id]);
	let grain = $state<HardwareGrain>('run');
	let job = $state('');
	const jobs = $derived([...new Set(rows.map((row) => row.job))].sort());
	const selectedJob = $derived(jobs.includes(job) ? job : '');
	const visibleRows = $derived(selectedJob ? rows.filter((row) => row.job === selectedJob) : rows);
	const stacked = $derived(id === 'task-cpu' || id === 'shard-elapsed');
	const jobName = (one: string) => one.split('/')
		.map((part) => part.replace(/^judge-/, '').replace(/-judge$/, '').replaceAll('-', ' ')).join(' / ');
	const jobToken = (one: string): ChartToken => FLEET_PALETTE[jobs.indexOf(one) % FLEET_PALETTE.length];
	const jobItems = $derived([
		{ value: '', shown: 'All jobs', spoken: 'All jobs' },
		...jobs.map((one) => ({ value: one, shown: jobName(one), spoken: jobName(one),
			swatch: stacked ? `var(${jobToken(one)})` : null }))
	]);
	const slots = $derived(hardwareSlots(visibleRows, calendar, grain, (row) => row));
	const numeric = (value: number) => formatNumber(value, chart.number_format, { si: false });
	const printed = (value: number) => `${numeric(value)} ${definition.unit}`;
	const fact = (label: string, value: string, token?: ChartToken): ReadoutLine =>
		({ label, value, swatch: token ? `var(${token})` : null });
	const measures = $derived.by(() => {
		const seriesOf = (label: string, token: ChartToken, values: readonly (number | null)[],
			more: Partial<SeriesInput> = {}): SeriesInput => ({
			label, token, unit: ` ${definition.unit}`, ...more,
			points: slots.map((slot, index) => ({ date: slot.date, key: slot.key, value: values[index] }))
		});
		if (id === 'processor-use') {
			const readings = slots.map((slot) => processorUse(slot.rows));
			return {
				values: readings.map((row) => row.task),
				series: [
					seriesOf('Task CPU', '--chart-measure', readings.map((row) => row.task)),
					seriesOf('Whole runner', '--chart-thermal-violet', readings.map((row) => row.runner)),
					seriesOf('Outside the task', '--chart-run-planned', readings.map((row) => row.outside),
						{ dash: '4 3', marker: 'open' })
				],
				facts: readings.map((row) => [
					...(row.runnerShare === null ? [] : [fact('Task CPU share', `${numeric(row.runnerShare)}% of each shard's ` +
						`allowed processors${row.allowed.length === 1 ? ` (${row.allowed[0]})` : ''}`)]),
					...(row.throttled === null ? [] : [fact('Median throttle events', numeric(row.throttled))]),
					...(row.steal === null ? [] : [fact('Peak host steal', `${numeric(row.steal)}%`, '--chart-run-warning')])
				])
			};
		}
		const readings = slots.map((slot) => taskSpend(slot.rows, id === 'task-cpu' ? 'cpuSeconds' : 'elapsedSeconds'));
		return {
			values: readings.map((row) => row.total),
			series: jobs.filter((one) => !selectedJob || selectedJob === one).map((one) =>
				seriesOf(jobName(one), jobToken(one), readings.map((row) => row.byJob.get(one) ?? null))),
			facts: readings.map((row, index) => [
				fact('Measured shards', `${row.measured} of ${slots[index].rows.length}`),
				...(row.total === null ? [] : [fact('Total', printed(row.total))])
			])
		};
	});
	const movement = $derived(slots.map((slot, index) =>
		({ day: slot.date, value: measures.values[index], label: headlineLabel(slots, index) })));
	const selection = useHardwareSelection(() => slots, (index) => measures.values[index] != null);
	const active = $derived(selection.active ?? -1);
	const limited = $derived(id === 'processor-use');
	const key = $derived([
		...measures.series.flatMap((one) => {
			const value = one.points[active]?.value;
			return value == null ? [] : [fact(one.label, printed(value), one.token)];
		}),
		...(limited ? [{ ...fact('Processor limit', printed(limitCores), '--chart-context-limit'), mark: 'dash' as const }] : [])
	]);
	const reserve = $derived(stacked ? { width: chart.width_px, height: chart.height_px, record: true }
		: linePlotReserve(chart));
</script>

<Panel {id} title="{definition.title} ({definition.unit})" heading="h3" help={definition.help} state={stateOf(answer)} partialNotes={notes} reserved={reserve}>
	{#snippet actions()}
		<SlidingGroove name="{id}-grain" ariaLabel="{definition.title} grain" options={HARDWARE_GRAINS} value={grain}
			onChange={(value) => { grain = value; selection.clear(); }} />
	{/snippet}
	{#snippet filters()}
		{#if jobs.length > 0}
			<fieldset class="job">
				<legend class="sr-only">Filter by job</legend>
				<ChoiceTiles pill name="{id}-job" tileAttribute="data-job" items={jobItems} selected={selectedJob}
					onChange={(value) => { job = value; selection.clear(); }} />
			</fieldset>
		{/if}
	{/snippet}
	{#if measures.values.some((value) => value !== null)}
		<HeadlineMetric series={movement} index={active} formatValue={printed}
			extraMeta={limited ? `${slots[active]?.rows.length ?? 0} recorded shards` : undefined}
			pinnedDay={selection.heldDay} pinnedLabel={selection.heldLabel} onClearPin={selection.clear} {polarity} />
		<HardwarePlot name={id} label="{definition.title}, {grain === 'run' ? 'by run' : 'by UTC day'}"
			{chart} {slots} {selection} series={measures.series} events={measures.facts}
			{rule} valueFormat={numeric} {stacked} extent={limited ? [limitCores] : undefined}>
			{#snippet overlay(geometry)}
				{#if limited}
					{@const at = geometry.axis.scale(limitCores)}
					<line x1={geometry.frame.left} x2={geometry.frame.right} y1={at} y2={at}
						stroke="var(--chart-context-limit)" stroke-dasharray="2 2" data-processor-limit />
				{/if}
			{/snippet}
		</HardwarePlot>
		<CompactChartKey groups={[key, measures.facts[active] ?? []]} subject={definition.title} />
	{:else}
		<p>No verified readings for this comparison in the selected window.</p>
	{/if}
</Panel>

<style>
	.job { min-inline-size: 0; margin: 0; padding: 0; border: 0; }
</style>
