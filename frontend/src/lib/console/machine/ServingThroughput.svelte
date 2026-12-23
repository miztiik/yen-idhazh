<script lang="ts">
	/** Compare actual serving rates within each processor/cache and workload/model trace. */
	import Panel from '$lib/components/Panel.svelte';
	import SlidingGroove from '$lib/components/SlidingGroove.svelte';
	import CompactChartKey from '$lib/components/CompactChartKey.svelte';
	import { FLEET_PALETTE } from '$lib/charts/fleet-identity';
	import type { SeriesInput } from '$lib/charts/d3/dateSeries';
	import { SERIES_TOKENS } from '$lib/console/series-tokens';
	import { rowsOf, stateOf, type Answer } from '$lib/console/voices/record';
	import PinChip from '$lib/components/PinChip.svelte';
	import { dayMonth, shortDate } from '$lib/format';
	import { formatNumber } from '$lib/number-format';
	import type { ChartConfig } from '$lib/server/config';
	import HardwarePlot, { linePlotReserve } from './HardwarePlot.svelte';
	import { useHardwareSelection } from './hardware-selection.svelte';
	import { COUNCIL_PIPELINE } from './serving-speed';
	import { cohortCoreDays, cohortDays, SERVING_PHASES, servingCohorts, servingExtremes } from './serving-cohorts';

	let { hosts, serving, readyWork, calendar, chart, limit, notes }: {
		hosts: Answer; serving: Answer; readyWork: Answer; calendar: readonly string[]; chart: ChartConfig;
		limit: number; notes: readonly string[];
	} = $props();
	let view = $state<'lanes' | 'overlay'>('lanes');
	const choices = [{ value: 'lanes', label: 'Phase lanes' }, { value: 'overlay', label: 'Overlay' }] as const;
	const cohorts = $derived(servingCohorts(rowsOf(hosts), rowsOf(serving), calendar, rowsOf(readyWork)));
	const ends = $derived(servingExtremes(cohorts, limit));
	const chosen = $derived(cohorts.filter((cohort) => ends.processors.includes(cohort.processor))
		.sort((a, b) => ends.processors.indexOf(a.processor) - ends.processors.indexOf(b.processor) ||
			a.work.localeCompare(b.work)));
	const slots = $derived(calendar.map((date) => ({ key: date, date, runId: null })));
	const measuredDays = $derived(new Set(chosen.flatMap((cohort) => cohort.samples.map((s) => s.date))));
	const selection = useHardwareSelection(() => slots, (index) => measuredDays.has(slots[index]?.date));
	const labels = { prefill: 'Prefill', decode: 'Decode' } as const;
	const paints = { prefill: SERIES_TOKENS['hardware-read'], decode: SERIES_TOKENS['hardware-written'] };
	const format = (value: number) => formatNumber(value, chart.number_format, { si: false });
	const rate = (value: number) => `${format(value)} tokens/s`;
	const identityOf = (cohort: (typeof chosen)[number]) => ({
		host: `${cohort.cpu}, ${format(cohort.cache / 2 ** 20)} MiB L3`,
		work: `${cohort.pipeline === COUNCIL_PIPELINE ? `Council ${cohort.task.replace(/^serve-/, '')}` : 'Digest'} / ${cohort.model ?? 'model not recorded'}`,
		token: FLEET_PALETTE[ends.processors.indexOf(cohort.processor) % FLEET_PALETTE.length]
	});
	const sampledCores = $derived(chosen.map((cohort) => ({ ...identityOf(cohort), days: cohortCoreDays(cohort) })));
	const selectedDay = $derived(slots[selection.active ?? -1]?.date);
	const coreKey = $derived(sampledCores.map(({ host, work, token, days }) => {
		const value = selectedDay === undefined ? undefined : days.get(selectedDay);
		return { label: `${host} / ${work}`, swatch: `var(${token})`,
			value: value === undefined ? readyWork === 'pending' ? 'Reading process counters' : 'Not recorded'
				: `${format(value.value)} cores / ${value.count} paired tasks` };
	}));
	const lanes = $derived(SERVING_PHASES.map((phase) => {
		const traces = chosen.map((cohort) => ({
			days: cohortDays(cohort, phase),
			processor: cohort.processor,
			...identityOf(cohort),
			council: cohort.pipeline === COUNCIL_PIPELINE
		})).filter((trace) => trace.days.size > 0);
		const series = (showBands: boolean, selected = traces): SeriesInput[] => selected.map(({ host, work, token, days, council }) => ({
			label: showBands ? work : `${host} / ${work}`, token: showBands ? paints[phase] : token, lineStyle: council ? 'dotted' : undefined,
			unit: ' tokens/s',
			spreadLabels: showBands ? { low: 'P10', high: 'P90' } : undefined,
			points: slots.map(({ date }) => {
				const reading = days.get(date);
				return { date, value: reading?.value ?? null,
					spread: reading && showBands ? { low: reading.low, high: reading.high } : undefined };
			})
		}));
		const plots = view === 'overlay'
			? [{ key: 'all', label: '', traces, points: series(false) }]
			: ends.processors.flatMap((processor) => {
				const selected = traces.filter((trace) => trace.processor === processor);
				return selected.length === 0 ? [] : [{ key: processor, label: selected[0].host, traces: selected, points: series(true, selected) }];
			});
		const ceiling = traces.reduce((max, trace) => [...trace.days.values()].reduce((hi, day) =>
			Math.max(hi, view === 'lanes' ? day.high : day.value), max), 0);
		return { phase, plots, ceiling };
	}));
	const primary = $derived(stateOf(hosts) === 'ready' ? stateOf(serving) : stateOf(hosts));
	const reserve = $derived(linePlotReserve(chart));
	const HELP = [
		'Phase lanes show each day from P10 to P90, and Overlay shows the medians.',
		'Both describe the work the pipeline recorded, not a CPU benchmark.'
	];
