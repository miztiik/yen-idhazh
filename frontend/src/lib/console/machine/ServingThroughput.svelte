<script lang="ts">
	/** Compare recorded serving rates between processors and L3 capacities, one trace per kind of work. */
	import ChoiceTiles from '$lib/components/ChoiceTiles.svelte';
	import Panel from '$lib/components/Panel.svelte';
	import PinChip from '$lib/components/PinChip.svelte';
	import SlidingGroove from '$lib/components/SlidingGroove.svelte';
	import type { ModelRule } from '$lib/charts/d3/model-rule';
	import type { MovementPolarity } from '$lib/charts/theme';
	import { rowsOf, stateOf, type Answer } from '$lib/console/voices/record';
	import { dayMonth, shortDate } from '$lib/format';
	import { formatNumber } from '$lib/number-format';
	import type { ChartConfig } from '$lib/server/config';
	import { linePlotReserve } from './HardwarePlot.svelte';
	import { useHardwareSelection } from './hardware-selection.svelte';
	import { cohortCoreDays, cohortDays, recordedProcessors, SERVING_PHASES, servingCohorts, servingExtremes } from './serving-cohorts';
	import ServingPhaseColumn from './ServingPhaseColumn.svelte';
	import { DIGEST_PIPELINE } from './serving-speed';
	import { SERVING_PHASE_WORDS, servingProcessors, servingWorks, type ShownProcessor } from './serving-traces';

	let { hosts, serving, readyWork, calendar, chart, limit, notes, rule, polarity }: {
		hosts: Answer; serving: Answer; readyWork: Answer; calendar: readonly string[]; chart: ChartConfig;
		limit: number; notes: readonly string[]; rule: ModelRule; polarity: MovementPolarity;
	} = $props();

	const views = [{ value: 'lanes', label: 'L3 tier lanes' }, { value: 'raw', label: 'Combined raw' }] as const;
	let view = $state<'lanes' | 'raw'>('lanes');
	let choice = $state<readonly string[] | null>(null);

	const format = (value: number) => formatNumber(value, chart.number_format, { si: false });
	const cohorts = $derived(servingCohorts(rowsOf(hosts), rowsOf(serving), calendar, rowsOf(readyWork)));
	const ends = $derived(servingExtremes(cohorts, limit));
	// Named from every recorded processor, so a colour does not move when a pill is turned off.
	const processors = $derived(servingProcessors(recordedProcessors(rowsOf(hosts)), chart.number_format));
	const works = $derived(servingWorks(cohorts));
	const picked = $derived.by(() => {
		const known = choice?.filter((key) => ends.order.includes(key)) ?? [];
		return known.length > 0 ? known : ends.shown;
	});
	const shown: ShownProcessor[] = $derived(ends.order.filter((key) => picked.includes(key))
		.map((key) => ({ ...processors.get(key)!, cohorts: cohorts.filter((cohort) => cohort.processor === key) })));
	const shownWorks = $derived([...works.values()].filter((work) =>
		shown.some((processor) => processor.cohorts.some((cohort) => cohort.work === work.key))));
	const digestShown = $derived(shown.some((processor) => processor.cohorts.some((cohort) => cohort.pipeline === DIGEST_PIPELINE)));

	const pills = $derived(ends.order.map((key) => {
		const { name, colour } = processors.get(key)!;
		const ranked = ends.ranks.get(key);
		// A judge's rate is not a Digest rate, so its pill names the work.
		const work = ranked && ranked.reference.pipeline !== DIGEST_PIPELINE
			? ` \u00b7 ${works.get(ranked.reference.work)!.name}` : '';
		const figure = ranked ? `${format(ranked.rate)} tok/s` : undefined;
		return { value: key, shown: name + work, spoken: `${name}${work} ${figure ?? ''}`, figure, swatch: colour };
	}));

	/** At least one processor stays on. */
	function toggle(key: string) {
		const next = picked.includes(key) ? picked.filter((other) => other !== key) : [...picked, key];
		if (next.length > 0) choice = next;
	}

	const slots = $derived(calendar.map((date) => ({ key: date, date, runId: null })));
	const measuredDays = $derived(new Set(shown.flatMap((processor) =>
		processor.cohorts.flatMap((cohort) => cohort.samples.map((sample) => sample.date)))));
	const selection = useHardwareSelection(() => slots, (index) => measuredDays.has(slots[index]?.date));
	const selectedDay = $derived(slots[selection.active ?? -1]?.date);

	const traces = $derived(shown.flatMap((processor) => [...processor.cohorts]
		.sort((a, b) => works.get(a.work)!.rank - works.get(b.work)!.rank)
		.map((cohort) => ({
			key: cohort.key, processor, work: works.get(cohort.work)!, cores: cohortCoreDays(cohort),
			rates: SERVING_PHASES.map((phase) => ({ phase, days: cohortDays(cohort, phase) }))
		}))));
	// One line per processor and kind of work that has a reading on the selected day.
	const readout = $derived(traces.flatMap(({ key, processor, work, cores, rates }) => {
		const values = rates.flatMap(({ phase, days }) => {
			const day = selectedDay === undefined ? undefined : days.get(selectedDay);
			return day === undefined ? [] : [`${SERVING_PHASE_WORDS[phase].name} ${format(day.value)}`];
		});
		if (values.length === 0) return [];
		const figures = [`${values.join(' \u00b7 ')} tok/s`];
		const sampled = cores.get(selectedDay!);
		if (sampled !== undefined) figures.push(`${format(sampled.value)} cores`);
		else if (readyWork === 'pending') figures.push('Reading process counters');
		return [{ key, colour: processor.colour, values: figures.join(' \u00b7 '), label: `${processor.name} \u00b7 ${work.name}` }];
	}));

	const primary = $derived(stateOf(hosts) === 'ready' ? stateOf(serving) : stateOf(hosts));
	const help = $derived([
		`Each pill shows that processor's middle ${ends.phase ?? 'decode'} rate over the window. The fastest and slowest start turned on.`,
		'Lines are each day\'s middle value (P50). Thin lines and hover text give the slowest 1% (P1).',
		'Model cores are model-server CPU time divided by ready-work time.',
		'The rates describe the work the pipeline recorded, not a CPU benchmark.'
	]);
