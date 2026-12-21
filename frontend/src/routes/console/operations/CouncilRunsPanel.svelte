<script lang="ts">
	/** Show which Council steps reported each day, above independent judge readings. */
	import DateTileGrid from '$lib/charts/d3/DateTileGrid.svelte';
	import Panel from '$lib/components/Panel.svelte';
	import Reserved from '$lib/components/Reserved.svelte';
	import Icon from '$lib/icons/Icon.svelte';
	import { daysInWindow, type TimeWindow } from '$lib/charts/viewport';
	import { COUNCIL_COMPLETION_SWATCH, councilActivity, councilHistory, councilJudges } from '$lib/console/council-runs';
	import type { OperationReading } from '$lib/console/operations/operation-reads.svelte';
	import { rowsOf, stateOf } from '$lib/console/voices/record';
	import type { ChartConfig, ConsoleConfig } from '$lib/server/config';
	import CouncilJudgeChart from './CouncilJudgeChart.svelte';

	let { viewport, knobs, chart, reading, partial }: {
		viewport: TimeWindow | null; knobs: ConsoleConfig; chart: Pick<ChartConfig, 'tick_density' | 'readout_max_share'>;
		reading: OperationReading; partial: boolean;
	} = $props();
	const title = 'LLM Council';
	let picked = $state<string | null>(null);
	const history = $derived(councilHistory(rowsOf(reading.answer)));
	const byJudge = $derived(new Map((viewport === null ? [] : councilJudges(history.attempts, viewport)).map(({ judge, days }) => [judge, days])));
	const judges = $derived([...new Set<string>([
		...__OPERATIONS_JUDGE_NAMES__, ...history.attempts.flatMap(({ steps }) => steps.map(({ judge }) => judge))
	])].sort((a, b) => a.localeCompare(b)));
	const calendar = $derived(viewport === null ? [] : daysInWindow(viewport));
	const lanes = $derived(councilActivity(history.attempts, calendar, history.ignored > 0 || partial));
	const panelState = $derived(viewport === null ? 'loading' : stateOf(reading.answer));
	const readable = $derived(panelState === 'ready' || panelState === 'quiet');
	const reported = $derived(lanes.some(({ cells }) => cells.some(({ state }) => state !== 'unreported')));
	const chosen = $derived(picked !== null && calendar.includes(picked) ? picked : calendar.at(-1) ?? '');
	$effect(() => {
		if (history.ignored) console.warn(`[council] ${history.ignored} invalid step reports were not drawn.`);
	});
</script>

<Panel id="council-runs" {title} note="Reported steps by UTC execution day" loading={panelState === 'loading'} wide>
	{#snippet glyph()}<Icon id="council" />{/snippet}
	<div data-readout-fetched data-panel-question="Which judges reported their parts and combined results?"
		data-model-rule-name="council-runs" data-model-rule="no"
		data-model-rule-none="These are reported workflow steps, not changes to model settings.">
		<div style:min-block-size={`${knobs.chart_height}px`}>
			<Reserved {panelState} height={knobs.chart_height} width={knobs.chart_width}
				name="council-activity" label={title} record={!readable}>
				{#if readable}
					{#if !reported}<p class="note">No Council step reports were returned for this window.</p>{/if}
					<DateTileGrid days={calendar} {lanes} name="council-activity" label={`${title} steps by UTC execution day`}
						chosen={calendar.indexOf(chosen)} onPick={(at) => { picked = calendar[at] ?? null; }}
						width={knobs.chart_width} density={chart.tick_density} maxShare={chart.readout_max_share} />
					<p class="key">
						<span><i style:background={COUNCIL_COMPLETION_SWATCH}></i> Completion reported</span>
						<span><i class="failed"></i> Failure reported</span>
						<span><i class="stopped"></i> Deadline stop reported</span>
						<span><i class="checked"></i> No work assigned</span>
						<span><i class="unreported"></i> No report</span>
					</p>
					<p class="note">A step report does not establish workflow success or publication. No report does not mean the workflow did not run.</p>
				{/if}
				{#if history.ignored}<p class="note">Some step reports could not be read.</p>{/if}
			</Reserved>
		</div>
		{#each judges as judge (judge)}
			<CouncilJudgeChart {judge} days={byJudge.get(judge)} {calendar} {panelState} width={knobs.chart_width}
				height={knobs.chart_height} density={chart.tick_density} maxShare={chart.readout_max_share} />
		{/each}
	</div>
</Panel>

<style>
	.note, .key { color: var(--color-text-secondary); font-size: var(--console-small-size); margin-block: var(--space-1); }
	.key { display: flex; flex-wrap: wrap; gap: var(--space-1) var(--space-3); }
	.key span { display: inline-flex; gap: var(--space-1); align-items: center; }
	.key i { inline-size: var(--space-2); block-size: var(--space-2); }
	.failed { background: var(--operation-failed); }
	.stopped { background: var(--operation-deferred); clip-path: polygon(50% 0, 100% 100%, 0 100%); }
	.checked { border: 1px solid var(--chart-axis); }
	.key .unreported { background: var(--color-rule-strong); block-size: var(--console-chart-line-width); }
</style>
