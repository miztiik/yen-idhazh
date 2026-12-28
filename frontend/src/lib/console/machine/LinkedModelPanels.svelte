<script lang="ts">
	/** Give prompt-cache and paired-token charts one run/day selection without moving their drawings on hover. */
	import CompactChartKey from '$lib/components/CompactChartKey.svelte';
	import Panel from '$lib/components/Panel.svelte';
	import SlidingGroove from '$lib/components/SlidingGroove.svelte';
	import type { ModelRule } from '$lib/charts/d3/model-rule';
	import type { MovementPolarity } from '$lib/charts/theme';
	import { readAgainstWritten } from '$lib/charts/machine';
	import { SERIES_TOKENS } from '$lib/console/series-tokens';
	import { rowsOf, stateOf, type Answer } from '$lib/console/voices/record';
	import { formatNumber } from '$lib/number-format';
	import type { ChartConfig } from '$lib/server/config';
	import type { TokenDeviationRules } from '$lib/data/token-deviation-query';
	import type { TokenHistory } from '$lib/console/queries/token-deviations';
	import CacheDistributionChart from './CacheDistributionChart.svelte';
	import { linePlotReserve } from './HardwarePlot.svelte';
	import PairedTokenPanel from './PairedTokenPanel.svelte';
	import { cacheDistribution } from './prompt-distributions';
	import { PROMPT_CALLS } from './prompt-reuse';
	import { textRows } from './records';
	import { useHardwareSelection } from './hardware-selection.svelte';
	import { hardwareSlots, HARDWARE_GRAINS, type HardwareGrain, type HardwareSlot } from './hardware-slots';

	let { cache, tokens, calendar, chart, cacheNotes, tokenNotes, panels, rule, history, deviations, polarity }: {
		cache: Answer; tokens: Answer; calendar: readonly string[]; chart: ChartConfig; cacheNotes: readonly string[];
		tokenNotes: readonly string[]; panels: readonly string[]; rule: ModelRule; history: TokenHistory | null;
		deviations: TokenDeviationRules;
		polarity: Readonly<Record<'prompt-reuse' | 'tokens-read' | 'tokens-written', MovementPolarity>>;
	} = $props();
	let grain = $state<HardwareGrain>('run');
	const cacheSlots = $derived(hardwareSlots(rowsOf(cache), calendar, grain, (row) => ({ date: row.date, runId: row.run_id })));
	const tokenSlots = $derived(hardwareSlots(rowsOf(tokens), calendar, grain, (row) => ({ date: row.date, runId: row.run_id })));
	const slots = $derived.by((): HardwareSlot[] => {
		const byKey = new Map([...cacheSlots, ...tokenSlots].map(({ key, date, runId }) => [key, { key, date, runId }]));
		return [...byKey.values()].sort((a, b) => a.date.localeCompare(b.date) ||
			(a.runId ?? '').localeCompare(b.runId ?? '', 'en', { numeric: true }));
	});
	const cacheByKey = $derived(new Map(cacheSlots.map((slot) => [slot.key, slot.rows])));
	const tokenByKey = $derived(new Map(tokenSlots.map((slot) => [slot.key, slot.rows])));
	const readWrite = $derived(slots.map((slot) => {
		const rows = textRows(tokenByKey.get(slot.key) ?? []);
		const group = grain === 'run' ? rows : rows.map((row) => ({ ...row, run_id: '' }));
		return readAgainstWritten(group).tokenRuns[0];
	}));
	const calls = $derived(PROMPT_CALLS.map((call) => ({
		...call, points: slots.map((slot) => cacheDistribution(cacheByKey.get(slot.key) ?? [], call.kind))
	})));
	const selection = useHardwareSelection(() => slots, (index) =>
		(readWrite[index]?.measured ?? 0) > 0 || calls.some((call) => call.points[index] != null));
	const callToken = (kind: (typeof PROMPT_CALLS)[number]['kind']) => SERIES_TOKENS[kind === 'summarize' ? 'cached-summary-prompt'
		: kind === 'visual_plan' ? 'cached-visual-prompt' : 'cached-prompt'];
	const cacheKey = $derived(calls.filter((call) => !call.historical).map((call) => {
		const reading = call.points[selection.active ?? -1];
		const value = !reading ? 'Not measured' : `${formatNumber(reading.pooled, chart.number_format, { si: false })}% ` +
			`(${formatNumber(reading.calls, chart.number_format, { exact: true })} ${reading.calls === 1 ? 'prompt' : 'prompts'})`;
		return { label: call.name, value, swatch: `var(${callToken(call.kind)})` };
	}));
	const reserve = $derived(linePlotReserve(chart));
	const REUSE_HELP = [
		'Each box groups the recorded prompts in one run or UTC day. The whiskers show the lowest and highest cached shares, and the box shows the middle half with the median marked inside.',
		'The meter divides all cached tokens by all prompt tokens in that group.'
	];
</script>

{#snippet controls(id: string)}
	<SlidingGroove name="{id}-grain" ariaLabel="{id === 'prompt-reuse' ? 'Prompt cache' : 'Paired tokens'} grain"
		options={HARDWARE_GRAINS} value={grain} onChange={(value) => { grain = value; selection.clear(); }} />
{/snippet}

{#each panels as id (id)}
	{#if id === 'prompt-reuse'}
		<Panel {id} title="How much of each prompt was already cached" heading="h3"
			help={REUSE_HELP} state={stateOf(cache)} partialNotes={cacheNotes} reserved={reserve} actionsOnTitle>
			{#snippet actions()}{@render controls(id)}{/snippet}
			{#if calls.some((call) => call.points.some((point) => point !== null))}
				<div class="halves">
					{#each calls.filter((call) => !call.historical) as call (call.kind)}
						<CacheDistributionChart kind={call.kind} title={call.name} {chart} {slots} {selection} {rule}
							readings={call.points} polarity={polarity['prompt-reuse']} token={callToken(call.kind)} />
					{/each}
				</div>
				<div class="cache-key"><CompactChartKey groups={[cacheKey]} subject="Cached share by call" /></div>
				{#if calls.some((call) => call.historical && call.points.some((point) => point !== null))}
					<details>
						<summary>Earlier call types in this window</summary>
						<div class="halves">
							{#each calls.filter((call) => call.historical && call.points.some((point) => point !== null)) as call (call.kind)}
								<CacheDistributionChart kind={call.kind} title={call.name} {chart} {slots} {selection} {rule}
									readings={call.points} polarity={polarity['prompt-reuse']} token={callToken(call.kind)} />
							{/each}
						</div>
					</details>
				{/if}
			{:else}<p>No measured prompt-cache readings in this window.</p>{/if}
		</Panel>
	{:else}
		<PairedTokenPanel answer={tokens} {chart} {slots} {selection} values={readWrite} {grain} {rule}
			notes={tokenNotes} {history} {deviations} {controls} {polarity} />
	{/if}
{/each}

<style>
	.halves { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--space-4); }
	.cache-key { margin-block-start: var(--space-3); }
	@media (max-width: 48rem) { .halves { grid-template-columns: minmax(0, 1fr); } }
	@media (max-width: 639px) {
		/* One row per call, so a longer value never adds a line. */
		.cache-key :global(dl) { flex-direction: column; align-items: flex-start; }
	}
</style>
