<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import { useTelemetryGeneration, useWindowChoice } from '$lib/console/window-slot';
	import { buildRecordNotes, datedSourceNotes, panelSourceNotes } from '$lib/console/source-notes';
	import { consoleKnobs, routeConsole, routeKnobs } from '$lib/console/route-console';
	import { routeReach, sliceOnce, retryAsks, type PanelQuery, type Range, type RouteReach } from '$lib/console/queries/window';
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
	import Panel from '$lib/components/Panel.svelte';
	import PanelGroup from '$lib/components/PanelGroup.svelte';
	import Reserved from '$lib/components/Reserved.svelte';
	import RouteStatus from '$lib/components/RouteStatus.svelte';
	import WindowControlSource from '$lib/components/WindowControlSource.svelte';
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
	import RecordFrame from '$lib/console/machine/RecordFrame.svelte';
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
	const asks: readonly PanelQuery[] = PIPELINES_QUERY_GROUPS.flatMap((group) => [...group.queries]);
	const readers: Record<string, (range: Range) => Promise<SliceResult>> = {
		[queries.failureMixQuery.name]: (range) => sliceOnce(queries.failureMixQuery, range),
		[queries.failedRuleQuery.name]: (range) => sliceOnce(queries.failedRuleQuery, range),
		[queries.itemTimeSplitQuery.name]: (range) => sliceOnce(queries.itemTimeSplitQuery, range),
		[queries.stageTimingsQuery.name]: (range) => sliceOnce(queries.stageTimingsQuery, range),
		[queries.writeCostQuery.name]: (range) => sliceOnce(queries.writeCostQuery, range),
		[queries.tailTrendQuery.name]: (range) => sliceOnce(queries.tailTrendQuery, range),
		[queueWaitQuery.name]: (range) => sliceOnce(queueWaitQuery, range),
		[queries.runTimelineQuery.name]: (range) => sliceOnce(queries.runTimelineQuery, range),
		[queries.shardRateQuery.name]: (range) => sliceOnce(queries.shardRateQuery, range),
		[queries.slowestArticlesQuery.name]: (range) => sliceOnce(queries.slowestArticlesQuery, range),
		[queries.articleAgeQuery.name]: (range) => sliceOnce(queries.articleAgeQuery, range)
	};
	type Answer = SliceResult | LedgerReach | 'pending';
	const choice = useWindowChoice();
	const telemetryGeneration = useTelemetryGeneration();
	const windowDays = $derived(choice.days);
	let mounted = $state(false);
	let reaches = $state.raw<Record<string, RouteReach>>({});
	const reach = $derived(reaches.native ?? null);
	let answers = $state.raw<Record<string, Answer>>(Object.fromEntries(asks.map((query) => [query.name, 'pending'])));
	let ranges = $state.raw<Record<string, Range>>({});
	let revision = 0;
	const allAnswers = $derived(asks.map((query) => answers[query.name]));
	const routeAnswers = $derived(allAnswers.map((answer) => partial(answer) ? { state: 'unreachable' as const } : answer));
	const busy = $derived(allAnswers.some((answer) => answer === 'pending'));
	const nativeBusy = $derived(PIPELINES_QUERY_GROUPS[0].queries.some((query) => answers[query.name] === 'pending'));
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
		...asks.flatMap((query) => panelSourceNotes(query.ledger, answers[query.name], ranges[query.name]))
	]);

	async function ask(selected: readonly PanelQuery[], retryWindow = false, days = windowDays) {
		if (selected.length === 0) return;
		const ticket = ++revision;
		const session = readSession();
		const current = () => ticket === revision && session === readSession();
		answers = { ...answers, ...Object.fromEntries(selected.map((query) => [query.name, 'pending'])) };
		if (!retryWindow) reaches = {};
		ranges = Object.fromEntries(Object.entries(ranges).filter(([name]) => !selected.some((query) => query.name === name)));
		async function read(query: PanelQuery, nextReach: RouteReach) {
			const range = pipelinesRange(query, days, nextReach, knobs.window_presets);
			const answer = 'from' in range ? await readers[query.name](range) : range;
			if (current()) {
				if ('from' in range) ranges = { ...ranges, [query.name]: range };
				answers = { ...answers, [query.name]: answer };
			}
		}
		await Promise.all(PIPELINES_QUERY_GROUPS.map(async (group) => {
			const names = new Set<string>(group.queries.map((query) => query.name));
			const chosen = selected.filter((query) => names.has(query.name));
			if (chosen.length === 0) return;
			const previous = retryWindow ? reaches[group.id] ?? null : null;
			const refreshed = await routeReach(group.ledgers);
			if (!current()) return;
			const nextReach = pipelinesReach(group.id, refreshed, previous);
			reaches = { ...reaches, [group.id]: nextReach };
			await Promise.all(chosen.map((query) => read(query, nextReach)));
		}));
	}
	onMount(() => {
		mounted = true;
		return () => { revision += 1; };
	});
	$effect(() => {
		const days = windowDays;
		telemetryGeneration();
		if (mounted) untrack(() => { void ask(asks, false, days); });
	});
	function show(days: number) {
		choice.select(days);
	}
	function retry() {
		if (busy) return;
		const failed = asks.filter((query) => {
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
	const notes = $derived(asks.flatMap((query) => {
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
</script>

<svelte:head><title>Pipelines — Console — {data.ui.site_title}</title><meta name="robots" content="noindex" /></svelte:head>
<noscript><p data-native-script-required>The article record needs JavaScript to load. Private published-day panels remain available below.</p></noscript>
{#snippet partialRecord(used: readonly PanelQuery[])}
	{@const { gaps, provisional } = partialNotes(used)}
	{#if gaps.length > 0}
		<p class="evidence" data-pipelines-partial><strong>Partial record.</strong> {(provisional ? 'Includes live snapshot readings. ' : '') + gaps.join(' ')}</p>
	{/if}
{/snippet}
<WindowControlSource route="pipelines" days={windowDays} presets={knobs.window_presets} ready={mounted} {busy} {sourceNotes} onChange={show} />
<RouteStatus route="pipelines" answers={routeAnswers} days={windowDays} through={recordReady ? reach?.through : null}
	recordScope="Native record"
	shimmerAfterMs={knobs.shimmer_after_ms} onRetry={retry}>
	{#each configured.panel_groups as group (group.id)}
		<PanelGroup id={group.id} title={group.title} panels={group.panels.length}>
			{#each group.panels as id (id)}
				{#if id === 'tail-trend'}
					{@const answer = answers[queries.tailTrendQuery.name]}
					{@const range = ranges[queries.tailTrendQuery.name]}
					{@const covered = coverage(queries.tailTrendQuery)}
					{#snippet tailEvidence()}{@render partialRecord([queries.tailTrendQuery])}{/snippet}
					<div>
						{#if answer !== 'pending' && answer.state !== 'ok'}{@render tailEvidence()}{/if}
						<RecordFrame {id} title={titles[id]} heading="h2" state={answer === 'pending' ? 'loading' : answer.state}
							height={knobs.chart_height} width={knobs.chart_width} {retry}
							windowed={{ name: 'machine-latency', days: windowDays }}>
							{#snippet coverage()}<WindowCoverage span={covered} common={nativeWindow} />{/snippet}
							{#if range !== undefined}
								<TailTrendPanel rows={rows(queries.tailTrendQuery)} {range} shell={data} chart={data.chart}
									{windowDays} floor={knobs.min_attempts_for_rate} evidence={tailEvidence} />
							{/if}
						</RecordFrame>
					</div>
				{:else if id === 'at-a-glance'}
					<AtAGlance days={data.charts} publishedItems={data.publishedItems} window={viewport}
						{knobs} chart={data.chart} requestedDays={windowDays} />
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
							<ChartDrawing days={charts} {flowDays} {typeHistory} {windowDays} {knobs} chart={data.chart}
								seriesFloorShare={data.seriesFloorShare} />
						{:else if id === 'visual-refusals'}
							<VisualRefusals days={data.visualAttempts.days} read={data.visualAttempts.read} window={attemptWindow ?? viewport} common={publishedWindow} {knobs} chart={data.chart} />
						{:else if id === 'run-timeline'}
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
						{:else if id === 'failure-mix'}
							<WindowCoverage span={coverage(queries.failureMixQuery)} common={nativeWindow} />
							{@render partialRecord([queries.failureMixQuery, queries.failedRuleQuery])}
							<FailureMix rows={rows(queries.failureMixQuery)} ruleRows={rows(queries.failedRuleQuery)}
								nativeState={panelState(queries.failureMixQuery)} rulesState={panelState(queries.failedRuleQuery)}
								rulesWindow={queryWindow(queries.failedRuleQuery)}
								ruleCoverage={coverage(queries.failedRuleQuery)} commonCoverage={coverage(queries.failureMixQuery) ?? nativeWindow}
								calendar={calendar(queries.failureMixQuery)} {knobs} chart={data.chart} rule={queryRule(queries.failureMixQuery)} />
							{#each [...new Set(notes)] as note}<p data-record-note>{note}</p>{/each}
						{:else if panelQueries[id] !== undefined}
							{@const query = panelQueries[id]}
							{#if id !== 'slowest-articles'}
								<WindowCoverage span={coverage(query)} common={nativeWindow}
									source={id === 'write-cost' && evaluationLimitsCost ? 'Limited by evaluation dates' : undefined} />
							{/if}
							{@render partialRecord([query])}
							{#if id === 'write-cost' && evaluationReach !== undefined && evaluationReach.state !== 'ok' && panelState(query) !== 'loading'}
								<p class="evidence">Write cost needs an evaluation date. None is available.</p>
							{/if}
							<Reserved record panelState={panelState(query)} height={knobs.chart_height} width={knobs.chart_width} name={id} label={titles[id]}>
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
</RouteStatus>

<style>
	.evidence { margin-block: var(--space-2); color: var(--color-text-secondary); font-size: var(--text-sm); line-height: var(--leading-sm); }
</style>
