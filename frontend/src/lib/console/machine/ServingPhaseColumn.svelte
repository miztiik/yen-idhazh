<script lang="ts">
	/** Show one serving phase: its headline rate, then each shown processor's daily rates. */
	import ChartMethod from '$lib/components/ChartMethod.svelte';
	import HeadlineMetric from '$lib/components/HeadlineMetric.svelte';
	import type { SeriesInput } from '$lib/charts/d3/dateSeries';
	import type { ModelRule } from '$lib/charts/d3/model-rule';
	import type { ChartToken, MovementPolarity } from '$lib/charts/theme';
	import { formatNumber } from '$lib/number-format';
	import type { ChartConfig } from '$lib/server/config';
	import HardwarePlot from './HardwarePlot.svelte';
	import type { HardwareSelection } from './hardware-selection.svelte';
	import type { HardwareSlot } from './hardware-slots';
	import { cohortCoreDays, cohortDays, referenceCohort, type ServingCohort, type ServingPhase } from './serving-cohorts';
	import { DIGEST_PIPELINE } from './serving-speed';
	import { SERVING_PHASE_WORDS, type ServingWork, type ShownProcessor } from './serving-traces';

	let { phase, view, processors, works, slots, selection, chart, rule, polarity }: {
		phase: ServingPhase; view: 'lanes' | 'raw'; processors: readonly ShownProcessor[];
		works: ReadonlyMap<string, ServingWork>; slots: readonly HardwareSlot[]; selection: HardwareSelection;
		chart: ChartConfig; rule: ModelRule; polarity: MovementPolarity;
	} = $props();

	const words = $derived(SERVING_PHASE_WORDS[phase]);
	const format = (value: number) => formatNumber(value, chart.number_format, { si: false });
	const rate = (value: number) => `${format(value)} tok/s`;

	// The plot draws settings changes; their sentences would repeat under every lane.
	const quiet = $derived('declined' in rule ? rule : { ...rule, note: null });

	const rows = $derived(processors.map((processor) => ({
		processor,
		traces: processor.cohorts.map((cohort) => {
			const both = { prefill: cohortDays(cohort, 'prefill'), decode: cohortDays(cohort, 'decode') };
			return { cohort, work: works.get(cohort.work)!, both, days: both[phase], cores: cohortCoreDays(cohort) };
		}).filter(({ days }) => days.size > 0).sort((a, b) => a.work.rank - b.work.rank)
	})).filter(({ traces }) => traces.length > 0));
	type Trace = { cohort: ServingCohort; work: ServingWork; days: ReturnType<typeof cohortDays>;
		both: Record<ServingPhase, ReturnType<typeof cohortDays>>; cores: ReturnType<typeof cohortCoreDays> };

	function coresOn({ cores }: Trace, date: string | undefined) {
		const day = date === undefined ? undefined : cores.get(date);
		return day === undefined ? '' : `${format(day.value)} cores`;
	}
	const facts = (...parts: readonly string[]) => parts.filter(Boolean).join(' \u00b7 ');

	/** Hovering one phase shows that day's other phase and cores too. */
	function shown(trace: Trace, date: string, slowest: boolean) {
		const phases = (['prefill', 'decode'] as const).flatMap((each) => {
			const day = trace.both[each].get(date);
			return day === undefined ? [] : [`${each} ${format(day.value)}`];
		});
		const day = trace.days.get(date);
		return [`${phases.join(' / ')} tok/s`, coresOn(trace, date),
			slowest && day ? `slowest ${phase} ${format(day.slowest)}` : ''].filter(Boolean).join(', ');
	}
	function middle(trace: Trace, label: string, token: ChartToken, slowest: boolean): SeriesInput {
		return { label, token, dash: trace.work.dash || undefined, unit: ' tok/s', marker: phase === 'decode' ? 'open' : 'filled',
			points: slots.map(({ date }) => ({ date, value: trace.days.get(date)?.value ?? null, shown: shown(trace, date, slowest) })) };
	}
	function slowestOf(trace: Trace, label: string, token: ChartToken): SeriesInput {
		return { label, token, dash: trace.work.dash || undefined, unit: ' tok/s', thin: true, marker: 'none',
			points: slots.map(({ date }) => ({ date, value: trace.days.get(date)?.slowest ?? null })) };
	}

	// Lanes draw a thin slowest line for Digest only; every other trace says it on hover.
	const plots = $derived(view === 'raw'
		? [{ key: 'all', row: null, series: rows.flatMap(({ processor, traces }) => traces.map((trace) =>
			middle(trace, `${processor.short} ${trace.work.family}`, processor.token, true))) }]
		: rows.map((row) => ({ key: row.processor.key, row, series: row.traces.flatMap((trace) =>
			trace.cohort.pipeline === DIGEST_PIPELINE
				? [middle(trace, trace.work.name, words.token, false), slowestOf(trace, `${trace.work.family} slowest 1%`, words.token)]
				: [middle(trace, trace.work.name, words.token, true)]) })));
	// One axis for the whole phase, so lanes compare by height.
	const extent = $derived(plots.flatMap(({ series }) => series.flatMap(({ points }) =>
		points.flatMap(({ value }) => value === null ? [] : [value]))));

	const focus = $derived(rows.length === 0 ? null : {
		processor: rows[0]!.processor,
		trace: rows[0]!.traces.find(({ cohort }) => cohort === referenceCohort(rows[0]!.processor.cohorts, phase))!
	});
	// Processors skip days, so the headline compares with the previous day this one was measured.
	const chosen = $derived(slots[selection.held ?? selection.inspected ?? -1]?.date);
	const history = $derived(slots.flatMap(({ date }) => {
		const value = focus?.trace.days.get(date)?.value ?? null;
		return value === null && date !== chosen ? [] : [{ day: date, value }];
	}));
	const index = $derived(chosen === undefined ? history.length - 1 : history.findIndex(({ day }) => day === chosen));
	const day = $derived(slots[selection.active ?? -1]?.date);

	function reading(traces: readonly Trace[]) {
		const trace = day === undefined ? undefined : traces.find(({ days }) => days.has(day));
		return trace === undefined ? 'No reading on this day'
			: facts(rate(trace.days.get(day!)!.value), coresOn(trace, day), trace.work.name);
	}
