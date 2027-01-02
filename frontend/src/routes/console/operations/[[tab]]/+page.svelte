<script lang="ts">
	/** Give each Operations workflow tab the same UTC dates while querying only the active view. */
	import { goto } from '$app/navigation';
	import { base } from '$app/paths';
	import { page } from '$app/state';
	import ConsoleRouteFrame from '$lib/components/ConsoleRouteFrame.svelte';
	import PanelGroup from '$lib/components/PanelGroup.svelte';
	import { windowOfDays } from '$lib/charts/viewport';
	import { consoleKnobs, routeConsole } from '$lib/console/route-console';
	import { datedSourceNotes, panelSourceNotes } from '$lib/console/source-notes';
	import { evidenceOf } from '$lib/console/voices/record';
	import { useConsoleUtcDay, useWindowChoice } from '$lib/console/window-slot';
	import GardenerActivity from '$lib/console/operations/GardenerActivity.svelte';
	import LedgerRankingPanel from '$lib/console/operations/LedgerRankingPanel.svelte';
	import LedgerStoragePanel from '$lib/console/operations/LedgerStoragePanel.svelte';
	import type { LedgerStorageRules } from '$lib/console/operations/ledger-storage';
	import { routeKnobs, routePolarity } from '$lib/console/route-console';
	import LiveTelemetryPanel from '$lib/console/operations/LiveTelemetryPanel.svelte';
	import PagesPublicationPanel from '$lib/console/operations/PagesPublicationPanel.svelte';
	import CorpusRunsPanel from '$lib/console/operations/CorpusRunsPanel.svelte';
	import { useOperationReads } from '$lib/console/operations/operation-reads.svelte';
	import { writeInstant } from '$lib/console/operations/gardener-activity';
	import { operationsBlockRules } from '$lib/console/operations/status-block-rules';
	import {
		OPERATIONS_TABS,
		operationsTabHref,
		panelsForOperationsTab,
		resolveOperationsTab,
		resolveOperationsTabFromLocation
	} from '$lib/console/operations/tabs';
	import CouncilRunsPanel from '../CouncilRunsPanel.svelte';
	import ThinkleView from '$lib/console/thinkle/ThinkleView.svelte';

	let { data } = $props();
	const knobs = consoleKnobs();
	const route = routeConsole('operations');
	const { panel_groups } = route;
	const blockRules = operationsBlockRules(route.knobs);
	const ledgerKnobs = routeKnobs('operations', ['ledger_behind_after_days', 'ledger_growth_min_bytes', 'ledger_top_shown',
		'ledger_stack_series', 'ledger_deviation_sd', 'ledger_deviation_min_changes']);
	const ledgerRules: LedgerStorageRules = {
		behindAfterDays: ledgerKnobs.ledger_behind_after_days,
		growthMinBytes: ledgerKnobs.ledger_growth_min_bytes,
		topShown: ledgerKnobs.ledger_top_shown,
		stackSeries: ledgerKnobs.ledger_stack_series,
		deviationSd: ledgerKnobs.ledger_deviation_sd,
		deviationMinChanges: ledgerKnobs.ledger_deviation_min_changes
	};
	const ledgerPolarity = routePolarity('operations', ['ledger_growth']).ledger_growth;
	const choice = useWindowChoice();
	const utcDay = useConsoleUtcDay();
	const days = $derived(choice.days);
	const paramTab = $derived(page.params.tab);
	const queryTab = $derived(page.url.searchParams.get('tab'));
	const activeTab = $derived(resolveOperationsTabFromLocation(paramTab, queryTab));
	const tabs = $derived(
		OPERATIONS_TABS.map((tab) => ({ ...tab, href: operationsTabHref(tab.id, base) }))
	);
	const viewport = $derived.by(() => {
		const today = utcDay();		return today === null ? null : windowOfDays(today, days, knobs.today_anchor);
	});
	const chart = __OPERATIONS_CHART__;
	const gardenerConfig = __OPERATIONS_GARDENER__;
	const reads = useOperationReads({
		days: () => days,
		activeTab: () => activeTab,
		presets: knobs.window_presets,
		maxFiles: __EXPLORER_CONFIG__.max_files,
		maxBytes: __EXPLORER_CONFIG__.max_fetch_bytes
	});
	const councilSource = 'Council digest reports';
	const gardenerSource = 'Gardener task reports';
	const councilGaps = $derived(evidenceOf(reads.council.answer, reads.council.range));
	const gardenerGaps = $derived(evidenceOf(reads.gardener.answer, reads.gardener.range));
	const sourceStatus = $derived.by(() => {
		const notes =
			activeTab === 'council' && councilGaps.length > 0
				? [`${councilSource}: ${councilGaps.join(' ')}`]
				: activeTab === 'gardener' && gardenerGaps.length > 0
					? [`${gardenerSource}: ${gardenerGaps.join(' ')}`]
					: [];
		return notes.join(' ') || undefined;
	});
	const sourceNotes = $derived.by(() => {
		if (activeTab === 'publication') {
			return [
				...panelSourceNotes('Pages publication reports', reads.pages.answer, reads.pages.range),
				...panelSourceNotes('Live telemetry run reports', reads.liveTelemetry.answer, reads.liveTelemetry.range)
			];
		}
		if (activeTab === 'corpus') {
			return panelSourceNotes('Corpus harvest receipts', reads.corpus.answer, reads.corpus.range);
		}
		if (activeTab === 'council') {
			return panelSourceNotes(councilSource, reads.council.answer, reads.council.range);
		}
		if (activeTab === 'thinkle') {
			return panelSourceNotes('Thinkle run records', reads.thinkle.answer, reads.thinkle.range);
		}
		return [
			...panelSourceNotes(gardenerSource, reads.gardener.answer, reads.gardener.range),
			...(viewport === null
				? []
				: datedSourceNotes(
						'staged',
						'Verified pack writes',
						Object.values(reads.tracks).flatMap((track) => track.writes.map((write) => writeInstant(write).slice(0, 10))),
						viewport
					))
		];
	});

	$effect(() => {
		const hasLegacyQuery = page.url.searchParams.has('tab');
		const invalidParam = paramTab !== undefined && paramTab !== activeTab;
		if (!hasLegacyQuery && !invalidParam) return;
		const nextUrl = new URL(page.url);
		nextUrl.searchParams.delete('tab');
		void goto(`${operationsTabHref(activeTab, base)}${nextUrl.search}${nextUrl.hash}`, {
			replaceState: true,
			noScroll: true,
			keepFocus: true
		});
	});

	function selectTab(next: string) {
		const resolved = resolveOperationsTab(next);
		if (resolved === activeTab && page.params.tab === resolved && !page.url.searchParams.has('tab')) return;
		const nextUrl = new URL(page.url);
		nextUrl.searchParams.delete('tab');
		void goto(`${operationsTabHref(resolved, base)}${nextUrl.search}${nextUrl.hash}`, {
			replaceState: false,
			noScroll: true,
			keepFocus: true
		});
	}
