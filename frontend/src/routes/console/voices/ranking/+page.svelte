<script lang="ts">
	/** Explain feed work and editorial selections without changing either. */
	import { goto } from '$app/navigation';
	import { base } from '$app/paths';
	import ConsoleRouteFrame from '$lib/components/ConsoleRouteFrame.svelte';
	import PanelGroup from '$lib/components/PanelGroup.svelte';
	import { consoleKnobs, routeConsole, routeKnobs } from '$lib/console/route-console';
	import ArticleCurationPanels from '$lib/console/voices/curation/ArticleCurationPanels.svelte';
	import FeedCurationPanels from '$lib/console/voices/curation/FeedCurationPanels.svelte';
	import SelectionCurationPanels from '$lib/console/voices/curation/SelectionCurationPanels.svelte';
	import { useCurationReads } from '$lib/console/voices/curation/read-curation.svelte';
	import { voicesTabHref, voicesTabs } from '$lib/console/voices/tabs';

	let { data } = $props();
	const console = consoleKnobs();
	const [, standing, ranking] = routeConsole('voices').panel_groups;
	const knobs = routeKnobs('voices', ['why_chosen_rows', 'top_voices']);
	const tabs = voicesTabs(base);
	const read = useCurationReads();
</script>

<svelte:head><title>Content Curation &mdash; Voices &mdash; Console &mdash; {data.ui.site_title}</title></svelte:head>
<ConsoleRouteFrame route="voices" days={read.days} presets={console.window_presets} ready={read.ready}
	busy={read.busy} answers={read.answers} through={read.through} shimmerAfterMs={console.shimmer_after_ms}
	onWindowChange={read.selectWindow} onRetry={read.retry} sourceNotes={read.sourceNotes}
	{tabs} activeTab="ranking" tabsLabel="Voices sections"
	onTabSelect={(id) => void goto(voicesTabHref(id, base), { noScroll: true, keepFocus: true })}>
	<div role="tabpanel" aria-labelledby="route-tab-ranking">
		<PanelGroup id={standing.id} title={standing.title} panels={standing.panels.length}>
			<FeedCurationPanels answer={read.reads.feeds.answer} range={read.reads.feeds.range} chart={data.chart}
				names={data.names} cap={console.source_rows} reasons={knobs.top_voices}/>
		</PanelGroup>
		<PanelGroup id={ranking.id} title={ranking.title} panels={ranking.panels.length}>
			<SelectionCurationPanels answer={read.reads.selection.answer} range={read.reads.selection.range} chart={data.chart}
				names={data.names} publishers={data.publishers} reasons={knobs.top_voices} choiceRows={knobs.why_chosen_rows}
				scoreCeiling={data.scoreCeiling} minimumScore={data.minimumScore}/>
			<ArticleCurationPanels feeds={read.reads.feeds} selection={read.reads.selection} published={read.reads.published}
				rejected={read.reads.rejected} chart={data.chart} catalog={data.feeds} publishers={data.publishers} reasons={knobs.top_voices} />
		</PanelGroup>
	</div>
</ConsoleRouteFrame>
