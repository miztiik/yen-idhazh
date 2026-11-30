<script lang="ts">
	/** Give Council and Gardener the same UTC dates without joining their evidence. */
	import PanelGroup from '$lib/components/PanelGroup.svelte';
	import RouteStatus from '$lib/components/RouteStatus.svelte';
	import WindowControlSource from '$lib/components/WindowControlSource.svelte';
	import { windowOfDays } from '$lib/charts/viewport';
	import { consoleKnobs, routeConsole } from '$lib/console/route-console';
	import { utcSpan } from '$lib/console/window-coverage';
	import { useConsoleUtcDay, useWindowChoice } from '$lib/console/window-slot';
	import GardenerActivity from '$lib/console/operations/GardenerActivity.svelte';
	import LiveTelemetryPanel from '$lib/console/operations/LiveTelemetryPanel.svelte';
	import PagesPublicationPanel from '$lib/console/operations/PagesPublicationPanel.svelte';
	import { useOperationReads } from '$lib/console/operations/operation-reads.svelte';
	import { operationsBlockRules } from '$lib/console/operations/status-block-rules';
	import CouncilRunsPanel from './CouncilRunsPanel.svelte';

	let { data } = $props();
	const knobs = consoleKnobs();
	const route = routeConsole('operations');
	const { panel_groups } = route;
	const blockRules = operationsBlockRules(route.knobs);
	const choice = useWindowChoice();
	const utcDay = useConsoleUtcDay();
	const days = $derived(choice.days);
	const viewport = $derived.by(() => {
		const today = utcDay();
		return today === null ? null : windowOfDays(today, days, knobs.today_anchor);
	});
	const chart = __OPERATIONS_CHART__;
	const reads = useOperationReads({
		days: Math.max(...knobs.window_presets), presets: knobs.window_presets,
		maxFiles: __EXPLORER_CONFIG__.max_files, maxBytes: __EXPLORER_CONFIG__.max_fetch_bytes
	});
	const sourceNotes = $derived.by(() => {
		const notes = [];
		const pages = reads.pages.range;
		const live = reads.liveTelemetry.range;
		const council = reads.council.range;
		const gardener = reads.gardener.range;
		if (pages) notes.push(`Pages publication request: ${utcSpan({ start: pages.from, end: pages.to })}.`);
		if (live) notes.push(`Live telemetry run request: ${utcSpan({ start: live.from, end: live.to })}.`);
		if (council) notes.push(`Council digest files: ${utcSpan({ start: council.from, end: council.to })}. An older digest can be judged later.`);
		if (gardener) notes.push(`Gardener task files: ${utcSpan({ start: gardener.from, end: gardener.to })}.`);
		if (notes.length) notes.push('The widest preset sets the read limit. A monthly pack can start before its first report. Charts show only the selected UTC dates.');
		return notes;
	});
</script>

<svelte:head>
	<title>Operations &mdash; Console &mdash; {data.ui.site_title}</title>
</svelte:head>

<WindowControlSource route="operations" {days} presets={knobs.window_presets}
	busy={reads.busy} {sourceNotes} ready={viewport !== null}
	onChange={choice.select} />
<RouteStatus route="operations" answers={reads.answers} {days} shimmerAfterMs={knobs.shimmer_after_ms} onRetry={reads.retry}
	clientOnly retryWhileLoading>
	{#each panel_groups as group (group.id)}
		<PanelGroup id={group.id} title={group.title} panels={group.panels.length}>
			{#each group.panels as id (id)}
				{#if id === 'pages-publication'}
					<PagesPublicationPanel {viewport} {days} {knobs} {chart} rules={blockRules} reading={reads.pages} />
				{:else if id === 'live-telemetry'}
					<LiveTelemetryPanel {viewport} {days} {knobs} {chart} rules={blockRules} reading={reads.liveTelemetry} />
				{:else if id === 'council-runs'}
					<CouncilRunsPanel {viewport} {knobs} {chart} reading={reads.council} />
				{:else if id === 'gardener-activity'}
					<GardenerActivity {viewport} {days} {knobs} {chart} tracks={reads.tracks} reading={reads.gardener}
						onRetryPacks={reads.retryPacks} />
				{/if}
			{/each}
		</PanelGroup>
	{/each}
</RouteStatus>