</script>

<svelte:head>
	<title>Operations &mdash; Console &mdash; {data.ui.site_title}</title>
</svelte:head>

<ConsoleRouteFrame
	route="operations"
	{days}
	presets={knobs.window_presets}
	busy={reads.busy}
	{sourceNotes}
	{sourceStatus}
	ready={viewport !== null}
	onWindowChange={choice.select}
	{tabs}
	{activeTab}
	tabsLabel="Operations sections"
	onTabSelect={selectTab}
	answers={reads.answers}
	shimmerAfterMs={knobs.shimmer_after_ms}
	onRetry={reads.retry}
	clientOnly
	retryWhileLoading
>
	<div role="tabpanel" aria-labelledby="route-tab-{activeTab}" data-operations-tabpanel={activeTab}>
		{#each panel_groups as group (group.id)}
			{@const visiblePanels = panelsForOperationsTab(group.panels, activeTab)}
			{#if visiblePanels.length > 0}
				<PanelGroup id={group.id} title={group.title} panels={visiblePanels.length}>
					{#each visiblePanels as id (id)}
						{#if id === 'pages-publication'}
							<PagesPublicationPanel {viewport} {days} {knobs} {chart} rules={blockRules} reading={reads.pages} />
						{:else if id === 'live-telemetry'}
							<LiveTelemetryPanel {viewport} {days} {knobs} {chart} rules={blockRules} reading={reads.liveTelemetry} />
						{:else if id === 'council-runs'}
							<CouncilRunsPanel {viewport} {knobs} {chart} reading={reads.council} partial={councilGaps.length > 0} />
						{:else if id === 'corpus-harvester'}
							<CorpusRunsPanel {viewport} {days} {knobs} {chart} rules={blockRules} reading={reads.corpus} confirmed={reads.corpusConfirmed} />
						{:else if id === 'ledger-storage'}
							<LedgerStoragePanel {viewport} reading={reads.gardener} {knobs} {chart} rules={ledgerRules} polarity={ledgerPolarity} />
						{:else if id === 'ledger-ranking'}
							<LedgerRankingPanel {viewport} today={utcDay()} reading={reads.gardener} packing={reads.packing} {knobs} {chart}
								rules={ledgerRules} polarity={ledgerPolarity} />
						{:else if id === 'gardener-activity'}
							<GardenerActivity {viewport} today={utcDay()} {days} {knobs} {chart} {gardenerConfig} tracks={reads.tracks}
								reading={reads.gardener} packing={reads.packing} {ledgerRules}
								retryingPacks={reads.retryingPacks} onRetryPacks={reads.retryPacks} />
						{:else if id === 'thinkle'}
							<ThinkleView {viewport} reading={reads.thinkle} />
						{/if}
					{/each}
				</PanelGroup>
			{/if}
		{/each}
	</div>
</ConsoleRouteFrame>
