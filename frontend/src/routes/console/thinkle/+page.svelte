<script lang="ts">
	/** Show Thinkle's runs on their own console page, over the same UTC days as the other routes. */
	import ConsoleRouteFrame from '$lib/components/ConsoleRouteFrame.svelte';
	import { windowOfDays } from '$lib/charts/viewport';
	import { useOperationReads } from '$lib/console/operations/operation-reads.svelte';
	import { consoleKnobs } from '$lib/console/route-console';
	import { panelSourceNotes } from '$lib/console/source-notes';
	import ThinkleView from '$lib/console/thinkle/ThinkleView.svelte';
	import { useConsoleUtcDay, useWindowChoice } from '$lib/console/window-slot';

	let { data } = $props();
	const knobs = consoleKnobs();
	const choice = useWindowChoice();
	const utcDay = useConsoleUtcDay();
	const days = $derived(choice.days);
	const viewport = $derived.by(() => {
		const today = utcDay();
		return today === null ? null : windowOfDays(today, days, knobs.today_anchor);
	});
	const reads = useOperationReads({
		days: () => days,
		activeTab: () => 'thinkle',
		presets: knobs.window_presets,
		maxFiles: __EXPLORER_CONFIG__.max_files,
		maxBytes: __EXPLORER_CONFIG__.max_fetch_bytes
	});
	const sourceNotes = $derived(panelSourceNotes('Thinkle run records', reads.thinkle.answer, reads.thinkle.range));
</script>

<svelte:head>
	<title>Thinkle &mdash; Console &mdash; {data.ui.site_title}</title>
</svelte:head>

<ConsoleRouteFrame
	route="thinkle"
	{days}
	presets={knobs.window_presets}
	busy={reads.busy}
	{sourceNotes}
	ready={viewport !== null}
	onWindowChange={choice.select}
	answers={reads.answers}
	shimmerAfterMs={knobs.shimmer_after_ms}
	onRetry={reads.retry}
	clientOnly
	retryWhileLoading
>
	<ThinkleView {viewport} reading={reads.thinkle} />
</ConsoleRouteFrame>
