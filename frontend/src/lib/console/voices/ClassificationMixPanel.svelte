<script lang="ts">
	/** Show article classifications without mixing them with pipeline volume. */
	import ChartMethod from '$lib/components/ChartMethod.svelte';
	import Panel from '$lib/components/Panel.svelte';
	import SlidingGroove from '$lib/components/SlidingGroove.svelte';
	import PinChip from '$lib/components/PinChip.svelte';
	import { useWindowChoice } from '$lib/console/window-slot';
	import { createDaySelection } from '$lib/console/sync-day-selection.svelte';
	import { routeKnobs } from '$lib/console/route-console';
	import { RUN_GRAIN_COLLAPSE_DAYS, type RunDayGrain } from '$lib/console/project-run-day-series';
	import { revealNear } from '$lib/reveal';
	import type { ChartConfig } from '$lib/server/config';
	import ClassificationTrendPlot from './ClassificationTrendPlot.svelte';
	import {
		classificationSlots, classificationTrends, coveredPerDay, defaultGrain, effectiveGrain, grainChoices, stanceTrends,
		type ClassificationBucket, type ClassificationLiveData
	} from './classification-series';

	let { chart, data }: { chart: ChartConfig; data: ClassificationLiveData } = $props();
	const knobs = routeKnobs('voices', [
		'section_rows', 'tag_rows', 'classification_lead_height_px', 'classification_chart_height_px',
		'stance_chart_height_px', 'tag_chart_height_px'
	]);
	const limits = { sections: knobs.section_rows, tags: knobs.tag_rows };
	const economicAxis = 'stance-on-economic-power';
	// A design option awaiting a decision; whichever is chosen becomes the only one and this control goes.
	const unclassifiedViews = [{ value: 'head', label: 'Head number' }, { value: 'legend', label: 'Legend only' }] as const;
	let unclassifiedView = $state<(typeof unclassifiedViews)[number]['value']>('head');
	let grain = $state<RunDayGrain>(defaultGrain);
	let exampleTags = $state(false);
	let exampleMarket = $state(false);
	// The charts below the first screen draw once the reader is nearly on them.
	let stancesNear = $state(false);
	let tagsNear = $state(false);
	const choice = useWindowChoice();
	const selection = createDaySelection<ClassificationBucket>({ same: (a, b) => a.key === b.key });
	const collapsed = $derived(effectiveGrain(grain, choice.days) !== grain);
	const slots = $derived(classificationSlots(data, grain, choice.days));
	const trends = $derived(classificationTrends(slots, limits, exampleTags));
	const stances = $derived(stanceTrends(slots, exampleMarket ? economicAxis : null));
	// Each headline is a share of one UTC day, whatever grain the chart below it draws.
	const daySlots = $derived(classificationSlots(data, 'day', choice.days));
	const heads = $derived(unclassifiedView === 'head'
		? new Map([...classificationTrends(daySlots, limits), ...stanceTrends(daySlots, exampleMarket ? economicAxis : null)]
			.map((trend) => [trend.id, coveredPerDay(daySlots, trend)]))
		: new Map<string, ReturnType<typeof coveredPerDay>>());
	$effect(() => {
		const key = selection.pinned?.key;
		if (key && !slots.some((slot) => slot.key === key)) selection.clear();
	});
</script>