</script>

<Panel id="serving-throughput" title="Model server cores and serving throughput by L3 cache" heading="h3"
	{help} state={primary} partialNotes={notes} reserved={linePlotReserve(chart)}>
	{#snippet actions()}
		<SlidingGroove name="serving-view" ariaLabel="Serving throughput view" options={views} value={view} onChange={(value) => view = value} />
	{/snippet}
	{#snippet filters()}
		<fieldset class="processors">
			<legend class="sr-only">Processors</legend>
			<ChoiceTiles pill name="serving-processors" tileAttribute="data-serving-processor"
				items={pills} selected={picked} onChange={toggle} />
		</fieldset>
	{/snippet}
	{#if shown.length > 0}
		<ul class="works" aria-label="Line styles">
			{#each shownWorks as work (work.key)}
				<li>
					<svg width="20" height="8" viewBox="0 0 20 8" aria-hidden="true">
						<path d="M1 4h18" stroke="currentColor" stroke-width="1.6" stroke-dasharray={work.dash || undefined} />
					</svg>
					{work.kind} &middot; {work.model ?? 'model not recorded'}
				</li>
			{/each}
			{#if view === 'lanes' && digestShown}
				<li>
					<svg width="20" height="8" viewBox="0 0 20 8" aria-hidden="true">
						<path d="M1 4h18" stroke="currentColor" stroke-width="1" />
					</svg>
					Slowest 1% (Digest)
				</li>
			{/if}
		</ul>
		{#if selectedDay}
			<p class="day">
				{#if selection.held !== null}<PinChip label={dayMonth(selectedDay)} onClear={selection.clear} />{/if}
				{shortDate(selectedDay)} UTC
			</p>
		{/if}
		<div class="phases">
			{#each SERVING_PHASES as phase (phase)}
				<ServingPhaseColumn {phase} {view} processors={shown} {works} {slots} {selection} {chart} {rule} {polarity} />
			{/each}
		</div>
		<div class="strip" data-serving-core-readout>
			{#each readout as row (row.key)}
				<p>
					<span class="name"><span class="swatch" aria-hidden="true" style:background={row.colour}></span>{row.label}</span>
					<strong>{row.values}</strong>
				</p>
			{:else}
				<p>No serving readings for this selection.</p>
			{/each}
		</div>
	{:else if primary === 'ready'}
		<p>No serving rates are paired with a recorded processor and L3 capacity in this window.</p>
	{/if}
</Panel>

<style>
	.processors { min-inline-size: 0; margin: 0; padding: 0; border: 0; }
	.works {
		display: flex; flex-wrap: wrap; gap: var(--space-1) var(--space-3); margin: 0; padding: 0; list-style: none;
		font-size: var(--console-small-size, var(--text-xs)); color: var(--color-text-secondary);
	}
	.works li { display: flex; align-items: center; gap: var(--space-1); }
	.day {
		display: flex; flex-wrap: wrap; align-items: baseline; gap: var(--space-1) var(--space-2); margin: 0;
		font-size: var(--console-small-size, var(--text-xs)); color: var(--color-text-secondary);
	}
	.phases { display: grid; gap: var(--space-4); grid-template-columns: repeat(2, minmax(0, 1fr)); }
	.strip {
		display: grid; gap: var(--space-1); padding: var(--space-2) var(--space-3);
		border: 1px solid var(--color-rule); border-radius: var(--console-panel-radius);
		background: var(--color-surface-sunken); font-size: var(--console-small-size, var(--text-xs));
	}
	.strip p { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-1) var(--space-2); margin: 0; color: var(--color-text-secondary); }
	.strip strong { margin-inline-start: auto; color: var(--color-text); font-variant-numeric: tabular-nums; }
	.name { display: flex; align-items: center; gap: var(--space-2); min-inline-size: 0; }
	.swatch { flex: none; inline-size: 0.5rem; aspect-ratio: 1; border-radius: var(--radius-full); }
	@media (max-width: 48rem) { .phases { grid-template-columns: minmax(0, 1fr); } }
</style>
