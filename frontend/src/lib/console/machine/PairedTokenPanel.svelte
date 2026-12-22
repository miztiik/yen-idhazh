<script lang="ts">
	/** Compare paired token counts on independent scales, with the native fixed-history warnings. */
	import type { Snippet } from 'svelte';
	import Panel from '$lib/components/Panel.svelte';
	import HeadlineMetric from '$lib/components/HeadlineMetric.svelte';
	import CompactChartKey from '$lib/components/CompactChartKey.svelte';
	import SlidingGroove from '$lib/components/SlidingGroove.svelte';
	import type { ModelRule } from '$lib/charts/d3/model-rule';
	import type { SeriesInput } from '$lib/charts/d3/dateSeries';
	import { SERIES_TOKENS } from '$lib/console/series-tokens';
	import { stateOf, type Answer } from '$lib/console/voices/record';
	import { formatNumber } from '$lib/number-format';
	import type { ChartConfig } from '$lib/server/config';
	import type { TokenDeviationRules } from '$lib/data/token-deviation-query';
	import type { ReadWriteMetric } from '$lib/console/route-console';
	import type { TokenHistory } from '$lib/console/queries/token-deviations';
	import type { Range } from '$lib/console/queries/window';
	import type { RunTokenWork } from '$lib/charts/machine';
	import HardwarePlot from './HardwarePlot.svelte';
	import { tokenAssessmentKey, tokenDeviationReading } from './token-deviations';
	import type { HardwareSelection } from './hardware-selection.svelte';
	import type { HardwareGrain, HardwareSlot } from './hardware-slots';

	let { answer, chart, slots, selection, values, grain, rule, notes, history, historyRange, deviations, initialMetric, controls }: {
		answer: Answer; chart: ChartConfig; slots: readonly HardwareSlot[]; selection: HardwareSelection;
		values: readonly (RunTokenWork | undefined)[]; grain: HardwareGrain; rule: ModelRule;
		notes: readonly string[]; history: TokenHistory | null; historyRange: Range | null;
		deviations: TokenDeviationRules; initialMetric: ReadWriteMetric; controls: Snippet<[string]>;
	} = $props();
	const metrics = [{ value: 'total', label: 'Total' }, { value: 'median', label: 'Median per article' }] as const;
	// svelte-ignore state_referenced_locally
	let metric = $state<ReadWriteMetric>(initialMetric);
	const active = $derived(selection.active ?? -1);
	const numeric = (value: number) => formatNumber(value, chart.number_format, { si: false });
	const tickTokens = (value: number) => formatNumber(value, chart.number_format);
	const tokens = (value: number) => `${formatNumber(value, chart.number_format, { exact: Number.isInteger(value), si: false })} tokens`;
	const assessments = $derived(new Map((history?.readings ?? []).map((row) =>
		[tokenAssessmentKey(row.date, row.runId, row.metric, row.trace), row])));
	const lanes = $derived.by(() => (['read', 'written'] as const).map((trace) => {
		const label = trace === 'read' ? 'Read' : 'Written';
		const token = trace === 'read' ? SERIES_TOKENS['hardware-read'] : SERIES_TOKENS['hardware-written'];
		const points = slots.map((slot, index) => ({ date: slot.date, key: slot.key, value: values[index]?.[metric][trace] ?? null }));
		const series: SeriesInput[] = [{ label, token, unit: ' tokens', points }];
		const verdicts = slots.map((slot, index) => {
			const run = values[index];
			if (grain !== 'run' || run === undefined || slot.runId === null) return null;
			const reading = tokenDeviationReading(run, metric, trace, history, assessments, deviations, tokens, numeric);
			const baseline = assessments.get(tokenAssessmentKey(run.date, run.runId, metric, trace))?.priorMean;
			return { ...reading, above: baseline !== null && baseline !== undefined && run[metric][trace]! > baseline };
		});
		const facts = values.map((run, index) => run === undefined ? [] : [
			{ label: 'Paired articles', value: `${run.measured} of ${run.recorded}`, swatch: null },
			...(verdicts[index] ? [verdicts[index]!.line] : [])
		]);
		return { trace, label, token, series, points, verdicts, facts,
			movement: points.map((pt) => ({ day: pt.date, value: pt.value })) };
	}));
	const reserve = $derived({ width: chart.width_px, height: chart.height_px, record: true });
</script>

<Panel id="read-against-written" title="What a run reads against what it writes" heading="h3"
	note="The two scales are independent. Read includes cached prompts. Only articles with both token counts qualify."
	state={stateOf(answer)} partialNotes={notes} reserved={reserve}>
	{#snippet actions()}
		{@render controls('read-against-written')}
	{/snippet}
	{#if values.some((entry) => (entry?.measured ?? 0) > 0)}
		<SlidingGroove name="model-token-metric" ariaLabel="Token measure" options={metrics}
			value={metric} onChange={(value) => metric = value} />
		<p data-token-deviation-rule>
			{#if grain === 'run'}
				Warnings use more than {deviations.multiplier} sample standard deviations from up to {deviations.historyRuns}
				earlier matching runs; at least {deviations.minimumRuns} are required. Settings-change days are unassessed.
			{:else}
				The fixed-history warning applies to individual runs, not UTC-day totals.
			{/if}
			{#if historyRange}The query drawer describes the displayed token inputs, not the separate fixed warning history
				({historyRange.from} through {historyRange.to} UTC). Refresh all telemetry rereads both.{/if}
		</p>
		<div class="halves">
			{#each lanes as lane (lane.trace)}
				<div>
					<h4 style:--phase={`var(${lane.token})`}>{lane.label}</h4>
					<HeadlineMetric series={lane.movement} index={active} emptyText="Not recorded"
						formatValue={tokens} />
					<HardwarePlot name="paired-{lane.trace}" label="{lane.label}: {metric === 'total' ? `total tokens per ${grain}` : `median tokens per article, by ${grain}`}" {chart} {slots}
						{selection} series={lane.series} events={lane.facts} {rule} valueFormat={tickTokens}>
						{#snippet marks(geometry)}
							{#each lane.verdicts as verdict, index (slots[index].key)}
								{@const value = lane.points[index].value}
								{#if verdict?.warning && value !== null}
									{@const x = geometry.columns[index]}
									{@const y = geometry.axis.scale(value)}
									<path d={`M${x} ${verdict.above ? y - 9 : y + 9}l4 ${verdict.above ? 6 : -6}h-8Z`}
										fill="var(--band-medium)" data-token-deviation={verdict.above ? 'above' : 'below'} />
								{/if}
							{/each}
						{/snippet}
					</HardwarePlot>
					<CompactChartKey groups={[lane.facts[active] ?? []]} subject={lane.label} />
				</div>
			{/each}
		</div>
	{:else}<p>No paired token counts recorded in this window.</p>{/if}
</Panel>

<style>
	.halves { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--space-4); }
	h4 { color: var(--phase); }
	@media (max-width: 48rem) { .halves { grid-template-columns: minmax(0, 1fr); } }
</style>
