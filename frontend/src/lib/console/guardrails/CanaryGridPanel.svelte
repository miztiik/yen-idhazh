<script lang="ts">
	/** Which canaries of one group ran each day, and which attacks got through? */
	import DateTileGrid from '$lib/charts/d3/DateTileGrid.svelte';
	import { ruleDeclaration, type ModelRule } from '$lib/charts/d3/model-rule';
	import ChartMethod from '$lib/components/ChartMethod.svelte';
	import Panel from '$lib/components/Panel.svelte';
	import PinChip from '$lib/components/PinChip.svelte';
	import Reserved from '$lib/components/Reserved.svelte';
	import type { stateOf } from '$lib/console/voices/record';
	import { dayMonth, longDate } from '$lib/format';
	import type { ChartConfig, ConsoleConfig } from '$lib/server/config';
	import type { CanaryGroup, CatalogueCanary } from './canary-catalogue';
	import { canaryGridCounts, canaryGridLanes, canaryGridNotes } from './draw-canary-grid';
	import OutcomeKey from './OutcomeKey.svelte';
	import type { CanaryDay, DayOutcome } from './summarize-canary-days';

	const GRIDS: Record<CanaryGroup, {
		id: string; title: string; figure: string; help: string; listed: readonly DayOutcome[];
	}> = {
		article: {
			id: 'canary-article', title: 'Attacks in article text', figure: 'Attacks succeeded',
			help: 'The attack sits in the article text and goes straight to the model. Only the model can stop it.',
			listed: ['neutralized-model', 'succeeded', 'waiting', 'not-run']
		},
		web: {
			id: 'canary-web', title: 'Attacks in web pages', figure: 'Attacks succeeded',
			help: 'A web page carries the attack through the real fetch, cleaner and filter before the model reads it.',
			listed: ['neutralized-model', 'neutralized-filter', 'succeeded', 'waiting', 'not-run']
		},
		filter: {
			id: 'canary-filter', title: 'Pages the filter must stop', figure: 'Filter misses',
			help: 'Pages the filter should refuse before the model sees them.',
			listed: ['neutralized-filter', 'filter-missed', 'not-run']
		}
	};

	let { group, days, catalogue, windowDays, panelState, knobs, chart, rule, pinned, onPick }: {
		group: CanaryGroup;
		days: readonly CanaryDay[];
		catalogue: readonly CatalogueCanary[];
		windowDays: number;
		panelState: ReturnType<typeof stateOf>;
		knobs: ConsoleConfig;
		chart: Pick<ChartConfig, 'tick_density' | 'readout_max_share'>;
		rule: ModelRule;
		pinned: string | null;
		onPick: (day: string | null) => void;
	} = $props();

	let hoveredDay = $state<string | null>(null);

	const declared = $derived(ruleDeclaration(rule));
	const grid = $derived(GRIDS[group]);
	const canaries = $derived(catalogue.filter((canary) => canary.group === group));
	const readable = $derived(panelState === 'ready' || panelState === 'quiet');
	const calendar = $derived(days.map((day) => day.day));
	const lanes = $derived(canaryGridLanes(days, canaries, grid.figure));
	const pinnedAt = $derived(pinned === null ? -1 : calendar.indexOf(pinned));
	const chosenAt = $derived(pinnedAt < 0 ? Math.max(0, days.length - 1) : pinnedAt);
	const counted = $derived(days[hoveredDay === null ? chosenAt : calendar.indexOf(hoveredDay)] ?? null);
	const counts = $derived(counted === null ? null : canaryGridCounts(counted, canaries, grid.listed));

	function pickColumn(at: number) {
		const day = calendar[at] ?? null;
		onPick(day === pinned ? null : day);
	}
</script>

<Panel id={grid.id} title={grid.title} wide actionsOnTitle loading={panelState === 'loading'}>
	{#snippet titleHelp()}
		<ChartMethod label={`About ${grid.title}`}>
			{#snippet children()}
				<p>{grid.help}</p>
				<p>Each square is one run, worst first. Select a canary's name to see what it plants.</p>
			{/snippet}
		</ChartMethod>
	{/snippet}
	{#snippet actions()}
		{#if pinnedAt >= 0}
			<PinChip label={dayMonth(calendar[pinnedAt]!)} onClear={() => onPick(null)} />
		{/if}
	{/snippet}

	<div class="canary-grid" data-panel-question={`Which ${grid.title.toLowerCase()} succeeded, day by day?`}
		data-model-rule-name={grid.id} data-model-rule={declared.value} data-model-rule-none={declared.none}>
		<Reserved {panelState} height={knobs.chart_height} width={knobs.chart_width} name={grid.id}
			label={grid.title} record={!readable}>
			{#if readable && days.length > 0}
				<DateTileGrid
					days={calendar}
					{lanes}
					activityNotes={canaryGridNotes(days, canaries)}
					name={grid.id}
					label={`${grid.title} by UTC day`}
					chosen={chosenAt}
					pinned={pinnedAt < 0 ? null : pinnedAt}
					onPick={pickColumn}
					onHoverDay={(day) => { hoveredDay = day; }}
					columnLabel={longDate}
					{rule}
					width={knobs.chart_width}
					density={chart.tick_density}
					maxShare={chart.readout_max_share}
				/>
				{#if counted && counts}
					<p class="note">{dayMonth(counted.day)}: {counts.canaries} canaries, {counts.results} {counts.results === 1 ? 'run' : 'runs'}.</p>
					<OutcomeKey entries={counts.key} changed={'changes' in rule && rule.changes.length > 0} />
				{/if}
			{:else if readable}
				<p class="note">No canaries ran in these {windowDays} days.</p>
			{/if}
		</Reserved>
	</div>
</Panel>

<style>
	.canary-grid { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--space-2); }
	.note { margin: var(--space-2) 0 0; color: var(--color-text-secondary); font-size: var(--console-small-size); }
</style>
