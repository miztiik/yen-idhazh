<script lang="ts">
	/** What did the model say each published article is, and how did that mix move? */
	import { goto } from '$app/navigation';
	import { base } from '$app/paths';
	import { useHardwareSelection } from '$lib/console/machine/hardware-selection.svelte';
	import type { HardwareGrain } from '$lib/console/machine/hardware-slots';
	import { usePanelRead } from '$lib/console/panel-read.svelte';
	import { RUN_GRAIN_COLLAPSE_DAYS } from '$lib/console/project-run-day-series';
	import { classificationQuery } from '$lib/console/queries/voices';
	import { consoleKnobs, routeConsole, routePolarity } from '$lib/console/route-console';
	import { classificationSlots, kindChart, sentimentChart, stanceCharts } from '$lib/console/voices/classification';
	import { datesOf, evidenceOf, rowsOf } from '$lib/console/voices/record';
	import { voicesTabHref, voicesTabs } from '$lib/console/voices/tabs';
	import ConsoleRouteFrame from '$lib/components/ConsoleRouteFrame.svelte';
	import PanelGroup from '$lib/components/PanelGroup.svelte';
	import ClassificationPanel from '$lib/console/voices/ClassificationPanel.svelte';

	let { data } = $props();
	const console = consoleKnobs();
	const [, , , group] = routeConsole('voices').panel_groups;
	const panelIds = ['article-kinds', 'article-sentiment', 'article-stances'] as const;
	const polarity = routePolarity('voices', panelIds);
	const floor = console.min_attempts_for_rate;
	const tabs = voicesTabs(base);
	const read = usePanelRead(classificationQuery, panelIds);
	let grain = $state<HardwareGrain>('run');
	const calendar = $derived(read.range ? datesOf(read.range) : []);
	const collapsed = $derived(calendar.length >= RUN_GRAIN_COLLAPSE_DAYS);
	const drawn = $derived<HardwareGrain>(collapsed ? 'day' : grain);
	const slots = $derived(classificationSlots(rowsOf(read.answer), calendar, drawn));
	const selection = useHardwareSelection(() => slots, (index) => slots[index].rows.length > 0);
	const kinds = $derived(kindChart(slots, floor));
	const sentiment = $derived(sentimentChart(slots, floor));
	const stances = $derived(stanceCharts(slots, floor));
	const view = $derived({
		slots, selection, grain: drawn, collapsed, floor, chart: data.chart,
		answer: read.answer, notes: evidenceOf(read.answer, read.range),
		onGrain: (next: HardwareGrain) => { grain = next; selection.clear(); }
	});
</script>

<svelte:head><title>Voices &mdash; Classification &mdash; Console &mdash; {data.ui.site_title}</title></svelte:head>
<ConsoleRouteFrame route="voices" days={read.days} presets={console.window_presets} ready={read.ready}
	busy={read.busy} answers={read.answers} through={read.through} shimmerAfterMs={console.shimmer_after_ms}
	onWindowChange={read.selectWindow} onRetry={read.retry} sourceNotes={read.sourceNotes}
	{tabs} activeTab="classification" tabsLabel="Voices sections"
	onTabSelect={(id) => void goto(voicesTabHref(id, base), { noScroll: true, keepFocus: true })}>
	<div role="tabpanel" aria-labelledby="route-tab-classification">
		<PanelGroup id={group.id} title={group.title} panels={group.panels.length} onVisible={read.reveal}>
			<ClassificationPanel id="article-kinds" title="Article kind" {view} charts={[kinds]}
				polarity={polarity['article-kinds']} help={[
					'One kind per article. Bars split the articles that have one, largest at the bottom; the rest are counted below.',
					...kinds.about]}/>
			<ClassificationPanel id="article-sentiment" title="Sentiment" {view} charts={[sentiment]}
				polarity={polarity['article-sentiment']} help={[
					'Bars set positive against negative, positive at the bottom. Neutral and unclassified are counted below.',
					...sentiment.about]}/>
			<ClassificationPanel id="article-stances" title="Stances" {view} charts={stances.charts}
				unplotted={stances.unplotted} polarity={polarity['article-stances']} help={[
					'Each heading is the question the model answers about an article. Bars split the articles that took a side, largest at the bottom.',
					'The headline is the share of all articles that took a side.']}/>
		</PanelGroup>
	</div>
</ConsoleRouteFrame>
