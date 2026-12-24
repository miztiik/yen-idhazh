<script lang="ts">
	/** Count recorded jobs by exact L3, per UTC day and per run of the chosen day. */
	import Panel from '$lib/components/Panel.svelte';
	import SlidingGroove from '$lib/components/SlidingGroove.svelte';
	import CompactChartKey from '$lib/components/CompactChartKey.svelte';
	import HeadlineMetric from '$lib/components/HeadlineMetric.svelte';
	import { fleetJobs } from '$lib/charts/fleet';
	import { fleetCacheView } from '$lib/charts/fleet-cache';
	import { machineKeys, machineRamp } from '$lib/charts/machine-colour';
	import type { MovementPolarity } from '$lib/charts/theme';
	import { shortDate } from '$lib/format';
	import { formatNumber } from '$lib/number-format';
	import { rowsOf, stateOf, type Answer } from '$lib/console/voices/record';
	import type { ChartConfig, ConsoleConfig } from '$lib/server/config';
	import HardwarePlot from './HardwarePlot.svelte';
	import PinChip from '$lib/components/PinChip.svelte';
	import { useHardwareSelection } from './hardware-selection.svelte';
	import { HARDWARE_GRAINS, type HardwareGrain } from './hardware-slots';
	import { placementSeries, runnerSlots } from './runner-placements';

	let { hosts, calendar, chart, knobs, recording, notes, polarity }: {
		hosts: Answer; calendar: readonly string[]; chart: ChartConfig;
		knobs: ConsoleConfig; recording: boolean; notes: readonly string[]; polarity: MovementPolarity;
	} = $props();
	const HELP = [
		'Each stack counts recorded runner jobs by L3 cache, including retries. These are placements, not unique machines.',
		'By run adds one stack per run on the chosen UTC day.'
	];
	let grain = $state<HardwareGrain>('run');
	const jobs = $derived(fleetJobs(rowsOf(hosts), [], true));
	const keys = $derived(machineKeys(jobs));
	const ramp = $derived(machineRamp(jobs.map((job) => ({ machine: keys(job), rate: job.rate })), {
		stops: knobs.machine_colour_stops, floor: knobs.machine_colour_floor_share
	}));
	const view = $derived(fleetCacheView(jobs, {
		ramp, start: calendar[0] ?? '', end: calendar.at(-1) ?? '',
		windowDays: calendar.length, minRows: knobs.fleet_min_rows, topKinds: knobs.fleet_top_kinds,
		numberFormat: chart.number_format, recording
	}));
	const days = $derived(runnerSlots(view, calendar, 'day'));
	const daySelection = useHardwareSelection(() => days, (index) => (days[index]?.rows.length ?? 0) > 0);
	const chosenDay = $derived(daySelection.restingSlot?.date ?? null);
	const runs = $derived(runnerSlots(view, chosenDay === null ? [] : [chosenDay], 'run'));
	const runSelection = useHardwareSelection(() => runs, (index) => (runs[index]?.rows.length ?? 0) > 0);
	const daySeries = $derived(placementSeries(view, days));
	const runSeries = $derived(placementSeries(view, runs));
	const dailyCounts = $derived(days.map(({ date, rows }) => ({ day: date, value: rows.length || null })));
	const readout = $derived(days[daySelection.active ?? -1]);
	const legend = $derived(view.rows.flatMap((row) => {
		const count = readout?.counts.get(row.key) ?? 0;
		return count > 0 ? [{ label: row.label, value: count, swatch: row.colour }] : [];
	}).sort((a, b) => b.value - a.value).map((row) => ({ ...row, value: String(row.value) })));
	const number = (value: number) => formatNumber(value, chart.number_format, { exact: true });
	const reserve = $derived({ width: chart.width_px, height: chart.height_px, record: true });
</script>

<Panel id="platform-mix" title="Which machines ran our jobs" heading="h3"
	help={HELP} state={recording ? stateOf(hosts) : 'quiet'} partialNotes={notes} reserved={reserve}>
	{#snippet actions()}
		<SlidingGroove name="runner-grain" ariaLabel="Runner placement grain" options={HARDWARE_GRAINS}
			value={grain} onChange={(value) => { grain = value; runSelection.clear(); }} />
	{/snippet}
	{#snippet headline()}
		{#if view.placements}
			<HeadlineMetric series={dailyCounts} index={daySelection.active ?? -1}
				pinnedDay={daySelection.heldDay} onClearPin={daySelection.clear}
				formatValue={(value) => `${number(value)} jobs`} {polarity} />
		{/if}
	{/snippet}
	{#if view.placements}
		<HardwarePlot name="runner-placements" label="Recorded jobs by reported L3 capacity, per UTC day"
			{chart} slots={days} series={daySeries} selection={daySelection} stacked integerTicks />
		<CompactChartKey groups={[legend]} subject={readout ? `${shortDate(readout.date)} UTC` : ''} />
		{#if grain === 'run'}
			<div class="run-title">
				<h4>{chosenDay ? `Runs on ${shortDate(chosenDay)} UTC` : 'Runs'}</h4>
				{#if runSelection.held !== null}
					<PinChip label={`Run ${runSelection.held + 1}`} onClear={runSelection.clear} />
				{/if}
			</div>
			<HardwarePlot name="runner-placements-by-run" label="Recorded jobs by reported L3 capacity, per run on the selected UTC day"
				{chart} slots={runs} series={runSeries} selection={runSelection} stacked integerTicks
				names={runs.map((_, index) => `Run ${index + 1}`)} empty="No placements with a run ID on this day." />
			{#if chosenDay}
				{@const unassigned = days[daySelection.picked ?? -1]?.rows.filter((job) => !job.runId).length ?? 0}
				{#if unassigned > 0}<p>{number(unassigned)} jobs without a run ID are counted in the day above.</p>{/if}
			{/if}
		{/if}
	{:else if stateOf(hosts) === 'ready'}
		<p>No runner placements recorded in this window.</p>
	{/if}
</Panel>

<style>
	.run-title { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); margin-block-start: var(--space-3); }
</style>
