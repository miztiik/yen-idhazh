<script lang="ts">
	/** Where does each source stand, and what did the ranking do with its articles? */
	import { goto } from '$app/navigation';
	import { base } from '$app/paths';
	import { datedSourceNotes } from '$lib/console/source-notes';
	import { consoleKnobs, routeConsole, routeKnobs } from '$lib/console/route-console';
	import { usePanelRead } from '$lib/console/panel-read.svelte';
	import { whyChosenQuery } from '$lib/console/queries/voices';
	import { evidenceOf, rowsOf, stateOf } from '$lib/console/voices/record';
	import { sourceHealth } from '$lib/console/voices/source-health';
	import { rankingDiscount } from '$lib/console/voices/ranking-discount';
	import { retirementDrawing } from '$lib/console/voices/retiring';
	import { whyChosen } from '$lib/console/voices/why-chosen';
	import { voicesTabHref, voicesTabs } from '$lib/console/voices/tabs';
	import { useNumberFormat } from '$lib/number-format-context';
	import ConsoleRouteFrame from '$lib/components/ConsoleRouteFrame.svelte';
	import PanelGroup from '$lib/components/PanelGroup.svelte';
	import SourceHealthPanel from '$lib/console/voices/SourceHealthPanel.svelte';
	import RetiringPanel from '$lib/console/voices/RetiringPanel.svelte';
	import RankingDiscountPanel from '$lib/console/voices/RankingDiscountPanel.svelte';
	import WhyChosenPanel from '$lib/console/voices/WhyChosenPanel.svelte';

	let { data } = $props();
	const console = consoleKnobs();
	const [, standing, ranking] = routeConsole('voices').panel_groups;
	const knobs = routeKnobs('voices', ['why_chosen_rows']);
	const tabs = voicesTabs(base);
	const read = usePanelRead(whyChosenQuery, ['why-chosen']);
	const numberFormat = useNumberFormat();
	const census = $derived(sourceHealth(data.sourceView, console.source_rows));
	const discount = $derived(rankingDiscount(data.sourceView, console.source_rows));
	const retirement = $derived(retirementDrawing(data.retiring, data.chart.tick_density));
	const chosen = $derived(whyChosen(rowsOf(read.answer), knobs.why_chosen_rows, numberFormat));
	const sourceReportDay = $derived(typeof data.sourceView?.generated_at === 'string' ? data.sourceView.generated_at.slice(0, 10) : '');
	const sourceNotes = $derived([
		...datedSourceNotes('build', 'Source decisions (report day)', sourceReportDay ? [sourceReportDay] : []),
		...datedSourceNotes('build', 'Source publishing record', data.retiring?.dates ?? []),
		...read.sourceNotes
	]);
</script>

<svelte:head><title>Voices &mdash; Ranking &mdash; Console &mdash; {data.ui.site_title}</title></svelte:head>
<ConsoleRouteFrame route="voices" days={read.days} presets={console.window_presets} ready={read.ready}
	busy={read.busy} answers={read.answers} through={read.through} shimmerAfterMs={console.shimmer_after_ms}
	onWindowChange={read.selectWindow} onRetry={read.retry} {sourceNotes}
	{tabs} activeTab="ranking" tabsLabel="Voices sections"
	onTabSelect={(id) => void goto(voicesTabHref(id, base), { noScroll: true, keepFocus: true })}>
	<div role="tabpanel" aria-labelledby="route-tab-ranking">
		<PanelGroup id={standing.id} title={standing.title} panels={standing.panels.length}>
			<SourceHealthPanel {census} chart={data.chart}/>
			<RetiringPanel strip={data.retiring} drawing={retirement} cap={console.source_rows} readoutMaxShare={data.chart.readout_max_share} width={console.chart_width} height={console.chart_height}/>
		</PanelGroup>
		<PanelGroup id={ranking.id} title={ranking.title} panels={ranking.panels.length} defer onVisible={read.reveal}>
			<RankingDiscountPanel {discount} width={console.chart_width} height={console.chart_height}/>
			<WhyChosenPanel view={chosen} panelState={stateOf(read.answer)} width={console.chart_width} height={console.chart_height} readoutMaxShare={data.chart.readout_max_share} notes={evidenceOf(read.answer, read.range)}/>
		</PanelGroup>
	</div>
</ConsoleRouteFrame>
