<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import { useTelemetryGeneration, useWindowChoice } from '$lib/console/window-slot';
	import { buildRecordNotes, datedSourceNotes } from '$lib/console/source-notes';
	import { consoleKnobs, routeConsole, routeKnobs, routePolarity } from '$lib/console/route-console';
	import { rangeFor, routeReach, retryAsks, tallyAsks, type PanelQuery, type Range, type RouteReach } from '$lib/console/queries/window';
	import type { CoalescedAsk } from '$lib/console/coalesce-ledger-queries';
	import { createCoalescedModelReader, modelSliceKey } from '$lib/console/model/slice';
	import { retryReach } from '$lib/console/pipelines/record-window';
	import type { LedgerReach, SliceResult } from '$lib/data/ledger';
	import { partialCoverage } from '$lib/data/slice-shapes';
	import { readSession } from '$lib/data/read-session';
	import * as queries from '$lib/console/queries/model';
	import { settingsRules } from '$lib/console/settings-moved';
	import { windowFromDates, windowOfDays } from '$lib/charts/viewport';
	import { nameSpan } from '$lib/console/span-words';
	import { formatNumber } from '$lib/number-format';
	import { recordWindowBounds } from '$lib/console/waiting';
	import ConsoleRouteFrame from '$lib/components/ConsoleRouteFrame.svelte';
	import RecordNotes from '$lib/console/RecordNotes.svelte';
	import WindowCoverage from '$lib/components/WindowCoverage.svelte';
	import Panel from '$lib/components/Panel.svelte';
	import PanelGroup from '$lib/components/PanelGroup.svelte';
	import ChartMethod from '$lib/components/ChartMethod.svelte';
	import Cards from '$lib/console/model/Cards.svelte';
	import { cardColumns } from '$lib/console/model/cards';
	import Query from '$lib/console/model/Query.svelte';
	import Panels from '$lib/console/model/Panels.svelte';
	import StoryClusters from '$lib/console/model/StoryClusters.svelte';
	import TopStoriesCoverage from '$lib/console/model/TopStoriesCoverage.svelte';
	import TopStoriesReasons from '$lib/console/model/TopStoriesReasons.svelte';
	import TopStoriesCuts from '$lib/console/model/TopStoriesCuts.svelte';
	import SummaryInputPanels from '$lib/console/model/SummaryInputPanels.svelte';
	import { panelQueries, titles, modelRuleFor } from '$lib/console/model/panels';
	const TOP_STORIES_PANELS = ['top-stories-coverage', 'top-stories-reasons', 'top-stories-cuts'] as const;
	let { data } = $props();
	const knobs = consoleKnobs();
	const configured = routeConsole('model');
	const inputKnobs = routeKnobs('model', ['input_cut_example_limit']);
	const cardPolarity = routePolarity('model', cardColumns.map((column) => column.key));
	const choice = useWindowChoice();
	const telemetryGeneration = useTelemetryGeneration();
	const windowDays = $derived(choice.days);
	let reach = $state<RouteReach | null>(null);
	let itemCostReach = $state<RouteReach | null>(null);
	let groupingReach = $state<RouteReach | null>(null);
	let groupingThrough = $state<string | null>(null);
	let topStoriesReach = $state<RouteReach | null>(null);
	let topStoriesThrough = $state<string | null>(null);
	let itemCostRevision = 0;
	let groupingRevision = 0;
	let topStoriesRevision = 0;
	let nativeRevision = 0;
	let ready = $state(false);
	let visibleGroups = $state.raw<ReadonlySet<string>>(new Set([configured.panel_groups[0].id]));
	let retry = $state(0);
	let answers = $state<Record<string, SliceResult | LedgerReach | 'pending'>>({});
	const groupingGroupId = configured.panel_groups.find((group) => group.panels.includes('merged-stories'))?.id ?? '';
	const topStoriesGroupId = configured.panel_groups.find((group) => group.panels.includes('top-stories-coverage'))?.id ?? '';
	const groupingVisible = $derived(visibleGroups.has(groupingGroupId));
	const topStoriesVisible = $derived(visibleGroups.has(topStoriesGroupId));
	const visibleDoorIds = $derived(
		configured.panel_groups
			.filter((group) => visibleGroups.has(group.id))
			.flatMap((group) => group.panels)
			.filter((id) => id in panelQueries)
	);
	const allAnswers = $derived(visibleDoorIds.map((id) => {
		const answer = answers[id] ?? 'pending';
		return isPartial(answer) ? { state: 'unreachable' as const } : answer;
	}));
	function revealGroup(id: string) {
		if (visibleGroups.has(id)) return;
		visibleGroups = new Set([...visibleGroups, id]);
	}
	const tally = $derived(tallyAsks(allAnswers));
	const first = $derived(reach === null ? null : Object.values(reach.ledgers).flatMap((r) => r?.state === 'ok' ? [r.first] : []).sort()[0] ?? null);
	const record = $derived({ asked: windowDays, first, through: reach?.through ?? null });
	const nativeWindow = $derived(recordWindowBounds(record));
	const summaryInputRange = $derived.by(() => {
		const through = Object.values(reach?.ledgers ?? {}).flatMap((ledger) =>
			ledger?.state === 'ok' ? [ledger.through] : []).sort().at(-1);
		if (through === undefined) return undefined;
		const { start, end } = windowOfDays(through, windowDays, 'right');
		return { from: start, to: end, days: windowDays, asked: windowDays };
	});
	const publishedWindow = $derived(windowFromDates(data.publishedDates, windowDays));
	const groupingRange = $derived.by(() => {
		if (groupingReach === null) return undefined;
		const through = [groupingThrough, publishedWindow?.end].filter((day): day is string => day != null).sort().at(-1);
		if (through === undefined) return undefined;
		const { start, end } = windowOfDays(through, windowDays, 'right');
		return { from: start, to: end, days: windowDays, asked: windowDays };
	});
	const topStoriesRange = $derived.by(() => {
		if (topStoriesReach === null) return undefined;
		const through = [topStoriesThrough, publishedWindow?.end].filter((day): day is string => day != null).sort().at(-1);
		if (through === undefined) return undefined;
		const { start, end } = windowOfDays(through, windowDays, 'right');
		return { from: start, to: end, days: windowDays, asked: windowDays };
	});
	const span = $derived(publishedWindow ?? windowOfDays(data.windowDay, windowDays, 'right'));
	const cardCoverage = $derived(windowFromDates(Object.values(data.cardReads).flatMap((read) =>
		read.state === 'read' ? [read.first, read.through] : []), windowDays));
	const cardSpan = $derived(cardCoverage ?? span);
	const shell = $derived(data);
	const cardRule = $derived(settingsRules(shell, { from: cardSpan.start, to: cardSpan.end }, 'none', nameSpan(windowDays)));
	const recording = $derived(data.recordingNotes[String(windowDays)]);
	const measurementOff = $derived(data.measurementOff[String(windowDays)]);
	const sourceNotes = $derived([
		...(publishedWindow === null ? [] : datedSourceNotes('build', 'Published-day records', data.publishedDates, publishedWindow)),
		...buildRecordNotes('Article cards', data.cardReads.article, cardCoverage),
		...buildRecordNotes('Score cards', data.cardReads.score, cardCoverage)
	]);
	const sliceReader = $derived.by(() => {
		void retry;
		const currentVisible = visibleDoorIds;
		const currentReach = reach;
		const currentItemCostReach = itemCostReach;
		const currentSummaryInputRange = summaryInputRange;
		const currentGroupingRange = groupingRange;
		const currentTopStoriesRange = topStoriesRange;
		const currentWindowDays = windowDays;
		return createCoalescedModelReader(() => {
			const planned: CoalescedAsk[] = [];
			const add = (query: PanelQuery, range: Range) => {
				planned.push({ id: modelSliceKey(query, range), query, range });
			};
			const settled = untrack(() => answers);
			for (const id of currentVisible) {
				const existing = settled[id];
				if (existing !== undefined && existing !== 'pending') continue;
				if (id === 'summary-input') {
					if (currentSummaryInputRange === undefined || currentReach === null) continue;
					for (const query of panelQueries[id]) {
						const ledger = currentReach.ledgers[query.ledger];
						if (ledger === undefined || ledger.state !== 'ok') continue;
						if (ledger.first > currentSummaryInputRange.to || ledger.through < currentSummaryInputRange.from) continue;
						add(query, {
							...currentSummaryInputRange,
							from: ledger.first > currentSummaryInputRange.from ? ledger.first : currentSummaryInputRange.from,
							to: ledger.through < currentSummaryInputRange.to ? ledger.through : currentSummaryInputRange.to
						});
					}
				} else if (id === 'merged-stories') {
					if (currentGroupingRange !== undefined) {
						for (const query of panelQueries[id]) add(query, currentGroupingRange);
					}
				} else if (isTopStoriesPanel(id)) {
					if (currentTopStoriesRange !== undefined) {
						for (const query of panelQueries[id]) add(query, currentTopStoriesRange);
					}
				} else {
					const targetReach = id === 'item-cost' ? currentItemCostReach : currentReach;
					if (targetReach === null) continue;
					for (const query of panelQueries[id]) {
						const selected = rangeFor(query, currentWindowDays, targetReach, knobs.window_presets);
						if ('from' in selected) add(query, selected);
					}
				}
			}
			return planned;
		});
	});
	onMount(() => {
		ready = true;
		return () => { itemCostRevision += 1; nativeRevision += 1; groupingRevision += 1; topStoriesRevision += 1; };
	});
	$effect(() => {
		telemetryGeneration();
		if (!ready) return;
		reach = null;
		groupingReach = null;
		topStoriesReach = null;
		void refresh();
	});
	$effect(() => {
		telemetryGeneration();
		if (!ready || !groupingVisible) return;
		untrack(() => { void refreshGrouping(); });
	});
	$effect(() => {
		telemetryGeneration();
		if (!ready || !topStoriesVisible) return;
		untrack(() => { void refreshTopStories(); });
	});
	$effect(() => {
		const days = windowDays;
		telemetryGeneration();
		if (ready) untrack(() => { void refreshItemCost(days); });
	});
	async function refresh() {
		const ticket = ++nativeRevision;
		const session = readSession();
		const refreshed = await routeReach([queries.modelThroughputQuery.ledger, queries.faithfulnessQuery.ledger]);
		if (ticket !== nativeRevision || session !== readSession()) return false;
		reach = refreshed;
		return true;
	}
	async function refreshItemCost(days: number, retryWindow = false) {
		const ticket = ++itemCostRevision;
		const session = readSession();
		const previous = itemCostReach;
		itemCostReach = null;
		answers['item-cost'] = 'pending';
		const refreshed = await routeReach([queries.itemCostQuery.ledger]);
		if (ticket !== itemCostRevision || session !== readSession() || days !== windowDays) return;
		itemCostReach = retryWindow ? retryReach(previous, refreshed) : refreshed;
	}
	async function refreshGrouping() {
		const ticket = ++groupingRevision;
		const session = readSession();
		groupingReach = null;
		const refreshed = await routeReach([queries.storyClustersQuery.ledger]);
		if (ticket !== groupingRevision || session !== readSession()) return;
		// A temporary source failure must not move this mounted window into the past.
		if (refreshed.through !== null && (groupingThrough === null || refreshed.through > groupingThrough)) {
			groupingThrough = refreshed.through;
		}
		groupingReach = refreshed;
	}
	async function refreshTopStories() {
		const ticket = ++topStoriesRevision;
		const session = readSession();
		topStoriesReach = null;
		const refreshed = await routeReach([
			queries.selectionRunsQuery.ledger,
			queries.selectedTopStoriesQuery.ledger
		]);
		if (ticket !== topStoriesRevision || session !== readSession()) return;
		const latestThrough = Object.values(refreshed.ledgers)
			.flatMap((entry) => entry?.state === 'ok' ? [entry.through] : [])
			.sort()
			.at(-1) ?? null;
		// A temporary source failure must not move this mounted window into the past.
		if (latestThrough !== null && (topStoriesThrough === null || latestThrough > topStoriesThrough)) {
			topStoriesThrough = latestThrough;
		}
		topStoriesReach = refreshed;
	}
	function isPartial(answer: SliceResult | LedgerReach | 'pending'): boolean {
		return answer !== 'pending' && 'coverage' in answer && partialCoverage(answer.coverage);
	}
	function isTopStoriesPanel(id: string): boolean {
		return (TOP_STORIES_PANELS as readonly string[]).includes(id);
	}
	function retryFailed() {
		const failed = visibleDoorIds.filter((id) => {
			const answer = answers[id] ?? 'pending';
			return isPartial(answer) || (answer !== 'pending' &&
				(answer.state === 'unreachable' ||
					((id === 'item-cost' || id === 'summary-input' || id === 'merged-stories' || isTopStoriesPanel(id)) && answer.state === 'missing')));
		});
		retryAsks(failed.flatMap((id) => panelQueries[id]));
		for (const id of failed) answers[id] = 'pending';
		if (failed.includes('item-cost')) void refreshItemCost(windowDays, true);
		if (failed.includes('merged-stories')) void refreshGrouping();
		if (failed.some((id) => isTopStoriesPanel(id))) void refreshTopStories();
		if (failed.some((id) => id !== 'item-cost' && id !== 'merged-stories' && !isTopStoriesPanel(id))) {
			void refresh().then((current) => { if (current) retry += 1; });
		}
	}
	function show(days: number) {
		choice.select(days);
	}