</script>

<div class="column" style:--phase={`var(${words.token})`} data-serving-phase={phase}>
	<h4>
		<ChartMethod label={`About ${words.name}`} text={words.name}>
			{#snippet children()}<p>{words.help}</p>{/snippet}
		</ChartMethod>
		<span>tokens/s</span>
	</h4>
	{#if focus === null}
		<p>No paired token and second readings for this phase.</p>
	{:else}
		<HeadlineMetric series={history} {index} {polarity} formatValue={rate} />
		<!-- Lanes give each processor's cores in its own heading. -->
		<p class="focus">{facts(focus.processor.name, focus.trace.work.name,
			view === 'raw' ? coresOn(focus.trace, history[index]?.day) : '')}</p>
		{#each plots as plot, at (plot.key)}
			<div class="lane">
				{#if plot.row}
					<p class="head">
						<span class="swatch" aria-hidden="true" style:background={plot.row.processor.colour}></span>
						<span>{plot.row.processor.name}</span>
						<strong data-serving-lane-reading>{reading(plot.row.traces)}</strong>
					</p>
				{/if}
				<HardwarePlot name="serving-{phase}-{plot.row ? at : 'all'}"
					label="{words.name} tokens per second, {plot.row ? plot.row.processor.name : 'by processor and work'}"
					{chart} {slots} {selection} series={plot.series} valueFormat={format} zero={false} {extent} omitMissing markPickedPoints
					rule={quiet} empty="No paired token and second readings for this phase." />
			</div>
		{/each}
	{/if}
</div>

<style>
	.column { display: grid; align-content: start; gap: var(--space-2); min-inline-size: 0; }
	h4 { display: flex; align-items: baseline; gap: var(--space-2); margin: 0; color: var(--phase); }
	h4 span { font-size: var(--console-small-size, var(--text-xs)); font-weight: 400; color: var(--color-text-tertiary); }
	p { margin: 0; }
	.focus, .head { font-size: var(--console-small-size, var(--text-xs)); color: var(--color-text-secondary); }
	.lane { min-inline-size: 0; padding-block-start: var(--space-2); border-block-start: 1px solid var(--color-rule); }
	.head { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-1) var(--space-2); }
	.head strong { margin-inline-start: auto; color: var(--color-text); font-variant-numeric: tabular-nums; }
	.swatch { flex: none; inline-size: 0.5rem; aspect-ratio: 1; border-radius: var(--radius-full); }
</style>