</script>

<Panel id="serving-throughput" title="Model serving throughput by processor and L3" heading="h3"
	help={HELP} state={primary} partialNotes={notes} reserved={reserve}>
	{#snippet actions()}
		<SlidingGroove name="serving-view" ariaLabel="Serving throughput view" options={choices} value={view} onChange={(value) => view = value} />
	{/snippet}
	{#if chosen.length > 0}
		<p data-lede>{ends.processors.length} of {ends.observed} measured processor/cache pairs.
			{ends.phase ? `Selected from the slow and fast ends of observed ${ends.phase} medians, not a ranking of processors.` :
				'Too few paired readings to select speed extremes; showing available pairs without ranking.'}</p>
		{#if selectedDay}
			<p class="serving-date">
				{#if selection.held !== null}<PinChip label={dayMonth(selectedDay)} onClear={selection.clear} />{/if}
				{shortDate(selectedDay)} UTC
			</p>
		{/if}
		<div class="lanes">
			{#each lanes as lane (lane.phase)}
				<div>
					<h4 style:--phase={`var(${paints[lane.phase]})`}>{labels[lane.phase]} (tokens/s)</h4>
					{#if lane.plots.length === 0}<p>No paired token and second readings for this phase.</p>{/if}
					{#each lane.plots as plot, index (plot.key)}
						{#if plot.label}<p class="processor">{plot.label}</p>{/if}
						<HardwarePlot name="serving-{lane.phase}-{index}" label="{labels[lane.phase]} tokens per second by processor, workload and model"
							{chart} {slots} {selection} series={plot.points} valueFormat={format} floor={lane.ceiling}
							empty="No paired token and second readings for this phase." />
						{#if plot.traces.length > 0}
							<CompactChartKey subject={labels[lane.phase]} groups={[plot.traces.map((trace) => {
								const day = slots[selection.active ?? -1]?.date;
								const reading = day ? trace.days.get(day) : undefined;
								return { label: view === 'overlay' ? `${trace.host} / ${trace.work}` : trace.work,
									swatch: `var(${view === 'overlay' ? trace.token : paints[lane.phase]})`,
									value: reading ? `${rate(reading.value)} / ${reading.count} servers` : 'Not recorded',
									mark: trace.council ? 'dash' as const : undefined };
							})]} />
						{/if}
					{/each}
				</div>
			{/each}
		</div>
		<div data-serving-core-readout>
			<h4>Model server cores</h4>
			<p>Median of measured model-server process CPU divided by the matching ready-work elapsed time, not whole-task CPU.</p>
			<CompactChartKey subject={selectedDay ?? 'Model server cores'} groups={[coreKey]} />
		</div>
	{:else if primary === 'ready'}
		<p>No serving rates are paired with a recorded processor and L3 capacity in this window.</p>
	{/if}
</Panel>

<style>
	.lanes { display: grid; gap: var(--space-4); grid-template-columns: repeat(2, minmax(0, 1fr)); }
	h4 { color: var(--phase); }
	.processor { color: var(--color-text-secondary); }
	.serving-date { display: flex; flex-wrap: wrap; align-items: baseline; gap: var(--space-1) var(--space-2);
		color: var(--color-text-secondary); font-size: var(--console-small-size, var(--text-xs)); }
	@media (max-width: 48rem) { .lanes { grid-template-columns: minmax(0, 1fr); } }
</style>
