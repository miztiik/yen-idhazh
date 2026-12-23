<script lang="ts">
	/** Route Hardware's three static entries and mount only the active comparison. */
	import { onMount } from 'svelte';
	import { afterNavigate, goto } from '$app/navigation';
	import { base } from '$app/paths';
	import { page } from '$app/state';
	import ConsoleRouteFrame from '$lib/components/ConsoleRouteFrame.svelte';
	import PanelGroup from '$lib/components/PanelGroup.svelte';
	import Panel from '$lib/components/Panel.svelte';
	import { daysInWindow, windowOfDays } from '$lib/charts/viewport';
	import { useConsoleUtcDay, useWindowChoice } from '$lib/console/window-slot';
	import { providePanelControls } from '$lib/console/panel-controls';
	import { consoleKnobs, routeConsole, routeKnobs, routePolarity, tokenDeviationRules } from '$lib/console/route-console';
	import { settingsRules } from '$lib/console/settings-moved';
	import { rowsOf, stateOf } from '$lib/console/voices/record';
	import { platformMixQuery, slowerOnSameWorkQuery, readAgainstWrittenQuery } from '$lib/console/queries/machine';
	import * as queries from '$lib/console/queries/hardware-tabs';
	import { MACHINE_TABS, machineGroupAt, machineTabHref, panelsForMachineTab, resolveMachineTab } from '$lib/console/machine/tabs';
	import { useMachineReads } from '$lib/console/machine/machine-reads.svelte';
	import { readyWork, readyWorkHosts } from '$lib/console/machine/ready-work';
	import { shardRam } from '$lib/console/machine/shard-ram';
	import RunnerPlacements from '$lib/console/machine/RunnerPlacements.svelte';
	import ServingThroughput from '$lib/console/machine/ServingThroughput.svelte';
	import TaskResourcePanel from '$lib/console/machine/TaskResourcePanel.svelte';
	import ShardRamPanel from '$lib/console/machine/ShardRamPanel.svelte';
	import SlowerOnSameWork from '$lib/console/machine/SlowerOnSameWork.svelte';
	import PromptSlotPanels from '$lib/console/machine/PromptSlotPanels.svelte';
	import LinkedModelPanels from '$lib/console/machine/LinkedModelPanels.svelte';

	let { data } = $props();
	const knobs = consoleKnobs();
	const route = routeConsole('machine');
	const hardware = routeKnobs('machine', ['serving_processor_limit', 'memory_tightest_shards', 'memory_room_guide_gib',
		'read_write_history_runs', 'read_write_min_prior_runs', 'read_write_stddev_multiplier', 'panels_per_row']);
	const deviations = tokenDeviationRules(hardware);
	const polarity = routePolarity('machine', ['platform-mix', 'serving-throughput', 'task-cpu', 'shard-elapsed',
		'processor-use', 'article-cost', 'shard-memory', 'context-headroom', 'prompt-used', 'prompt-left', 'prompt-reuse',
		'tokens-read', 'tokens-written']);
	const choice = useWindowChoice();
	const utcDay = useConsoleUtcDay();
	const days = $derived(choice.days);
	const chart = $derived(data.machineConfig.chart);
	const param = $derived(page.params.tab);
	let locationReady = $state(false);
	const legacy = $derived(locationReady ? page.url.searchParams.get('tab') : null);
	const activeTab = $derived(resolveMachineTab(param, legacy));
	const tabs = MACHINE_TABS.map((tab) => ({ ...tab, href: machineTabHref(tab.id, base) }));
	const today = $derived(utcDay());
	const viewport = $derived(today === null ? null : windowOfDays(today, days, knobs.today_anchor));
	const calendar = $derived(viewport === null ? [] : daysInWindow(viewport));
	const span = $derived(viewport === null ? null : { from: viewport.start, to: viewport.end, days, asked: days });
	const maximum = Math.max(...knobs.window_presets);
	const fixedViewport = $derived(today === null ? null : windowOfDays(today, maximum, knobs.today_anchor));
	const widest = $derived(fixedViewport === null ? null : {
		from: fixedViewport.start, to: fixedViewport.end, days: maximum, asked: maximum
	});
	const options = $derived({
		...deviations, settingsFrom: data.settingsMoved?.compared_from ?? null,
		settingsThrough: data.read ? data.band.verdict.date : null,
		changeDays: data.settingsMoved?.changes.map((change) => change.date) ?? []
	});
	const reads = useMachineReads({ tab: () => activeTab, window: () => span, widest: () => widest, tokenOptions: () => options });
	providePanelControls(reads.controls);
	const modelRule = $derived(settingsRules(data, { from: span?.from ?? '', to: span?.to ?? '' }, 'none',
		undefined, { quietWhenUnchanged: true }));
	const hosts = $derived(reads.answer(platformMixQuery));
	const serving = $derived(reads.answer(queries.servingCohortsQuery));
	const task = $derived(reads.answer(queries.readyTaskQuery));
	const memory = $derived(reads.answer(queries.shardRamQuery));
	const fixedWork = $derived(reads.answer(slowerOnSameWorkQuery));
	const hostFor = $derived(readyWorkHosts(rowsOf(reads.answer(queries.shardHostQuery))));
	const taskRows = $derived(readyWork(rowsOf(task), hostFor));
	const memoryRows = $derived(shardRam(rowsOf(memory), hostFor));

	function canonicalizeLocation() {
		const url = new URL(window.location.href);
		const queryTab = url.searchParams.get('tab');
		const pathTab = resolveMachineTab(param, queryTab);
		const section = machineGroupAt(url.hash, route.panel_groups);
		if (queryTab === null && (!section || section.tab === pathTab && section.hash === url.hash)) return;
		url.searchParams.delete('tab');
		const hash = section?.hash ?? url.hash;
		void goto(`${machineTabHref(section?.tab ?? pathTab, base)}${url.search}${hash}`, {
			replaceState: true, noScroll: hash === '', keepFocus: true
		});
	}
	afterNavigate(() => { if (locationReady) canonicalizeLocation(); });
	onMount(() => {
		locationReady = true;
		// Wait for native fragment navigation to add its history entry before canonicalizing it.
		window.addEventListener('hashchange', canonicalizeLocation);
		canonicalizeLocation();
		return () => window.removeEventListener('hashchange', canonicalizeLocation);
	});

	function openTab(id: string) {
		const resolved = resolveMachineTab(id);
		if (resolved === param && legacy === null && page.url.hash === '') return;
		const url = new URL(page.url);
		url.searchParams.delete('tab');
		void goto(`${machineTabHref(resolved, base)}${url.search}`, { noScroll: true, keepFocus: true });
	}