<Panel id="classification-mix" title="Article classification" heading="h2" wide chartHeading actions={actions}>
	{#snippet titleHelp()}
		<ChartMethod label="How to read article classification">
			{#snippet children(_close)}
				<p>Hover or step through a chart to read its values. Click or press Enter to pin the day or run across the classification charts. Press Escape to clear it.</p>
			{/snippet}
		</ChartMethod>
	{/snippet}

	<div class="classification-colours">
	<div class="design-options" role="group" aria-label="Design options">
		<span class="design-title">Design options</span>
		<div class="design-choice">
			<span>Unclassified share</span>
			<SlidingGroove options={unclassifiedViews} value={unclassifiedView} name="voices-classification-unclassified"
				ariaLabel="How the unclassified share is shown" onChange={(next) => (unclassifiedView = next)} />
		</div>
	</div>

	{#each trends.slice(0, 1) as trend (trend.id)}
		<section class="chart-section" aria-labelledby={`classification-${trend.id}`}>
			<header><h3 id={`classification-${trend.id}`}>{trend.label}</h3>{@render method(trend.label, trend.note)}</header>
			<ClassificationTrendPlot definition={trend} {slots} {selection} {chart} height={knobs.classification_lead_height_px}
				head={heads.get(trend.id)} />
		</section>
	{/each}

	<div class="chart-grid">
		{#each trends.slice(1, 3) as trend (trend.id)}
			<section class="chart-section" aria-labelledby={`classification-${trend.id}`}>
				<header><h3 id={`classification-${trend.id}`}>{trend.label}</h3>{@render method(trend.label, trend.note)}</header>
				<ClassificationTrendPlot definition={trend} {slots} {selection} {chart} height={knobs.classification_chart_height_px}
					head={heads.get(trend.id)} />
			</section>
		{/each}
	</div>

	<section class="chart-section" aria-labelledby="classification-stances" use:revealNear={() => (stancesNear = true)}>
		<header>
			<h3 id="classification-stances">Stances</h3>
			<ChartMethod label="Why not applicable and unclassified answers are not in the stack">
				{#snippet children(_close)}
					<p>Each heading is the question the model is asked. The stack shows the split among articles that took a position. The share that was not applicable or unclassified is printed below it.</p>
				{/snippet}
			</ChartMethod>
		</header>
		{#if stancesNear}
			<div class="chart-grid">
				{#each stances as stance (stance.id)}
					<section class="chart-section" aria-labelledby={stance.id}>
						<header><h4 id={stance.id}>{stance.label}</h4>{@render method(stance.label, stance.note)}</header>
						{#if stance.id === economicAxis}
							<label class="example-switch"><input type="checkbox" bind:checked={exampleMarket} /> Show example positions</label>
							{#if exampleMarket}<p class="example-note" role="status">Illustrative positions, not live data.</p>{/if}
						{/if}
						<ClassificationTrendPlot definition={stance} {slots} {selection} {chart} height={knobs.stance_chart_height_px}
							head={heads.get(stance.id)} />
					</section>
				{/each}
			</div>
		{:else}
			<div class="reserve reserve-stances" aria-hidden="true"></div>
		{/if}
	</section>

	{#each trends.slice(3) as trend (trend.id)}
		<section class="chart-section" aria-labelledby={`classification-${trend.id}`} use:revealNear={() => (tagsNear = true)}>
			<header><h3 id={`classification-${trend.id}`}>{trend.label}</h3>{@render method(trend.label, trend.note)}</header>
			<label class="example-switch"><input type="checkbox" bind:checked={exampleTags} /> Show example tags</label>
			{#if exampleTags}<p class="example-note" role="status">Illustrative tag values, not live data.</p>{/if}
			{#if tagsNear}
				<ClassificationTrendPlot definition={trend} {slots} {selection} {chart} height={knobs.tag_chart_height_px} />
			{:else}
				<div class="reserve reserve-tags" aria-hidden="true"></div>
			{/if}
		</section>
	{/each}
	</div>
</Panel>

{#snippet actions()}
	{#if selection.pinned}<PinChip label={selection.pinned.label} onClear={() => selection.clear()} />{/if}
	{#if collapsed}<span class="grain-note">Daily grain for this window</span>{/if}
	<SlidingGroove options={grainChoices} value={collapsed ? 'day' : grain} name="voices-classification-grain"
		ariaLabel="Classification time grouping" disabled={collapsed}
		title={collapsed ? `Runs are summarised by day for windows of ${RUN_GRAIN_COLLAPSE_DAYS} days or more.` : null}
		onChange={(next) => { grain = next; selection.clear(); }} />
{/snippet}

{#snippet method(title: string, note: string)}
	<ChartMethod label={`How to read ${title}`}>
		{#snippet children(_close)}<p>{note}</p>{/snippet}
	</ChartMethod>
{/snippet}

<style>
	.chart-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--console-panel-gap); }
	.chart-section { min-inline-size: 0; padding-block-start: var(--space-3); border-block-start: 1px solid var(--color-rule); }
	.chart-section, .chart-grid { margin-block-start: var(--space-3); }
	.chart-grid > .chart-section { margin: 0; }
	header { display: flex; align-items: center; gap: var(--space-1); margin-block-end: var(--space-2); }
	h3, h4 { margin: 0; font-family: var(--font-display); font-weight: 500; }
	h3 { font-size: var(--console-panel-title-size); }
	h4 { font-size: var(--text-base); }
	.example-switch { display: flex; align-items: center; gap: var(--space-1); margin-block-end: var(--space-2); color: var(--color-text-secondary); font-size: var(--text-sm); cursor: pointer; }
	.example-switch input { accent-color: var(--color-accent); }
	.example-note { margin: 0 0 var(--space-2); color: var(--color-text-secondary); font-size: var(--text-xs); }
	.grain-note { color: var(--color-text-tertiary); font-size: var(--text-sm); }
	.reserve-stances { min-block-size: 44rem; }
	.reserve-tags { min-block-size: 15rem; }

	/* Spread is the chosen set of article kind colours; it moves into the appearance config. */
	.classification-colours { display: contents; --kind-0: #3093ec; --kind-1: #a278e4; --kind-2: #1abcb8; --kind-3: #efa30f; --kind-4: #d66ac1; }
	:global([data-theme='light']) .classification-colours { --kind-0: #036bb9; --kind-1: #794db6; --kind-2: #018683; --kind-3: #c78707; --kind-4: #a0388f; }
	/* A design option under review; the chosen one becomes the only one and this strip goes. */
	.design-options {
		display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2) var(--space-4);
		padding: var(--space-2) var(--space-3);
		border: 1px dashed var(--color-rule-strong); border-radius: var(--radius-md);
		color: var(--color-text-secondary); font-size: var(--text-sm);
	}
	.design-title { color: var(--color-text-tertiary); font-size: var(--text-xs); letter-spacing: 0.04em; text-transform: uppercase; }
	.design-choice { display: inline-flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); }
	@media (max-width: 900px) {
		.chart-grid { grid-template-columns: 1fr; }
		.reserve-stances { min-block-size: 72rem; }
		.reserve-tags { min-block-size: 30rem; }
	}
</style>
