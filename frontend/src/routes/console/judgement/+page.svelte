<script lang="ts">
	/** Which stories the day merged, and where the merge line sits against pairs marked as separate stories. */
	import { useWindowChoice } from '$lib/console/window-slot';
	import { buildRecordNotes, datedSourceNotes } from '$lib/console/source-notes';
	import { windowFromDates, windowOfDays } from '$lib/charts/viewport';
	import { consoleKnobs, holdoutAxisRules, judgeObservationRules, routeConsole } from '$lib/console/route-console';
	import { judgementEvidence } from '$lib/console/judgement-evidence';
	import WindowControlSource from '$lib/components/WindowControlSource.svelte';
	import PanelGroup from '$lib/components/PanelGroup.svelte';
	import JudgeObservations from './JudgeObservations.svelte';
	import MergedStoriesPanel from './MergedStoriesPanel.svelte';
	import HoldoutMargin from './HoldoutMargin.svelte';

	let { data } = $props();
	const console = consoleKnobs();
	const configured = routeConsole('judgement');
	const axis = holdoutAxisRules(configured.knobs);
	const rules = judgeObservationRules(configured.knobs);
	const [grouping, observations] = configured.panel_groups;

	const presets = console.window_presets;
	const choice = useWindowChoice();
	const windowDays = $derived(choice.days);
	const publishedWindow = $derived(windowFromDates(data.merges.map((day) => day.date), windowDays));
	const publishedViewport = $derived(publishedWindow ?? windowOfDays(data.windowDay, windowDays, 'right'));
	const markNotes = $derived(judgementEvidence(data.holdout.read, data.holdout.reach, data.holdout.reach));
	const markSpan = $derived.by(() => {
		const { read, reach } = data.holdout;
		if (read.state !== 'read') return null;
		const start = read.first > reach.start ? read.first : reach.start;
		const end = read.through < reach.end ? read.through : reach.end;
		return start <= end ? { start, end } : null;
	});
	const sourceNotes = $derived([
		...(publishedWindow === null ? [] : datedSourceNotes('build', 'Published merge records', data.merges.map((day) => day.date), publishedWindow)),
		...buildRecordNotes('Holdout labels', data.holdout.read, data.holdout.reach)
	]);
</script>

<svelte:head>
	<title>Judgement &mdash; Console &mdash; {data.ui.site_title}</title>
</svelte:head>

<JudgeObservations {windowDays} group={observations} {rules} knobs={console} chart={data.chart} assemblyFloor={data.holdout.line}>
	{#snippet published(ready, busy, sourceStatus)}
		<WindowControlSource route="judgement" days={windowDays} {presets} {ready} {busy} {sourceNotes} {sourceStatus} onChange={choice.select} />
		<PanelGroup id={grouping.id} title={grouping.title} panels={grouping.panels.length}>
			{#each grouping.panels as id (id)}
				{#if id === 'merged-stories'}
					<MergedStoriesPanel days={data.merges} viewport={publishedViewport}
						height={console.chart_height} width={console.chart_width}
						tickDensity={data.chart.tick_density} readoutMaxShare={data.chart.readout_max_share} />
				{:else if id === 'holdout-margin'}
					<HoldoutMargin coverage={markSpan} commonCoverage={publishedWindow}
						marks={data.holdout.read.state === 'read' ? data.holdout.marks : null}
						agreedScores={data.holdout.read.state === 'read' ? data.holdout.agreedScores : null}
						evidence={markNotes} skipped={data.holdout.skipped} marked={data.holdout.marked}
						line={data.holdout.line} axisBelow={axis.below} axisAbove={axis.above} weights={data.holdout.weights}
						height={console.chart_height} width={console.chart_width} readoutMaxShare={data.chart.readout_max_share} />
				{/if}
			{/each}
		</PanelGroup>
	{/snippet}
</JudgeObservations>
