<script lang="ts">
	/** Show how many feeds failed to deliver in each run or day, with the change in feeds failing since the day before. */
	import HeadlineMetric from '$lib/components/HeadlineMetric.svelte';
	import Panel from '$lib/components/Panel.svelte';
	import SlidingGroove from '$lib/components/SlidingGroove.svelte';
	import { createDaySelection } from '$lib/console/sync-day-selection.svelte';
	import { useWindowChoice } from '$lib/console/window-slot';
	import { routeKnobs } from '$lib/console/route-console';
	import { RUN_GRAIN_COLLAPSE_DAYS, type RunDayGrain } from '$lib/console/project-run-day-series';
	import type { ChartConfig } from '$lib/server/config';
	import type { FeedEvent } from '$lib/feed-health';
	import { plural } from '$lib/format';
	import { utcSpan } from '$lib/console/window-coverage';
	import ClassificationTrendPlot from './ClassificationTrendPlot.svelte';
	import { defaultGrain, effectiveGrain, grainChoices, trendSlots, type SlotData } from './classification-series';
	import { failingPerDay, feedHealthData, feedHealthTrend, type FeedHealthSlot } from './feed-health-series';
	import { stateOf, type Answer } from './record';

	let { chart, answer, reads, seed, notes }: {
		chart: ChartConfig;
		answer: Answer;
		reads: readonly FeedEvent[];
		/** The columns built into the page, drawn until the browser's read answers. */
		seed: SlotData<FeedHealthSlot>;
		notes: readonly string[];
	} = $props();
	const HELP = [
		'Each feed counts once per column, by the worst thing it did. Failed and answered with nothing are drawn, the larger group at the bottom. Feeds that delivered, were refused by robots.txt or were rested are not failing, so they are the Not failing share under the chart.',
		'The headline counts feeds failing on one UTC day, failed plus answered with nothing, against the day before. Fewer is better.'
	];
	const knobs = routeKnobs('voices', ['feed_chart_height_px']);
	let grain = $state<RunDayGrain>(defaultGrain);
	const choice = useWindowChoice();
	const selection = createDaySelection<FeedHealthSlot>({ same: (a, b) => a.key === b.key });
	const seeded = $derived(answer === 'pending' && seed.days.length > 0);
	const data = $derived(seeded ? seed : feedHealthData(reads));
	// Packed days can end after the last recorded read; say so, or the chart looks cut short.
	const lastRead = $derived(data.days.at(-1)?.date ?? null);
	const stopNote = $derived(lastRead !== null && answer !== 'pending' && answer.state === 'ok' && lastRead < answer.through
		? [`No feed reads are recorded after ${utcSpan({ start: lastRead, end: lastRead })}.`] : []);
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
	windowed={{ name: 'feed-health', days: choice.days }}
	help={HELP} state={seeded ? 'ready' : stateOf(answer)} loading={answer === 'pending'} partialNotes={[...notes, ...stopNote]}
	reserved={{ width: chart.width_px, height: knobs.feed_chart_height_px, name: 'feed-health',
		label: 'Feed health over time', kind: 'dateSeries', emptyStyle: 'empty' }}>
	{#snippet actions()}
		{#if collapsed}<span class="grain-note">Daily grain for this window</span>{/if}
		<SlidingGroove options={grainChoices} value={collapsed ? 'day' : grain} name="voices-feed-health-grain"
			ariaLabel="Feed health time grouping" disabled={collapsed}
			title={collapsed ? `Runs are summarised by day for windows of ${RUN_GRAIN_COLLAPSE_DAYS} days or more.` : null}
			onChange={(next) => { grain = next; selection.clear(); }} />
	{/snippet}
	{#snippet headline()}
		{#if failing.length > 0}
			<HeadlineMetric series={failing} index={headlineIndex} polarity="lower-is-better"
				pinnedDay={selection.pinned?.day ?? null} pinnedLabel={selection.pinned?.label ?? null}
				onClearPin={() => selection.clear()}
				formatValue={(value) => plural(value, 'feed failing', 'feeds failing')} />
		{/if}
	{/snippet}
	<ClassificationTrendPlot definition={trend} {slots} {selection} {chart} height={knobs.feed_chart_height_px} />
</Panel>

<style>
	.grain-note { color: var(--color-text-tertiary); font-size: var(--text-sm); }
</style>
