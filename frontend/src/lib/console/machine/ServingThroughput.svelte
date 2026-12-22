<script lang="ts">
	/** Compare actual serving rates within each processor/cache and workload/model trace. */
	import Panel from '$lib/components/Panel.svelte';
	import SlidingGroove from '$lib/components/SlidingGroove.svelte';
	import CompactChartKey from '$lib/components/CompactChartKey.svelte';
	import { FLEET_PALETTE } from '$lib/charts/fleet-identity';
	import type { SeriesInput } from '$lib/charts/d3/dateSeries';
	import { SERIES_TOKENS } from '$lib/console/series-tokens';
	import { rowsOf, stateOf, type Answer } from '$lib/console/voices/record';
	import { formatNumber } from '$lib/number-format';
	import type { ChartConfig } from '$lib/server/config';
	import HardwarePlot from './HardwarePlot.svelte';
	import HardwareSlotControl from './HardwareSlotControl.svelte';
	import { useHardwareSelection } from './hardware-selection.svelte';
	import { COUNCIL_PIPELINE } from './serving-speed';
	import { cohortDays, SERVING_PHASES, servingCohorts, servingExtremes } from './serving-cohorts';

	let { hosts, serving, calendar, chart, limit, notes }: {
		hosts: Answer; serving: Answer; calendar: readonly string[]; chart: ChartConfig;
		limit: number; notes: readonly string[];
	} = $props();
	let view = $state<'lanes' | 'overlay'>('lanes');
	const choices = [{ value: 'lanes', label: 'Phase lanes' }, { value: 'overlay', label: 'Overlay' }] as const;
	const cohorts = $derived(servingCohorts(rowsOf(hosts), rowsOf(serving), calendar));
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
	const lanes = $derived(SERVING_PHASES.map((phase) => {
		const traces = chosen.map((cohort) => ({
			days: cohortDays(cohort, phase),
			label: `${cohort.cpu}, ${format(cohort.cache / 2 ** 20)} MiB / ${cohort.pipeline === COUNCIL_PIPELINE
				? `Council ${cohort.task.replace(/^serve-/, '')}` : 'Digest'} / ${cohort.model ?? 'model not recorded'}`,
			token: FLEET_PALETTE[ends.processors.indexOf(cohort.processor) % FLEET_PALETTE.length],
			council: cohort.pipeline === COUNCIL_PIPELINE
		})).filter((trace) => trace.days.size > 0);
		const series: SeriesInput[] = traces.map(({ label, token, days, council }) => ({
			label, token, lineStyle: council ? 'dotted' : undefined,
			spreadLabels: { low: 'P10', high: 'P90' },
			points: slots.map(({ date }) => {
				const reading = days.get(date);
				return { date, value: reading?.value ?? null, spread: reading ? { low: reading.low, high: reading.high } : undefined };
			})
		}));
		return { phase, traces, series };
	}));
	const visible = $derived(view === 'lanes' ? lanes : lanes.filter(({ phase }) => phase === (ends.phase ??
		(lanes[1].series.length > 0 ? 'decode' : 'prefill'))));
	const primary = $derived(stateOf(hosts) === 'ready' ? stateOf(serving) : stateOf(hosts));
	const reserve = $derived({ width: chart.width_px, height: chart.height_px, record: true });
</script>

<Panel id="serving-throughput" title="Model serving throughput by processor and L3" heading="h3"
	note="The bands span the measured daily P10 to P90. These are observations of recorded work, not CPU benchmarks."
	state={primary} partialNotes={notes} reserved={reserve}>
	{#snippet actions()}
		<SlidingGroove name="serving-view" ariaLabel="Serving throughput view" options={choices} value={view} onChange={(value) => view = value} />
		<HardwareSlotControl {selection} unit="day" />
	{/snippet}
	{#if chosen.length > 0}
		<p data-lede>{ends.processors.length} of {ends.observed} measured processor/cache pairs.
			{ends.phase ? `Selected from the slow and fast ends of observed ${ends.phase} medians, not a ranking of processors.` :
				'Too few paired readings to select speed extremes; showing available pairs without ranking.'}</p>
		<div class="lanes" class:overlay={view === 'overlay'}>
			{#each visible as lane (lane.phase)}
				<div>
					<h4 style:--phase={`var(${paints[lane.phase]})`}>{labels[lane.phase]}</h4>
					<HardwarePlot name="serving-{lane.phase}" label="{labels[lane.phase]} tokens per second by processor, workload and model"
						{chart} {slots} {selection} series={lane.series} valueFormat={rate}
						empty="No paired token and second readings for this phase." />
					{#if lane.traces.length > 0}
						<CompactChartKey subject={labels[lane.phase]} groups={[lane.traces.map((trace) => {
							const day = slots[selection.active ?? -1]?.date;
							const reading = day ? trace.days.get(day) : undefined;
							return { label: trace.label, swatch: `var(${trace.token})`,
								value: reading ? `${rate(reading.value)} / ${reading.count} servers` : 'Not recorded',
								mark: trace.council ? 'dash' as const : undefined };
						})]} />
					{/if}
				</div>
			{/each}
		</div>
	{:else if primary === 'ready'}
		<p>No serving rates are paired with a recorded processor and L3 capacity in this window.</p>
	{/if}
</Panel>

<style>
	.lanes { display: grid; gap: var(--space-4); grid-template-columns: repeat(2, minmax(0, 1fr)); }
	.lanes.overlay { grid-template-columns: minmax(0, 1fr); }
	h4 { color: var(--phase); }
	@media (max-width: 48rem) { .lanes { grid-template-columns: minmax(0, 1fr); } }
</style>
