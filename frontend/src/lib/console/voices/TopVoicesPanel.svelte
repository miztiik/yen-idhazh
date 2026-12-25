<script lang="ts">
	/** Show which voices supplied the most articles over time, and recheck one selected edition. */
	import ChartMethod from '$lib/components/ChartMethod.svelte';
	import Panel from '$lib/components/Panel.svelte';
	import PinChip from '$lib/components/PinChip.svelte';
	import SlidingGroove from '$lib/components/SlidingGroove.svelte';
	import Icon from '$lib/icons/Icon.svelte';
	import { createDaySelection } from '$lib/console/sync-day-selection.svelte';
	import { useWindowChoice } from '$lib/console/window-slot';
	import { routeKnobs } from '$lib/console/route-console';
	import type { ChartConfig } from '$lib/server/config';
	import { RUN_GRAIN_COLLAPSE_DAYS, type RunDayGrain } from '$lib/console/project-run-day-series';
	import ClassificationTrendPlot from './ClassificationTrendPlot.svelte';
	import { classificationSlots, coveredPerDay, defaultGrain, effectiveGrain, grainChoices, voicesTrend, type ClassificationBucket, type ClassificationLiveData } from './classification-series';
	import { createClassificationRefresh } from './refresh-classifications.svelte';

	let { chart, data }: { chart: ChartConfig; data: ClassificationLiveData } = $props();
	const knobs = routeKnobs('voices', ['voice_rows', 'voice_chart_height_px']);
	const limit = knobs.voice_rows;
	let grain = $state<RunDayGrain>(defaultGrain);
	const window = useWindowChoice();
	const refresh = createClassificationRefresh(() => data);
	const selection = createDaySelection<ClassificationBucket>({ same: (a, b) => a.key === b.key });
	const collapsed = $derived(effectiveGrain(grain, window.days) !== grain);
	const slots = $derived(classificationSlots(refresh.data, grain, window.days));
	const trend = $derived(voicesTrend(slots, limit));
	// The headline is a share of one UTC day, whatever grain the chart draws.
	const daySlots = $derived(classificationSlots(refresh.data, 'day', window.days));
	const head = $derived(coveredPerDay(daySlots, voicesTrend(daySlots, limit)));
	const selectedDay = $derived(selection.pinned?.day ?? slots.at(-1)?.day ?? null);
	$effect(() => {
		const key = selection.pinned?.key;
		if (key && !slots.some((slot) => slot.key === key)) selection.clear();
	});
</script>

<Panel id="top-voices" title={`Top ${limit} voices over time`} heading="h3" wide chartHeading
	question="who supplied the most articles"
	modelRule={{ name: 'top-voices', reason: 'a count of published articles by voice, not a model setting' }}
	windowed={{ name: 'top-voices', days: window.days }}
	loading={refresh.pending} actions={actions}>
	{#snippet titleHelp()}
		<ChartMethod label="How voices are ranked">
			{#snippet children(_close)}
				<p>A voice is the publisher an article came from. The {limit} voices with the most articles in the chosen window stay the same as you inspect each date or run, and the largest sits at the bottom of each bar. The article count and share are both shown below the chart.</p>
				<p>Run numbers identify the order of publication runs within that UTC day. They are not ranks.</p>
			{/snippet}
		</ChartMethod>
	{/snippet}
	<div class="plot-meta">
		<p>See the combined contribution of the {limit}. The scale fits the published article counts.</p>
		<div class="pin-slot" data-steady-slot>
			{#if selection.pinned}<PinChip label={selection.pinned.label} onClear={() => selection.clear()} />{/if}
			<span role="status">{refresh.status}</span>
		</div>
	</div>
	<ClassificationTrendPlot definition={trend} {slots} {selection} {chart} height={knobs.voice_chart_height_px} {head} />
</Panel>

{#snippet actions()}
	<div class="voice-actions">
		{#if collapsed}<span class="grain-note">Daily grain for this window</span>{/if}
		<SlidingGroove options={grainChoices} value={collapsed ? 'day' : grain} name="voices-trend-grain" ariaLabel="Voices time grouping"
			disabled={collapsed}
			title={collapsed ? `Runs are summarised by day for windows of ${RUN_GRAIN_COLLAPSE_DAYS} days or more.` : null}
			onChange={(next) => { grain = next; selection.clear(); }} />
		<button class="recheck" type="button" title="Recheck selected day" aria-label="Recheck selected day"
			disabled={refresh.pending || selectedDay === null} onclick={() => void refresh.refresh(selectedDay)}>
			<Icon id="list-refresh" size={16} />
		</button>
	</div>
{/snippet}

<style>
	.plot-meta { color: var(--color-text-secondary); font-size: var(--text-sm); }
	.plot-meta p { margin: 0 0 var(--space-2); }
	.pin-slot { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); min-block-size: var(--space-5); margin-block-end: var(--space-2); }
	.voice-actions { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); min-inline-size: 0; }
	.recheck { display: grid; place-items: center; min-inline-size: var(--space-6); min-block-size: var(--space-6); padding: 0; border: 1px solid var(--color-rule); border-radius: var(--radius-full); color: var(--color-text-secondary); background: var(--color-surface-sunken); cursor: pointer; }
	.recheck:hover:enabled { color: var(--color-text); border-color: var(--color-rule-strong); }
	.recheck:disabled { opacity: 0.6; cursor: default; }
	.grain-note { color: var(--color-text-tertiary); font-size: var(--text-sm); }
	@media (max-width: 639px) {
		:global([data-console-panel-id='top-voices'] .panel-actions) { flex: 1 1 100%; min-inline-size: 0; justify-content: flex-start; }
		.voice-actions { inline-size: 100%; }
	}
</style>
