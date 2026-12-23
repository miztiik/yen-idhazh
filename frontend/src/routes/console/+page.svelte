<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import { useTelemetryGeneration, useWindowChoice } from '$lib/console/window-slot';
	import { buildRecordNotes, datedSourceNotes, panelSourceNotes } from '$lib/console/source-notes';
	import { consoleKnobs, routeConsole, routeKnobs, routePolarity } from '$lib/console/route-console';
	import { routeReach, retryAsks, type PanelQuery, type Range, type RouteReach } from '$lib/console/queries/window';
	import { coalesceLedgerQueries, type CoalescedAsk } from '$lib/console/coalesce-ledger-queries';
	import { panelReadQueries, providePanelControls } from '$lib/console/panel-controls';
	import { refreshPanelQueries } from '$lib/console/refresh-panel-queries';
	import { createDaySelection } from '$lib/console/sync-day-selection.svelte';
	import { pipelinesRecord } from '$lib/console/pipelines/record-window';
	import { recordWindowBounds } from '$lib/console/waiting';
	import { rangeBounds } from '$lib/console/window-coverage';
	import { PIPELINES_QUERY_GROUPS, pipelinesRange, pipelinesReach, WRITE_COST_EVALUATIONS } from '$lib/console/pipelines/query-groups';
	import { chartTypeHistory } from '$lib/console/pipelines/chart-drawing';
	import * as queries from '$lib/console/queries/pipelines';
	import { queueWaitQuery } from '$lib/console/queries/queue-wait';
	import { settingsRules } from '$lib/console/settings-moved';
	import { daysInWindow, windowFromDates, windowOfDays } from '$lib/charts/viewport';
	import { countDays } from '$lib/console/span-words';
	import { noRecordSentence, setAsideSentence } from '$lib/console/recording';
	import { evidenceOf } from '$lib/console/voices/record';
	import type { LedgerReach, Row, SliceResult } from '$lib/data/ledger';
	import { readSession } from '$lib/data/read-session';
	import { partialCoverage } from '$lib/data/slice-shapes';
	import type { PanelState } from '$lib/console/waiting';
	import ConsoleRouteFrame from '$lib/components/ConsoleRouteFrame.svelte';
	import Panel from '$lib/components/Panel.svelte';
	import PanelGroup from '$lib/components/PanelGroup.svelte';
	import Reserved from '$lib/components/Reserved.svelte';
	import WindowCoverage from '$lib/components/WindowCoverage.svelte';
	import AtAGlance from '$lib/console/pipelines/AtAGlance.svelte';
	import RunHealth from '$lib/console/pipelines/RunHealth.svelte';
	import SiteCostPerItem from '$lib/console/pipelines/SiteCostPerItem.svelte';
	import FailureMix from '$lib/console/pipelines/FailureMix.svelte';
	import ItemTimeSplit from '$lib/console/pipelines/ItemTimeSplit.svelte';
	import StageTimings from '$lib/console/pipelines/StageTimings.svelte';
	import TimeCost from '$lib/console/TimeCost.svelte';
	import TailTrendPanel from '$lib/console/pipelines/TailTrendPanel.svelte';
	import QueueWaitHistory from '$lib/console/pipelines/QueueWaitHistory.svelte';
	import RunTimeline from '$lib/console/pipelines/RunTimeline.svelte';
	import ShardRates from '$lib/console/pipelines/ShardRates.svelte';
	import SlowestArticles from '$lib/console/pipelines/SlowestArticles.svelte';
	import ChartDrawing from '$lib/console/pipelines/ChartDrawing.svelte';
	import ArticleAge from '$lib/console/pipelines/ArticleAge.svelte';
	import VisualRefusals from '$lib/console/pipelines/VisualRefusals.svelte';

	let { data } = $props();
	const knobs = consoleKnobs();
	const configured = routeConsole('pipelines');
	const timing = routeKnobs('pipelines', ['write_cost_min_samples']);
	const ranking = routeKnobs('machine', ['slowest_articles_rows']);
	const polarity = routePolarity('pipelines', ['at-a-glance', 'failure-mix']);
	const asks: readonly PanelQuery[] = PIPELINES_QUERY_GROUPS.flatMap((group) => [...group.queries]);
	const deferredGroupId = configured.panel_groups[1]?.id ?? '';
	const deferredQueryNames = new Set<string>([
		queries.runTimelineQuery.name,
		queries.slowestArticlesQuery.name,
		queries.writeCostQuery.name
	]);
	type Answer = SliceResult | LedgerReach | 'pending';
	const choice = useWindowChoice();
	const telemetryGeneration = useTelemetryGeneration();
	const publishingSelection = createDaySelection<string>();
	const windowDays = $derived(choice.days);
	let mounted = $state(false);
	let visibleGroups = $state.raw<ReadonlySet<string>>(new Set([configured.panel_groups[0].id]));
	let reaches = $state.raw<Record<string, RouteReach>>({});
	const reach = $derived(reaches.native ?? null);
	let answers = $state.raw<Record<string, Answer>>(Object.fromEntries(asks.map((query) => [query.name, 'pending'])));
	let ranges = $state.raw<Record<string, Range>>({});
	let epoch = 0;
	let ticketSeq = 0;
	const queryTicket = new Map<string, number>();
	const startedInEpoch = new Set<string>();
	const deferredGroupVisible = $derived(visibleGroups.has(deferredGroupId));
	const activeAsks = $derived(deferredGroupVisible ? asks : asks.filter((query) => !deferredQueryNames.has(query.name)));
	const allAnswers = $derived(activeAsks.map((query) => answers[query.name]));
	const routeAnswers = $derived(allAnswers.map((answer) => partial(answer) ? { state: 'unreachable' as const } : answer));
	const busy = $derived(allAnswers.some((answer) => answer === 'pending'));
	const nativeBusy = $derived(
		PIPELINES_QUERY_GROUPS[0].queries
			.filter((query) => deferredGroupVisible || !deferredQueryNames.has(query.name))
			.some((query) => answers[query.name] === 'pending')
	);
	const recordReady = $derived(mounted && reach?.through !== null && reach?.through !== undefined && !nativeBusy);
	const publishedWindow = $derived(windowFromDates(data.charts.filter((day) => Object.hasOwn(data.publishedItems, day.date)).map((day) => day.date), windowDays));
	const viewport = $derived(publishedWindow ?? windowOfDays(data.windowDay, windowDays, 'right'));
	const attemptWindow = $derived(windowFromDates(data.visualAttempts.days.map((day) => day.date), windowDays));
	const settings = $derived(settingsRules(data, { from: viewport.start, to: viewport.end }, 'none'));
	const charts = $derived(data.charts.filter((day) => day.date >= viewport.start && day.date <= viewport.end));
	const flowDays = $derived(data.flowDays.filter(({ date }) => date !== undefined && date >= viewport.start && date <= viewport.end));
	const typeHistory = $derived(chartTypeHistory(data.chartTypes, windowOfDays(data.windowDay, windowDays, knobs.today_anchor)));
	const record = $derived(pipelinesRecord(reach, windowDays));
	const nativeWindow = $derived(recordWindowBounds(record));
	const evaluationReach = $derived(reaches['write-cost']?.ledgers[WRITE_COST_EVALUATIONS]);
	const evaluationLimitsCost = $derived(evaluationReach?.state === 'ok' && nativeWindow !== null && evaluationReach.through < nativeWindow.end);
	const sourceNotes = $derived([
		...datedSourceNotes('build', 'Published-day records', Object.keys(data.publishedItems), viewport),
		...buildRecordNotes('Visual attempts', data.visualAttempts.read, attemptWindow ?? viewport),
		...activeAsks.flatMap((query) => panelSourceNotes(query.ledger, answers[query.name], ranges[query.name]))
	]);

	function revealGroup(id: string) {
		if (visibleGroups.has(id)) return;
		visibleGroups = new Set([...visibleGroups, id]);
	}

	async function ask(selected: readonly PanelQuery[], incremental = false, days = windowDays) {
		if (!incremental) {
			epoch += 1;
			startedInEpoch.clear();
			reaches = {};
			ranges = {};
			answers = Object.fromEntries(asks.map((query) => [query.name, 'pending']));
		}
		if (selected.length === 0) return;
		const runEpoch = epoch;
		const session = readSession();
		const tickets = new Map<string, number>();
		for (const query of selected) {
			startedInEpoch.add(query.name);
			ticketSeq += 1;
			tickets.set(query.name, ticketSeq);
			queryTicket.set(query.name, ticketSeq);
		}
		const stillEpoch = () => runEpoch === epoch && session === readSession();
		const isCurrent = (name: string) => stillEpoch() && queryTicket.get(name) === tickets.get(name);
		if (incremental) {
			const selectedNames = new Set(selected.map((query) => query.name));
			answers = { ...answers, ...Object.fromEntries(selected.map((query) => [query.name, 'pending'])) };
			ranges = Object.fromEntries(Object.entries(ranges).filter(([name]) => !selectedNames.has(name)));
		}

		async function runBatch(chosen: readonly PanelQuery[], nextReach: RouteReach) {
			const batch: CoalescedAsk[] = [];
			const immediateAnswers: Record<string, Answer> = {};
			const immediateRanges: Record<string, Range> = {};
			for (const query of chosen) {
				const range = pipelinesRange(query, days, nextReach, knobs.window_presets);
				if ('from' in range) batch.push({ id: query.name, query, range });
				else if (isCurrent(query.name)) immediateAnswers[query.name] = range;
			}
			const reads = coalesceLedgerQueries(batch);
			const rangeById = new Map(batch.map((item) => [item.id, item.range]));
			const pending: Promise<void>[] = [];
			for (const [name, read] of reads) {
				const range = rangeById.get(name)!;
				if (read.held !== null) {
					if (isCurrent(name)) {
						immediateRanges[name] = range;
						immediateAnswers[name] = read.held;
					}
				} else {
					pending.push(read.promise.then((answer) => {
						if (!isCurrent(name)) return;
						ranges = { ...ranges, [name]: range };
						answers = { ...answers, [name]: answer };
					}));
				}
			}
			if (Object.keys(immediateRanges).length > 0) ranges = { ...ranges, ...immediateRanges };
			if (Object.keys(immediateAnswers).length > 0) answers = { ...answers, ...immediateAnswers };
			await Promise.all(pending);
		}

		const itemGroupNames = new Set<string>([
			...PIPELINES_QUERY_GROUPS[0].queries.map((query) => query.name),
			...PIPELINES_QUERY_GROUPS[1].queries.map((query) => query.name)
		]);
		const writeCostNames = new Set<string>(PIPELINES_QUERY_GROUPS[2].queries.map((query) => query.name));
		const itemSelected = selected.filter((query) => itemGroupNames.has(query.name));
		const writeCostSelected = selected.filter((query) => writeCostNames.has(query.name));

		await Promise.all([
			itemSelected.length === 0 ? Promise.resolve() : (async () => {
				const previous = incremental ? reaches.native ?? null : null;
				const refreshed = await routeReach(PIPELINES_QUERY_GROUPS[0].ledgers);
				if (!stillEpoch()) return;
				const nextReach = pipelinesReach('native', refreshed, previous);
				reaches = { ...reaches, native: nextReach, 'article-timing': nextReach };
				await runBatch(itemSelected, nextReach);
			})(),
			writeCostSelected.length === 0 ? Promise.resolve() : (async () => {
				const previous = incremental ? reaches['write-cost'] ?? null : null;
				const refreshed = await routeReach(PIPELINES_QUERY_GROUPS[2].ledgers);
				if (!stillEpoch()) return;
				const nextReach = pipelinesReach('write-cost', refreshed, previous);
				reaches = { ...reaches, 'write-cost': nextReach };
				await runBatch(writeCostSelected, nextReach);
			})()
		]);
	}
	onMount(() => {
		mounted = true;
		return () => { epoch += 1; };
	});
	$effect(() => {
		const days = windowDays;
		telemetryGeneration();
		publishingSelection.clear();
		if (mounted) untrack(() => { void ask(activeAsks, false, days); });
	});
	$effect(() => {
		const revealed = deferredGroupVisible;
		if (!mounted || !revealed) return;
		untrack(() => {
			const needed = asks.filter((query) => deferredQueryNames.has(query.name) && !startedInEpoch.has(query.name));
			if (needed.length > 0) void ask(needed, true, windowDays);
		});
	});
	function show(days: number) {
		choice.select(days);
	}
	function retry() {
		if (busy) return;
		const failed = activeAsks.filter((query) => {
			const answer = answers[query.name];
			return answer !== 'pending' && (answer.state === 'missing' || answer.state === 'unreachable' || partial(answer));
		});
		retryAsks(failed);
		void ask(failed, true);
	}
	function rows(query: PanelQuery): Row[] {
		const answer = answers[query.name];
		return answer !== 'pending' && 'rows' in answer ? answer.rows : [];
	}
	function panelState(query: PanelQuery): PanelState {
		const answer = answers[query.name];
		return answer === 'pending' ? 'loading' : answer.state === 'ok' ? 'ready' : answer.state;
	}
	function partial(answer: Answer): boolean {
		return answer !== 'pending' && 'coverage' in answer && partialCoverage(answer.coverage);
	}
	function partialNotes(used: readonly PanelQuery[]) {
		const gaps = new Set<string>();
		let provisional = false;
		for (const query of used) {
			const answer = answers[query.name];
			if (answer === 'pending' || !('coverage' in answer)) continue;
			provisional ||= answer.coverage?.served.some(({ source }) => source === 'live') ?? false;
			if (partialCoverage(answer.coverage)) {
				for (const note of evidenceOf(answer, ranges[query.name] ?? null)) gaps.add(note);
			}
		}
		return { gaps: [...gaps], provisional };
	}
	function calendar(query: PanelQuery): string[] {
		const range = ranges[query.name];
		return range === undefined ? [] : daysInWindow({ start: range.from, end: range.to });
	}
	function queryWindow(query: PanelQuery) {
		const range = ranges[query.name];
		return range === undefined ? viewport : { start: range.from, end: range.to };
	}
	function coverage(query: PanelQuery) {
		return !partial(answers[query.name]) && ['ready', 'quiet'].includes(panelState(query))
			? rangeBounds(ranges[query.name]) : null;
	}
	function queryRule(query: PanelQuery) {
		const span = queryWindow(query);
		return settingsRules(data, { from: span.start, to: span.end }, 'none');
	}
	const notes = $derived(activeAsks.flatMap((query) => {
		const answer = answers[query.name];
		if (answer === 'pending') return [];
		const lost = 'lostDays' in answer && answer.lostDays.length > 0
			? noRecordSentence(query.ledger, answer.lostDays, () => 'those days are not drawn as zero') : null;
		const aside = 'setAside' in answer ? setAsideSentence(query.ledger, query.ledger, answer.setAside, 'this window') : null;
		return [lost, aside].filter((note): note is string => note !== null);
	}));
	const titles: Record<string, string> = {
		'site-cost-per-item': 'What one more article costs',
		'failure-mix': 'What is failing, by stage', 'item-time-split': "Where an item's time went",
		'stage-timings': 'Time per item by stage',
		'write-cost': 'What one summary cost', 'run-timeline': 'Article timings by recorded shard',
		'tail-trend': 'Model processing time by run',
		'queue-wait': 'Parked queue wait by run',
		'slowest-articles': 'Longest article work in the latest recorded run',
		'chart-drawing': 'Visuals drawn for articles',
		'visual-refusals': 'Recorded refusal reasons over time',
		'article-age': 'Article age at processing start'
	};
	const panelQueries: Record<string, PanelQuery> = {
		'failure-mix': queries.failureMixQuery, 'item-time-split': queries.itemTimeSplitQuery,
		'stage-timings': queries.stageTimingsQuery,
		'write-cost': queries.writeCostQuery, 'article-age': queries.articleAgeQuery,
		'queue-wait': queueWaitQuery,
		'slowest-articles': queries.slowestArticlesQuery
	};
	providePanelControls((id) => {
		const used = id === 'failure-mix' ? [queries.failureMixQuery, queries.failedRuleQuery]
			: id === 'run-timeline' ? [queries.runTimelineQuery, queries.shardRateQuery]
			: id === 'tail-trend' ? [queries.tailTrendQuery]
			: panelQueries[id] === undefined ? [] : [panelQueries[id]];
		if (!mounted || used.length === 0) return undefined;
		const currentAnswers = used.map((query) => answers[query.name]);
		const bounded = used.flatMap((query) => {
			const range = ranges[query.name];
			return range === undefined ? [] : [{ id: query.name, query, range, displayed: answers[query.name] }];
		});
		const refresh = bounded.length === used.length && !currentAnswers.includes('pending')
			? () => {
				const requestedEpoch = epoch;
				const requestedDays = windowDays;
				const generation = telemetryGeneration();
				return refreshPanelQueries(bounded, () => requestedEpoch === epoch && requestedDays === windowDays &&
					generation === telemetryGeneration() && used.every((query, i) => answers[query.name] === currentAnswers[i]),
				(next) => { answers = { ...answers, ...Object.fromEntries(next) }; });
			} : undefined;
		return { refresh, queries: panelReadQueries(currentAnswers, used.map((query) => ranges[query.name])) };
	});
