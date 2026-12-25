<script lang="ts">
	/** Compare what runs read with what they write, each on its own scale, marking totals far from their history. */
	import type { Snippet } from 'svelte';
	import CompactChartKey from '$lib/components/CompactChartKey.svelte';
	import HeadlineMetric from '$lib/components/HeadlineMetric.svelte';
	import Panel from '$lib/components/Panel.svelte';
	import type { SeriesInput } from '$lib/charts/d3/dateSeries';
	import type { ModelRule } from '$lib/charts/d3/model-rule';
	import { DEVIATION_PAINT, deviationMarkPath } from '$lib/charts/deviation-mark';
	import type { RunTokenWork } from '$lib/charts/machine';
	import type { ReadoutLine } from '$lib/charts/readout';
	import type { MovementPolarity } from '$lib/charts/theme';
	import type { TokenHistory } from '$lib/console/queries/token-deviations';
	import { SERIES_TOKENS } from '$lib/console/series-tokens';
	import { stateOf, type Answer } from '$lib/console/voices/record';
	import type { TokenDeviationRules } from '$lib/data/token-deviation-query';
	import { plural } from '$lib/format';
	import { formatNumber } from '$lib/number-format';
	import type { ChartConfig } from '$lib/server/config';
	import HardwarePlot, { linePlotReserve } from './HardwarePlot.svelte';
	import MeasuredWash from './MeasuredWash.svelte';
	import { headlineNames, type HardwareGrain, type HardwareSlot } from './hardware-slots';
	import type { HardwareSelection } from './hardware-selection.svelte';
	import { tokenAssessmentKey, tokenBaseline, type TokenBaseline } from './token-deviations';

	let { answer, chart, slots, selection, values, grain, rule, notes, history, deviations, controls, polarity }: {
		answer: Answer; chart: ChartConfig; slots: readonly HardwareSlot[]; selection: HardwareSelection;
		/** One entry per slot; a UTC-day entry carries an empty run id. */
		values: readonly (RunTokenWork | undefined)[]; grain: HardwareGrain; rule: ModelRule;
		notes: readonly string[]; history: TokenHistory | null; deviations: TokenDeviationRules;
		controls: Snippet<[string]>;
		polarity: Readonly<Record<'tokens-read' | 'tokens-written', MovementPolarity>>;
	} = $props();

	const noun = $derived(grain === 'run' ? 'run' : 'UTC day');
	const help = $derived([
		'Totals count only articles with both readings. Read includes cached prompt tokens. The two scales are independent.',
		`A triangle marks a ${noun} total more than ${deviations.multiplier} sample standard deviations (SD) from up to ${deviations.historyRuns} earlier ${noun}s with the same model and settings. At least ${deviations.minimumRuns} are needed since the last settings change or gap. Settings-change days are not compared.`,
		'The query covers the plotted tokens, not the warning history.'
	]);
	const active = $derived(selection.active ?? -1);
	const reserve = $derived(linePlotReserve(chart));
	const count = (value: number) => formatNumber(value, chart.number_format, { exact: true });
	const tokens = (value: number) => `${count(value)} tokens`;
	const tick = (value: number) => formatNumber(value, chart.number_format);
	const assessments = $derived(new Map((history?.readings ?? [])
		.filter((row) => row.byDay === (grain === 'day'))
		.map((row) => [tokenAssessmentKey(row.date, row.runId, row.trace), row] as const)));
	const historyGap = $derived(history === null ? 'checking'
		: history.state === 'missing' || history.state === 'unreachable' || history.incomplete ? 'unavailable' : null);

	function deviationLines(found: TokenBaseline | null): ReadoutLine[] {
		if (found === null || found.side === null) return [];
		const distance = found.z === null ? ''
			: `${found.z > 0 ? '+' : ''}${formatNumber(found.z, chart.number_format, { si: false })} SD `;
		return [{
			label: found.side === 'high' ? 'Above baseline' : 'Below baseline',
			value: `${distance}vs ${found.priorCount}-${grain} mean (${count(found.mean)} \u00b1 ${count(found.stddev)})`,
			swatch: null, deviation: found.side
		}];
	}

	// Nothing here reads the inspected point, so moving along a chart never lays it out again.
	const halves = $derived((['read', 'written'] as const).map((trace) => {
		const label = trace === 'read' ? 'Read' : 'Written';
		const token = SERIES_TOKENS[`hardware-${trace}`];
		const totals = values.map((run) => run?.total[trace] ?? null);
		const baselines = values.map((run) => run === undefined ? null : tokenBaseline(run, trace, history, assessments));
		const series: SeriesInput = {
			label, token, unit: ' tokens', ...(trace === 'written' ? { dash: '5 3', marker: 'open' as const } : {}),
			points: slots.map((slot, index) => {
				const value = totals[index];
				return { date: slot.date, key: slot.key, value, ...(value === null ? {} : { shown: tokens(value) }) };
			})
		};
		return {
			trace, label, token, totals, baselines, series: [series], events: baselines.map(deviationLines),
			movement: slots.map((slot, index) => ({ day: slot.date, value: totals[index], ...headlineNames(slots, index) })),
			compared: baselines.filter((found) => found !== null).length,
			flagged: baselines.filter((found) => found?.side).length
		};
	}));

	function pairedNote(run: RunTokenWork | undefined): string | null {
		if (run === undefined) return null;
		return run.measured < run.recorded
			? `${run.measured} of ${run.recorded} paired`
			: plural(run.measured, 'paired article', 'paired articles');
	}

	function keyLines(half: (typeof halves)[number]) {
		const value = half.totals[active] ?? null;
		const compared = historyGap ?? (half.compared === 0 ? 'none compared yet' : `${half.flagged} of ${half.compared} compared`);
		return [
			{
				label: `${half.label} tokens`, value: value === null ? 'Not measured' : count(value),
				swatch: `var(${half.token})`, mark: half.trace === 'written' ? 'dash' as const : undefined
			},
			{ label: `> ${deviations.multiplier} SD`, value: compared, swatch: null, mark: 'deviations' as const }
		];
	}
