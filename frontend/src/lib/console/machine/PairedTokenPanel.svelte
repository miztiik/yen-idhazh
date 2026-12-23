<script lang="ts">
	/** Compare paired token counts on independent scales, with the native fixed-history warnings. */
	import type { Snippet } from 'svelte';
	import Panel from '$lib/components/Panel.svelte';
	import HeadlineMetric from '$lib/components/HeadlineMetric.svelte';
	import CompactChartKey from '$lib/components/CompactChartKey.svelte';
	import type { ModelRule } from '$lib/charts/d3/model-rule';
	import type { SeriesInput } from '$lib/charts/d3/dateSeries';
	import type { MovementPolarity } from '$lib/charts/theme';
	import { SERIES_TOKENS } from '$lib/console/series-tokens';
	import { stateOf, type Answer } from '$lib/console/voices/record';
	import { formatNumber } from '$lib/number-format';
	import type { ChartConfig } from '$lib/server/config';
	import type { TokenDeviationRules } from '$lib/data/token-deviation-query';
	import type { TokenHistory } from '$lib/console/queries/token-deviations';
	import type { Range } from '$lib/console/queries/window';
	import type { RunTokenWork } from '$lib/charts/machine';
	import HardwarePlot from './HardwarePlot.svelte';
	import { tokenAssessmentKey, tokenDeviationReading } from './token-deviations';
	import type { HardwareSelection } from './hardware-selection.svelte';
	import type { HardwareGrain, HardwareSlot } from './hardware-slots';

	let { answer, chart, slots, selection, values, grain, rule, notes, history, historyRange, deviations, controls, polarity }: {
		answer: Answer; chart: ChartConfig; slots: readonly HardwareSlot[]; selection: HardwareSelection;
		values: readonly (RunTokenWork | undefined)[]; grain: HardwareGrain; rule: ModelRule;
		notes: readonly string[]; history: TokenHistory | null; historyRange: Range | null;
		deviations: TokenDeviationRules; controls: Snippet<[string]>;
		polarity: Readonly<Record<'tokens-read' | 'tokens-written', MovementPolarity>>;
	} = $props();
	const help = $derived([
		'Totals count only articles with both readings. Read includes cached prompt tokens. The two scales are independent.',
		grain === 'run'
			? `A triangle marks a run total more than ${deviations.multiplier} sample standard deviations from up to ${deviations.historyRuns} earlier matching runs, with at least ${deviations.minimumRuns} required. Settings-change days are not assessed.`
			: 'The triangle warning applies to single runs, not UTC-day totals.',
		...(historyRange ? [`The query drawer covers the plotted tokens, not the warning history (${historyRange.from} to ${historyRange.to} UTC). Refresh all telemetry rereads both.`] : [])
	]);
	const active = $derived(selection.active ?? -1);
	const numeric = (value: number) => formatNumber(value, chart.number_format, { si: false });
	const tickTokens = (value: number) => formatNumber(value, chart.number_format);
	const tokens = (value: number) => `${formatNumber(value, chart.number_format, { exact: Number.isInteger(value), si: false })} tokens`;
	const assessments = $derived(new Map((history?.readings ?? []).flatMap((row) =>
		row.metric === 'total' ? [[tokenAssessmentKey(row.date, row.runId, row.metric, row.trace), row] as const] : [])));
	const lanes = $derived.by(() => (['read', 'written'] as const).map((trace) => {
		const label = trace === 'read' ? 'Read' : 'Written';
		const token = trace === 'read' ? SERIES_TOKENS['hardware-read'] : SERIES_TOKENS['hardware-written'];
		const points = slots.map((slot, index) => ({ date: slot.date, key: slot.key, value: values[index]?.total[trace] ?? null }));
		const series: SeriesInput[] = [{ label, token, unit: ' tokens', points }];
		const verdicts = slots.map((slot, index) => {
			const run = values[index];
			if (grain !== 'run' || run === undefined || slot.runId === null) return null;
			const reading = tokenDeviationReading(run, 'total', trace, history, assessments, deviations, tokens, numeric);
			const baseline = assessments.get(tokenAssessmentKey(run.date, run.runId, 'total', trace))?.priorMean;
			return { ...reading, above: baseline !== null && baseline !== undefined && run.total[trace]! > baseline };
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
	{help} state={stateOf(answer)} partialNotes={notes} reserved={reserve}>
	{#snippet actions()}
		{@render controls('read-against-written')}
	{/snippet}
	{#if values.some((entry) => (entry?.measured ?? 0) > 0)}
		<div class="halves">
			{#each lanes as lane (lane.trace)}
				<div>
					<h4 style:--phase={`var(${lane.token})`}>{lane.label}</h4>
					<HeadlineMetric series={lane.movement} index={active} emptyText="Not recorded"
						pinnedDay={selection.heldDay} pinnedLabel={selection.heldLabel} onClearPin={selection.clear}
						formatValue={tokens} polarity={polarity[`tokens-${lane.trace}`]} />
					<HardwarePlot name="paired-{lane.trace}" label="{lane.label}: total tokens per {grain}" {chart} {slots}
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
