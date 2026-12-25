<script lang="ts">
	/** Show how published articles were classified, one chart per question, beside the existing Voices page. */
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { base } from '$app/paths';
	import ConsoleRouteFrame from '$lib/components/ConsoleRouteFrame.svelte';
	import { consoleKnobs } from '$lib/console/route-console';
	import { useWindowChoice } from '$lib/console/window-slot';
	import ClassificationMixPanel from '$lib/console/voices/ClassificationMixPanel.svelte';
	import { editionNotes } from '$lib/console/voices/edition-notes';
	import { voicesTabHref, voicesTabs } from '$lib/console/voices/voices-tabs';

	let { data } = $props();
	const knobs = consoleKnobs();
	const choice = useWindowChoice();
	const tabs = voicesTabs(base);
	let ready = $state(false);
	onMount(() => { ready = true; });
	function selectTab(id: string) {
		void goto(voicesTabHref(id, base), { noScroll: true, keepFocus: true });
	}
</script>

<svelte:head><title>Voices &mdash; Classification &mdash; Console &mdash; {data.ui.site_title}</title></svelte:head>

<ConsoleRouteFrame route="voices" days={choice.days} presets={knobs.window_presets} {ready}
	sourceNotes={editionNotes(data.classifications, choice.days)}
	onWindowChange={choice.select} {tabs} activeTab="classification" tabsLabel="Voices sections" onTabSelect={selectTab}>
	<div role="tabpanel" aria-labelledby="route-tab-classification">
		<ClassificationMixPanel chart={data.chart} data={data.classifications} />
	</div>
</ConsoleRouteFrame>