</script>

<svelte:head>
	<title>Summaries &mdash; Console &mdash; {data.ui.site_title}</title>
</svelte:head>

<ConsoleRouteFrame route="model" days={windowDays} presets={knobs.window_presets} {ready} {sourceNotes} busy={tally.state === 'loading'}
	onWindowChange={show} answers={allAnswers} through={reach?.through ?? null}
	recordScope="Native record" shimmerAfterMs={knobs.shimmer_after_ms} onRetry={retryFailed}>
	<div data-recording-lines>
		{#if measurementOff != null}<p data-recording="off">{measurementOff}</p>{/if}
		{#if recording?.sampled != null}<p data-recording="sampled">{recording.sampled}</p>{/if}
		{#if recording?.startedMidWindow != null}<p data-recording="started">{recording.startedMidWindow}</p>{/if}
		{#if recording?.coveredElsewhere != null}<p data-recording="covered-elsewhere">{recording.coveredElsewhere}</p>{/if}
	</div>
	<RecordNotes notes={data.recordNotes[String(windowDays)] ?? []} />
	<p>In the model and quality charts, a dashed line marks a day the recorded model setup changed: its settings, prompt, chat template, runtime or weights. A dotted line in the faithfulness plot marks a day its scorer changed.</p>
	{#each configured.panel_groups as group, groupIndex (group.id)}
		{@const groupActive = visibleGroups.has(group.id)}
		<PanelGroup id={group.id} title={group.title} panels={group.panels.length} defer={groupIndex > 0} onVisible={() => revealGroup(group.id)}>
			{#each group.panels as id (id)}
				<Panel {id} title={titles[id]} verdict={id === 'model-cards'}
					wide={id === 'merged-stories' || id === 'top-stories-coverage' || id === 'summary-input'}
					anchor={id === 'merged-stories' || id.startsWith('top-stories-') || id === 'summary-input' ? id : null}
					heading={id === 'merged-stories' || id.startsWith('top-stories-') || id === 'summary-input' ? 'h3' : 'h2'}
					chartHeading={id === 'summary-input' || id === 'merged-stories'}
					titleHelp={id === 'summary-input' ? summaryInputMethod : id === 'merged-stories' ? storyClustersMethod : null}
					note={id === 'model-cards' ? "Model work and summary checks for each recorded day's articles."
						: id === 'summary-input' ? 'Evaluated inputs that produced summaries. Words on a log scale.' : null}>
					<div data-panel-question={titles[id]}
						data-comparison={id === 'summary-input' ? 'Daily evaluated input lengths against recorded cuts and the current extraction cap' : undefined}>
					{#if id === 'model-cards'}
						<WindowCoverage span={cardCoverage} common={publishedWindow} />
						<Cards days={data.cardDays} reads={data.cardReads} start={cardSpan.start} end={cardSpan.end}
							rule={cardRule} chart={data.chart} {windowDays} polarity={cardPolarity} />
					{:else if id === 'summary-input'}
						<Query queries={panelQueries[id]} {reach} common={nativeWindow}
							requested={summaryInputRange} wholeWindow active={groupActive} readSlice={sliceReader}
							preset={windowDays} presets={knobs.window_presets}
							{retry} height={knobs.chart_height} width={knobs.chart_width} name={id}
							onAnswer={(name, answer) => { answers[name] = answer; }}>
							{#snippet evidence(_answer, range, allAnswers)}
								<SummaryInputPanels answers={allAnswers} {range} common={nativeWindow} chart={data.chart}
									settings={data.summaryInputSettings} exampleLimit={inputKnobs.input_cut_example_limit} />
							{/snippet}
						</Query>
					{:else if id === 'merged-stories'}
						<Query queries={panelQueries[id]} reach={groupingReach} common={publishedWindow}
							requested={groupingRange} active={groupActive} readSlice={sliceReader}
							preset={windowDays} presets={knobs.window_presets}
							retry={0} height={knobs.chart_height} width={knobs.chart_width} name={id}
							onAnswer={(name, answer) => { answers[name] = answer; }}>
							{#snippet evidence(answer, range)}
								<StoryClusters {answer} {range} chart={data.chart} committedFloor={data.committedFloor} />
							{/snippet}
						</Query>
					{:else if id === 'top-stories-coverage'}
						<Query queries={panelQueries[id]} reach={topStoriesReach} common={publishedWindow}
							requested={topStoriesRange} active={groupActive} readSlice={sliceReader}
							preset={windowDays} presets={knobs.window_presets}
							retry={0} height={knobs.chart_height} width={knobs.chart_width} name={id}
							onAnswer={(name, answer) => { answers[name] = answer; }}>
							{#snippet evidence(answer, range)}
								<TopStoriesCoverage {answer} {range} chart={data.chart}
									leadingMin={data.leadingMin} leadingStories={data.leadingStories} />
							{/snippet}
						</Query>
					{:else if id === 'top-stories-reasons'}
						<Query queries={panelQueries[id]} reach={topStoriesReach} common={publishedWindow}
							requested={topStoriesRange} active={groupActive} readSlice={sliceReader}
							preset={windowDays} presets={knobs.window_presets}
							retry={0} height={knobs.chart_height} width={knobs.chart_width} name={id}
							onAnswer={(name, answer) => { answers[name] = answer; }}>
							{#snippet evidence(answer, range, allAnswers)}
								<TopStoriesReasons {answer} answers={allAnswers} {range} chart={data.chart}
									leadingMin={data.leadingMin} />
							{/snippet}
						</Query>
					{:else if id === 'top-stories-cuts'}
						<Query queries={panelQueries[id]} reach={topStoriesReach} common={publishedWindow}
							requested={topStoriesRange} active={groupActive} readSlice={sliceReader}
							preset={windowDays} presets={knobs.window_presets}
							retry={0} height={knobs.chart_height} width={knobs.chart_width} name={id}
							onAnswer={(name, answer) => { answers[name] = answer; }}>
							{#snippet evidence(answer, range)}
								<TopStoriesCuts {answer} {range} chart={data.chart} />
							{/snippet}
						</Query>
					{:else if id in panelQueries}
						{#if id === 'faithfulness'}<a href={data.faithfulnessReference}>How each of these measures is scored</a>{/if}
						<Query queries={panelQueries[id]} reach={id === 'item-cost' ? itemCostReach : reach} common={nativeWindow}
							active={groupActive} readSlice={sliceReader}
							preset={windowDays} presets={knobs.window_presets}
							retry={id === 'item-cost' ? 0 : retry} height={knobs.chart_height} width={knobs.chart_width} name={id}
							onAnswer={(name, answer) => { answers[name] = answer; }}>
							{#snippet children(rows, range)}
								<Panels {id} {rows} {range} rule={modelRuleFor(id, shell, range)} chart={data.chart} {knobs} answer={answers[id]}
									thresholds={data.matchThresholds} throughputReference={data.throughputReference} />
							{/snippet}
						</Query>
					{/if}
					</div>
				</Panel>
			{/each}
		</PanelGroup>
	{/each}
</ConsoleRouteFrame>

{#snippet summaryInputMethod()}
	<ChartMethod label="How to read input length and compression">
		{#snippet children(_close)}
			<strong>How to read input length and compression</strong>
			<p>Each box holds the middle half of the day's evaluated input lengths (P25 to P75).
				The line inside is the median (P50). The whiskers mark the shortest and longest inputs.</p>
			<p>Diamonds mark words retained by extraction on recorded cuts. The dashed line is the current setting
				({formatNumber(data.summaryInputSettings.capTokens, data.chart.number_format, { exact: true })} estimated tokens), not a historical limit
				or the model's full context. A cut article that produced no summary is counted below, not in the box.</p>
			<p>Compression is the median share of post-cut input words removed by the summary, not by extraction.
				A negative value means the median summary-to-input ratio exceeded 100%. This is not a quality score.</p>
		{/snippet}
	</ChartMethod>
{/snippet}

{#snippet storyClustersMethod()}
	<ChartMethod label="How story clustering and verification work">
		{#snippet children(_close)}
			<strong>How story clustering and verification work</strong>
			<p>Stage 1 compares complete headlines and summaries across a 36-hour UTC window using local neighborhood scaling (CSLS) against the configured {formatNumber(data.committedFloor * 100, data.chart.number_format, { si: false })}% merge floor.</p>
			<p>Cohesion &amp; Separation reports group-centre cosine tightness in %, Silhouette separation, density separation (DBCV), within-to-between scatter (Davies-Bouldin), and between-to-within variance (Calinski-Harabasz).</p>
			<p>Crowding &amp; Guardrails tracks 10-nearest-neighbor occurrence skewness alongside Stage-1 accepted merges, event-compatibility vetoes, and Stage-2 grey-zone checks. Judge &amp; Purity plots inverse-probability-weighted (Horvitz-Thompson) merge error rates and precision-weighted (F0.5) Judge scores.</p>
		{/snippet}
	</ChartMethod>
{/snippet}

<style>
	:global([data-console-panels='model'] [data-lede]:not(.kpi-value)) {
		font-size: 0.96875rem;
		line-height: 1.45;
		font-weight: 500;
		max-inline-size: 72ch;
		color: var(--color-text);
	}
	:global([data-console-panels='model'] .kpi-value.lede) { font-size: var(--text-3xl); }
	:global([data-console-panels='model'] table) { font-size: var(--text-xs); border-collapse: collapse; }
	:global([data-console-panels='model'] td), :global([data-console-panels='model'] th) { padding: var(--space-2); }
</style>