</script>

<Panel id="read-against-written" title="What a run reads against what it writes" heading="h3"
	{help} state={stateOf(answer)} partialNotes={notes} reserved={reserve} actionsOnTitle>
	{#snippet actions()}
		{@render controls('read-against-written')}
	{/snippet}
	{#if values.some((entry) => (entry?.measured ?? 0) > 0)}
		<div class="halves">
			{#each halves as half (half.trace)}
				<div>
					<h4>{half.label} tokens</h4>
					<HeadlineMetric series={half.movement} index={active} emptyText="Not recorded" formatValue={tokens}
						polarity={polarity[`tokens-${half.trace}`]} extraMeta={pairedNote(values[active])}
						flag={half.baselines[active]?.side ? `> ${deviations.multiplier} SD` : null}
						pinnedDay={selection.heldDay} pinnedLabel={selection.heldLabel} onClearPin={selection.clear} />
					<HardwarePlot name="paired-{half.trace}" label="{half.label}: total tokens per {grain}" {chart} {slots}
						{selection} series={half.series} events={half.events} {rule} valueFormat={tick} zero={false}>
						{#snippet marks(geometry)}
							<MeasuredWash {geometry} values={half.totals} token={half.token} />
						{/snippet}
						{#snippet top(geometry)}
							{#each half.baselines as found, index (slots[index].key)}
								{@const value = half.totals[index]}
								{#if found?.side && value !== null}
									<path class="deviation" fill={DEVIATION_PAINT[found.side]} data-token-deviation={found.side}
										d={deviationMarkPath(geometry.columns[index], geometry.axis.scale(value), found.side,
											geometry.frame.top, geometry.frame.bottom)} />
								{/if}
							{/each}
						{/snippet}
					</HardwarePlot>
					<CompactChartKey subject="{half.label} tokens" groups={[keyLines(half)]} />
				</div>
			{/each}
		</div>
	{:else}<p>No paired token counts recorded in this window.</p>{/if}
</Panel>

<style>
	/* Halves stack before either is too narrow for a pinned comparison line. */
	.halves { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 30rem), 1fr)); gap: var(--space-4); }
	h4 {
		margin: 0 0 var(--space-1);
		overflow: hidden;
		font-family: var(--font-display);
		font-size: var(--console-subpanel-title-size);
		line-height: var(--console-subpanel-title-leading);
		font-weight: var(--console-subpanel-title-weight);
		letter-spacing: var(--console-subpanel-title-tracking);
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.deviation { stroke: var(--color-surface); stroke-width: 1.3; stroke-linejoin: round; }
</style>
