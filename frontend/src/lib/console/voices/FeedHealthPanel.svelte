<script lang="ts">
	/** Show how many feeds failed to deliver in each run or day, with the change in feeds failing since the day before. */
	import ChartMethod from '$lib/components/ChartMethod.svelte';
	import HeadlineMetric from '$lib/components/HeadlineMetric.svelte';
	import Panel from '$lib/components/Panel.svelte';
	import PinChip from '$lib/components/PinChip.svelte';
	import SlidingGroove from '$lib/components/SlidingGroove.svelte';
	import { createDaySelection } from '$lib/console/sync-day-selection.svelte';
	import { useWindowChoice } from '$lib/console/window-slot';
	import { routeKnobs } from '$lib/console/route-console';
	import { RUN_GRAIN_COLLAPSE_DAYS, type RunDayGrain } from '$lib/console/project-run-day-series';
	import type { ChartConfig } from '$lib/server/config';
	import type { FeedEvent } from '$lib/feed-health';
	import ClassificationTrendPlot from './ClassificationTrendPlot.svelte';
	import { defaultGrain, effectiveGrain, grainChoices, trendSlots } from './classification-series';
	import { failingPerDay, feedHealthData, feedHealthTrend, type FeedHealthSlot } from './feed-health-series';

	let { chart, reads, recorded }: {
		chart: ChartConfig;
		reads: readonly FeedEvent[];
		/** False when the feed record could not be read for this build. */
		recorded: boolean;
	} = $props();
	const knobs = routeKnobs('voices', ['feed_chart_height_px']);
	let grain = $state<RunDayGrain>(defaultGrain);
	const choice = useWindowChoice();
	const selection = createDaySelection<FeedHealthSlot>({ same: (a, b) => a.key === b.key });
	const data = $derived(feedHealthData(reads));
	const collapsed = $derived(effectiveGrain(grain, choice.days) !== grain);
	const slots = $derived(trendSlots(data, grain, choice.days));
	const days = $derived(trendSlots(data, 'day', choice.days));
	const trend = $derived(feedHealthTrend(slots));
	const failing = $derived(failingPerDay(days));
	const headlineIndex = $derived.by(() => {
		const day = (selection.active ?? slots.at(-1))?.day;
		const found = days.findIndex((slot) => slot.day === day);
		return found === -1 ? days.length - 1 : found;
	});
	$effect(() => {
		const key = selection.pinned?.key;
		if (key && !slots.some((slot) => slot.key === key)) selection.clear();
	});
</script>

<Panel id="feed-health" title="Feed health over time" heading="h3" wide chartHeading
	question="which feeds failed to deliver"
	modelRule={{ name: 'feed-health', reason: 'feed outcomes counted per run or day, not a model setting' }}
	windowed={{ name: 'feed-health', days: choice.days }} actions={actions}>
	{#snippet titleHelp()}
		<ChartMethod label="How feed health is counted">
			{#snippet children(_close)}
				<p>Each feed counts once per column, by the worst thing it did. Failed and answered with nothing are drawn, the larger group at the bottom. Feeds that delivered, were refused by robots.txt or were rested are not failing, as the feed record counts them, so they are the not-failing share in the reading under the chart.</p>
				<p>The headline is always a count of feeds for one UTC day, failed plus answered with nothing, compared with the day before. Fewer is better.</p>
			{/snippet}
		</ChartMethod>
	{/snippet}
	{#if !recorded}
		<p class="note">The feed record could not be read for this build, so no feed health is drawn.</p>
	{:else}
		{#if failing.length > 0}
			<div class="headline">
				<span class="headline-label">Feeds failing</span>
				<HeadlineMetric series={failing} index={headlineIndex} polarity="lower-is-better" />
			</div>
		{/if}
		<ClassificationTrendPlot definition={trend} {slots} {selection} {chart} height={knobs.feed_chart_height_px} />
	{/if}
</Panel>

{#snippet actions()}
	<div class="feed-actions">
		{#if selection.pinned}<PinChip label={selection.pinned.label} onClear={() => selection.clear()} />{/if}
		{#if collapsed}<span class="grain-note">Daily grain for this window</span>{/if}
		<SlidingGroove options={grainChoices} value={collapsed ? 'day' : grain} name="voices-feed-health-grain"
			ariaLabel="Feed health time grouping" disabled={collapsed}
			title={collapsed ? `Runs are summarised by day for windows of ${RUN_GRAIN_COLLAPSE_DAYS} days or more.` : null}
			onChange={(next) => { grain = next; selection.clear(); }} />
	</div>
{/snippet}

<style>
	.note { margin: 0; color: var(--color-text-secondary); font-size: var(--text-sm); }
	.headline { display: grid; gap: var(--space-1); margin-block-end: var(--space-3); }
	.headline-label { color: var(--color-text-secondary); font-size: var(--text-sm); }
	.feed-actions { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); min-inline-size: 0; }
	.grain-note { color: var(--color-text-tertiary); font-size: var(--text-sm); }
	@media (max-width: 639px) {
		:global([data-console-panel-id='feed-health'] .panel-actions) { flex: 1 1 100%; min-inline-size: 0; justify-content: flex-start; }
		.feed-actions { inline-size: 100%; }
	}
</style>
