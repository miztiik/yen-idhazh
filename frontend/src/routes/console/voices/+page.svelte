<script lang="ts">
	/** Who supplied the published articles in the selected window? */
	import { goto } from '$app/navigation';
	import { base } from '$app/paths';
	import ConsoleRouteFrame from '$lib/components/ConsoleRouteFrame.svelte';
	import PanelGroup from '$lib/components/PanelGroup.svelte';
	import { usePanelRead } from '$lib/console/panel-read.svelte';
	import { topVoicesQuery } from '$lib/console/queries/voices';
	import { consoleKnobs, routeConsole, routeKnobs, routePolarity } from '$lib/console/route-console';
	import MixPanel from '$lib/console/voices/MixPanel.svelte';
	import { useArticleMix } from '$lib/console/voices/article-mix.svelte';
	import { voicesTabHref, voicesTabs } from '$lib/console/voices/tabs';
	import { topVoicesChart } from '$lib/console/voices/top-voices';

	let { data } = $props();
	const console = consoleKnobs();
	const [group] = routeConsole('voices').panel_groups;
	const knobs = routeKnobs('voices', ['top_voices']);
	const polarity = routePolarity('voices', ['top-voices']);
	const tabs = voicesTabs(base);
	const read = usePanelRead(topVoicesQuery, ['top-voices']);
	const mix = useArticleMix(() => read, console.min_attempts_for_rate, () => data.chart);
	const chart = $derived(topVoicesChart(mix.view.slots, knobs.top_voices, console.min_attempts_for_rate));
</script>

<svelte:head><title>Voices &mdash; Console &mdash; {data.ui.site_title}</title></svelte:head>
<ConsoleRouteFrame route="voices" days={read.days} presets={console.window_presets} ready={read.ready}
	busy={read.busy} answers={read.answers} through={read.through} shimmerAfterMs={console.shimmer_after_ms}
	onWindowChange={read.selectWindow} onRetry={read.retry} sourceNotes={read.sourceNotes}
	{tabs} activeTab="voices" tabsLabel="Voices sections"
	onTabSelect={(id) => void goto(voicesTabHref(id, base), { noScroll: true, keepFocus: true })}>
	<div role="tabpanel" aria-labelledby="route-tab-voices">
		<PanelGroup id={group.id} title={group.title} panels={group.panels.length} onVisible={read.reveal}>
			<MixPanel id="top-voices" title="Top voices" view={mix.view} charts={[chart]} polarity={polarity['top-voices']}
				help={['Published articles by the source that supplied them. Bars count the largest voices in this window, the largest at the bottom.',
					'The headline is their share of everything published; the key counts every other voice together.']} />
		</PanelGroup>
	</div>
</ConsoleRouteFrame>