</script>

<svelte:head>
	<title>Hardware &mdash; Console &mdash; {data.ui.site_title}</title>
</svelte:head>

<ConsoleRouteFrame route="machine" {days} presets={knobs.window_presets} ready={span !== null}
	busy={reads.busy} sourceNotes={reads.sourceNotes} onWindowChange={choice.select}
	sourceStatus={reads.stale ? 'Some Hardware readings could not be refreshed; showing the last verified record.' : undefined}
	{tabs} {activeTab} tabsLabel="Hardware sections" onTabSelect={openTab}
	answers={reads.answers} shimmerAfterMs={knobs.shimmer_after_ms} onRetry={reads.retry} retryWhileLoading>
	<div role="tabpanel" aria-labelledby="route-tab-{activeTab}" data-machine-tabpanel={activeTab}
		style:--console-columns-wide={hardware.panels_per_row}>
		{#each route.panel_groups as group (group.id)}
			{@const visible = panelsForMachineTab(group.panels, activeTab)}
			{#if visible.length > 0}
				<PanelGroup id={group.id} title={group.title} panels={visible.length} heading={false}>
					{#if activeTab === 'model-performance'}
						<PromptSlotPanels answer={reads.answer(queries.promptSlotsQuery)} {calendar} {chart}
							panels={visible.filter((id) => id === 'context-headroom' || id === 'prompt-length-extremes')}
							notes={reads.notes('context-headroom')} rule={modelRule} {polarity} />
						<LinkedModelPanels cache={reads.answer(queries.promptReuseBySlotQuery)} tokens={reads.answer(readAgainstWrittenQuery)}
							{calendar} {chart} panels={visible.filter((id) => id === 'prompt-reuse' || id === 'read-against-written')}
							cacheNotes={reads.notes('prompt-reuse')} tokenNotes={reads.notes('read-against-written')}
							rule={modelRule} history={reads.history} historyRange={reads.historyRange} {deviations} {polarity} />
					{:else}
						{#each visible as id (id)}
							{#if id === 'platform-mix'}
								<RunnerPlacements {hosts} {calendar} {chart} {knobs}
									recording={data.machineConfig.recording} notes={reads.notes(id)} polarity={polarity[id]} />
							{:else if id === 'serving-throughput'}
								<ServingThroughput {hosts} {serving} readyWork={reads.answer(queries.servingProcessQuery)}
									{calendar} {chart} limit={hardware.serving_processor_limit} notes={reads.notes(id)}
									rule={modelRule} polarity={polarity[id]} />
							{:else if id === 'task-cpu' || id === 'shard-elapsed' || id === 'processor-use' || id === 'article-cost'}
								<TaskResourcePanel {id} answer={task} rows={taskRows} {calendar} {chart} rule={modelRule} notes={reads.notes(id)}
									polarity={polarity[id]} />
							{:else if id === 'slower-on-same-work'}
								<Panel {id} title="Fixed-work timing" heading="h3" state={stateOf(fixedWork)} partialNotes={reads.notes(id)}
									reserved={{ width: chart.width_px, height: chart.height_px, record: true }}>
									<SlowerOnSameWork rows={rowsOf(fixedWork)} {knobs} {chart} rule={modelRule} {calendar} />
								</Panel>
							{:else if id === 'shard-memory'}
								<ShardRamPanel answer={memory} rows={memoryRows} {calendar} {chart} rule={modelRule} notes={reads.notes(id)}
									limit={hardware.memory_tightest_shards} guide={hardware.memory_room_guide_gib} polarity={polarity[id]} />
							{/if}
						{/each}
					{/if}
				</PanelGroup>
			{/if}
		{/each}
	</div>
</ConsoleRouteFrame>