</script>

<svelte:head><title>Pipelines — Console — {data.ui.site_title}</title><meta name="robots" content="noindex" /></svelte:head>
<noscript><p data-native-script-required>The article record needs JavaScript to load. Private published-day panels remain available below.</p></noscript>
{#snippet partialRecord(used: readonly PanelQuery[])}
	{@const { gaps, provisional } = partialNotes(used)}
	{#if gaps.length > 0}
		<p class="evidence" data-pipelines-partial><strong>Partial record.</strong> {(provisional ? 'Includes live snapshot readings. ' : '') + gaps.join(' ')}</p>
	{/if}
{/snippet}
<ConsoleRouteFrame route="pipelines" days={windowDays} presets={knobs.window_presets} ready={mounted} {busy} {sourceNotes}
	onWindowChange={show} answers={routeAnswers} through={recordReady ? reach?.through : null}
	recordScope="Native record" shimmerAfterMs={knobs.shimmer_after_ms} onRetry={retry}>
	{#each configured.panel_groups as group, groupIndex (group.id)}
		{@const groupActive = visibleGroups.has(group.id)}
		<PanelGroup id={group.id} title={group.title} panels={group.panels.length} defer={groupIndex > 0} onVisible={() => revealGroup(group.id)}>
			{#each group.panels as id (id)}
				{#if id === 'tail-trend'}
					{@const answer = answers[queries.tailTrendQuery.name]}
					{@const range = ranges[queries.tailTrendQuery.name]}
					{@const covered = coverage(queries.tailTrendQuery)}
					{@const tailState = groupActive ? (answer === 'pending' ? 'loading' : answer.state) : 'loading'}
					{#snippet tailEvidence()}{@render partialRecord([queries.tailTrendQuery])}{/snippet}
					{#snippet tailCoverage()}{#if groupActive}<WindowCoverage span={covered} common={nativeWindow} />{/if}{/snippet}
					<div>
						{#if groupActive && answer !== 'pending' && answer.state !== 'ok'}{@render tailEvidence()}{/if}
						<div data-machine-panel-state={tailState} data-readout-fetched data-panel-query={id}
							data-windowed="machine-latency" data-window-days={windowDays}
							aria-label={`${titles[id]}, selected window ${countDays(windowDays)}`}>
							{#if tailState === 'ok'}
								{#if groupActive && range !== undefined}
									<TailTrendPanel rows={rows(queries.tailTrendQuery)} {range} shell={data} chart={data.chart}
										{windowDays} floor={knobs.min_attempts_for_rate} evidence={tailEvidence} />
								{/if}
								{@render tailCoverage()}
							{:else}
								<Panel {id} title={titles[id]} heading="h2" state={tailState} {retry}
									reserved={{ height: knobs.chart_height, width: knobs.chart_width, name: id, label: titles[id], record: true }}
									coverage={tailCoverage} />
							{/if}
						</div>
					</div>
				{:else if id === 'at-a-glance'}
					<AtAGlance days={data.charts} publishedItems={data.publishedItems} window={viewport}
						{knobs} chart={data.chart} requestedDays={windowDays} daySelection={publishingSelection}
						polarity={polarity['at-a-glance']} />
				{:else if id === 'run-health'}
					<RunHealth yieldDays={data.runYieldDays} grid={data.grid} window={viewport} days={windowDays} floorPct={data.floorPct}
						height={knobs.chart_height} width={knobs.chart_width} tickDensity={data.chart.tick_density} readoutMaxShare={data.chart.readout_max_share} />
				{:else}
					<Panel {id} title={titles[id]} wide={['failure-mix', 'queue-wait', 'run-timeline', 'chart-drawing', 'visual-refusals'].includes(id)}>
						<div data-windowed={['run-timeline', 'slowest-articles', 'chart-drawing'].includes(id) ? undefined : id} data-window-days={['run-timeline', 'slowest-articles', 'chart-drawing'].includes(id) ? undefined : windowDays}
							data-window-exempt={id === 'slowest-articles' ? 'newest-run' : undefined}
							aria-label={['run-timeline', 'slowest-articles', 'chart-drawing'].includes(id) ? undefined : `${titles[id]}, selected window ${countDays(windowDays)}`}
							data-readout-fetched={panelQueries[id] !== undefined || id === 'run-timeline' ? '' : undefined}>
						{#if id === 'site-cost-per-item'}
							<SiteCostPerItem manifests={data.manifests} publishedItems={data.publishedItems} window={viewport} {knobs} chart={data.chart} rule={settings} />
						{:else if id === 'chart-drawing'}
							{#if groupActive}
								<ChartDrawing days={charts} {flowDays} {typeHistory} {windowDays} {knobs} chart={data.chart}
									seriesFloorShare={data.seriesFloorShare} />
							{:else}
								<Reserved panelState="loading" height={knobs.chart_height} width={knobs.chart_width} name={id} label={titles[id]}>
									<span></span>
								</Reserved>
							{/if}
						{:else if id === 'visual-refusals'}
							{#if groupActive}
								<VisualRefusals days={data.visualAttempts.days} read={data.visualAttempts.read} window={attemptWindow ?? viewport} common={publishedWindow} {knobs} chart={data.chart} />
							{:else}
								<Reserved panelState="loading" height={knobs.chart_height} width={knobs.chart_width} name={id} label={titles[id]}>
									<span></span>
								</Reserved>
							{/if}
						{:else if id === 'run-timeline'}
							{#if groupActive}
								{@render partialRecord([queries.runTimelineQuery])}
								<RunTimeline {knobs} chart={data.chart} answer={answers[queries.runTimelineQuery.name]} />
								{@const historyRange = ranges[queries.shardRateQuery.name]}
								{@render partialRecord([queries.shardRateQuery])}
								{#if historyRange !== undefined}
									<WindowCoverage span={coverage(queries.shardRateQuery)} common={nativeWindow} />
									<Reserved record panelState={panelState(queries.shardRateQuery)} height={knobs.chart_height}
										width={knobs.chart_width} name="shard-rates" label="Daily attempts per minute by shard">
										<ShardRates rows={rows(queries.shardRateQuery)} range={historyRange} chart={data.chart} rule={queryRule(queries.shardRateQuery)} />
									</Reserved>
								{/if}
							{:else}
								<Reserved record panelState="loading" height={knobs.chart_height} width={knobs.chart_width} name={id} label={titles[id]}>
									<span></span>
								</Reserved>
							{/if}
						{:else if id === 'failure-mix'}
							<WindowCoverage span={coverage(queries.failureMixQuery)} common={nativeWindow} />
							{@render partialRecord([queries.failureMixQuery, queries.failedRuleQuery])}
							<FailureMix rows={rows(queries.failureMixQuery)} ruleRows={rows(queries.failedRuleQuery)}
								nativeState={panelState(queries.failureMixQuery)} rulesState={panelState(queries.failedRuleQuery)}
								rulesWindow={queryWindow(queries.failedRuleQuery)}
								ruleCoverage={coverage(queries.failedRuleQuery)} commonCoverage={coverage(queries.failureMixQuery) ?? nativeWindow}
								calendar={calendar(queries.failureMixQuery)} {knobs} chart={data.chart} rule={queryRule(queries.failureMixQuery)}
								daySelection={publishingSelection} polarity={polarity['failure-mix']} />
							{#each [...new Set(notes)] as note}<p data-record-note>{note}</p>{/each}
						{:else if panelQueries[id] !== undefined}
							{@const query = panelQueries[id]}
							{#if groupActive && id !== 'slowest-articles'}
								<WindowCoverage span={coverage(query)} common={nativeWindow}
									source={id === 'write-cost' && evaluationLimitsCost ? 'Limited by evaluation dates' : undefined} />
							{/if}
							{#if groupActive}{@render partialRecord([query])}{/if}
							{#if groupActive && id === 'write-cost' && evaluationReach !== undefined && evaluationReach.state !== 'ok' && panelState(query) !== 'loading'}
								<p class="evidence">Write cost needs an evaluation date. None is available.</p>
							{/if}
							<Reserved record panelState={groupActive ? panelState(query) : 'loading'} height={knobs.chart_height} width={knobs.chart_width} name={id} label={titles[id]}>
								{#if id === 'item-time-split'}
									<ItemTimeSplit rows={rows(query)} calendar={calendar(query)} {knobs} chart={data.chart} rule={queryRule(query)} />
								{:else if id === 'stage-timings'}
									<StageTimings rows={rows(query)} {knobs} chart={data.chart} window={queryWindow(query)} rule={queryRule(query)} />
								{:else if id === 'queue-wait'}
									<QueueWaitHistory rows={rows(query)} chart={data.chart} />
								{:else if id === 'write-cost'}
									<TimeCost id="write-cost" rows={rows(query)} range={ranges[query.name]} chart={data.chart}
										minimum={timing.write_cost_min_samples} rule={queryRule(query)} answer={answers[query.name]} />
								{:else if id === 'article-age'}
									<ArticleAge rows={rows(query)} {knobs} />
								{:else if id === 'slowest-articles'}
									<SlowestArticles rows={rows(query)} chart={data.chart} limit={ranking.slowest_articles_rows} />
								{/if}
							</Reserved>
						{/if}
						</div>
					</Panel>
				{/if}
			{/each}
		</PanelGroup>
	{/each}
</ConsoleRouteFrame>

<style>
	.evidence { margin-block: var(--space-2); color: var(--color-text-secondary); font-size: var(--text-sm); line-height: var(--leading-sm); }
</style>
