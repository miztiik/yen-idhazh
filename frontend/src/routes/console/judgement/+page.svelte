<script lang="ts">
	/** How the independent nightly content-similarity Judge performed. */
	import { useWindowChoice } from '$lib/console/window-slot';
	import { consoleKnobs, judgeObservationRules, routeConsole } from '$lib/console/route-console';
	import WindowControlSource from '$lib/components/WindowControlSource.svelte';
	import JudgeObservations from './JudgeObservations.svelte';

	let { data } = $props();
	const console = consoleKnobs();
	const configured = routeConsole('judgement');
	const rules = judgeObservationRules(configured.knobs);
	const [observations] = configured.panel_groups;

	const presets = console.window_presets;
	const choice = useWindowChoice();
	const windowDays = $derived(choice.days);
</script>

<svelte:head>
	<title>Judgement &mdash; Console &mdash; {data.ui.site_title}</title>
</svelte:head>

<JudgeObservations {windowDays} group={observations} {rules} knobs={console} chart={data.chart} assemblyFloor={data.assemblyFloor}>
	{#snippet windowControl(ready, busy, sourceStatus)}
		<WindowControlSource route="judgement" days={windowDays} {presets} {ready} {busy} {sourceStatus} onChange={choice.select} />
	{/snippet}
</JudgeObservations>
