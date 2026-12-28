<script lang="ts">
	/** Read the topic tree's metrics, trials and committed view, and draw the Topics tab. */
	import { onMount } from 'svelte';
	import { daysInWindow } from '$lib/charts/viewport';
	import ConsoleRouteFrame from '$lib/components/ConsoleRouteFrame.svelte';
	import PanelGroup from '$lib/components/PanelGroup.svelte';
	import type { RouteTabItem } from '$lib/components/RouteTabs.svelte';
	import { readTopicView, type ViewAnswer } from '$lib/console/judgement/load-topic-records';
	import { countBrokenRules, plantedFailures, readTopicMetrics } from '$lib/console/judgement/summarize-topic-metrics';
	import { keptTrialDays, latestTrials } from '$lib/console/judgement/summarize-topic-trials';
	import { panelReadQueries, providePanelControls } from '$lib/console/panel-controls';
	import { topicMetricsQuery, treeTrialsQuery } from '$lib/console/queries/judgement';
	import { rangeFor, retryAsks, routeReach, sliceOnce, type Range } from '$lib/console/queries/window';
	import { refreshPanelQueries } from '$lib/console/refresh-panel-queries';
	import { consoleKnobs, routeKnobs, type ConsolePanelGroup } from '$lib/console/route-console';
	import { panelSourceNotes } from '$lib/console/source-notes';
	import { evidenceOf, rowsOf, stateOf, type Answer } from '$lib/console/voices/record';
	import { useTelemetryGeneration } from '$lib/console/window-slot';
	import { readSession } from '$lib/data/read-session';
	import type { ChartConfig } from '$lib/server/config';
	import type { TopicTabRecord } from '$lib/server/topic-tab';
	import TopicClusters from './TopicClusters.svelte';
	import TopicHealth from './TopicHealth.svelte';
	import TopicLineage from './TopicLineage.svelte';
	import TopicQuality from './TopicQuality.svelte';
	import TopicTrials from './TopicTrials.svelte';

	let { windowDays, onWindowChange, group, record, chart, tabs, onTabSelect }: {
		windowDays: number;
		onWindowChange: (days: number) => void;
		group: ConsolePanelGroup;
		record: TopicTabRecord;
		chart: ChartConfig;
		tabs: readonly RouteTabItem[];
		onTabSelect: (id: string) => void;
	} = $props();

	const knobs = consoleKnobs();
	const sizes = routeKnobs('judgement', [
		'topic_trials_shown', 'topic_table_days', 'topic_trend_height_px', 'topic_band_max_px', 'topic_thread_height_px',
		'topic_square_px'
	]);
	const generation = useTelemetryGeneration();

	let ready = $state(false);
	let retries = $state(0);
	let viewAnswer = $state.raw<ViewAnswer>({ state: 'loading' });
	let held = $state.raw<{
		days: number; generation: number; range: Range | null; trialRange: Range | null; metrics: Answer; trials: Answer;
	} | null>(null);

	const current = $derived(held?.days === windowDays && held.generation === generation() ? held : null);
	const metricsAnswer = $derived<Answer>(current?.metrics ?? 'pending');
	const trialsAnswer = $derived<Answer>(current?.trials ?? 'pending');
	const answers = $derived([metricsAnswer, trialsAnswer]);
	/** The days read: the window, or the table's longer span where that is wider. */
	const readCalendar = $derived(current?.range ? daysInWindow({ start: current.range.from, end: current.range.to }) : []);
	const calendar = $derived(readCalendar.slice(-windowDays));
	const tableCalendar = $derived(readCalendar.slice(-sizes.topic_table_days));
	const metricRows = $derived(rowsOf(metricsAnswer));
	const trialRows = $derived(rowsOf(trialsAnswer));
	const readings = $derived(readTopicMetrics(metricRows, record.registry, calendar));
	const tableReadings = $derived(readTopicMetrics(metricRows, record.registry, tableCalendar));
	const broken = $derived(countBrokenRules(metricRows, record.registry));
	const planted = $derived(plantedFailures(readings, calendar));
	const trials = $derived(latestTrials(trialRows, sizes.topic_trials_shown));
	const kept = $derived((level: string) => keptTrialDays(trialRows, level, calendar));
	const metricsState = $derived(metricsAnswer === 'pending' ? 'loading' as const : stateOf(metricsAnswer));
	const trialsState = $derived(trialsAnswer === 'pending' ? 'loading' as const : stateOf(trialsAnswer));
	const view = $derived(viewAnswer.state === 'ready' ? viewAnswer.view : null);
	const sourceNotes = $derived([
		...panelSourceNotes('Topic metrics', metricsAnswer, current?.range),
		...panelSourceNotes('Setting trials', trialsAnswer, current?.trialRange)
	]);
	const sourceStatus = $derived([
		...evidenceOf(metricsAnswer, current?.range ?? null).map((note) => `Topic metrics: ${note}`),
		...(viewAnswer.state === 'unreachable' ? ['The tree view did not arrive.'] : []),
		...(viewAnswer.state === 'refused' ? ['The tree view could not be read.'] : [])
	].join(' ') || undefined);

	onMount(() => { ready = true; });

	$effect(() => {
		void retries;
		if (!ready) return;
		let active = true;
		viewAnswer = { state: 'loading' };
		void readTopicView(record.viewPublished).then((answer) => { if (active) viewAnswer = answer; });
		return () => { active = false; };
	});

	$effect(() => {
		const days = windowDays;
		const epoch = generation();
		void retries;
		if (!ready) return;
		let active = true;
		const session = readSession();
		const stillCurrent = () => active && session === readSession() && days === windowDays && epoch === generation();
		held = null;
		/** Each ledger reaches its own last day: trials are filed only on the days one was run. */
		async function load() {
			const [metricsReach, trialsReach] = await Promise.all([
				routeReach([topicMetricsQuery.ledger]), routeReach([treeTrialsQuery.ledger])
			]);
			const range = rangeFor(topicMetricsQuery, Math.max(days, sizes.topic_table_days), metricsReach, knobs.window_presets);
			const trialRange = rangeFor(treeTrialsQuery, days, trialsReach, knobs.window_presets);
			const [metrics, trialsRead] = await Promise.all([
				'from' in range ? sliceOnce(topicMetricsQuery, range) : range,
				'from' in trialRange ? sliceOnce(treeTrialsQuery, trialRange) : trialRange
			]);
			if (stillCurrent()) {
				held = {
					days, generation: epoch, range: 'from' in range ? range : null,
					trialRange: 'from' in trialRange ? trialRange : null,
					metrics: metrics as Answer, trials: trialsRead as Answer
				};
			}
		}
		void load().catch((error: unknown) => {
			if (!stillCurrent()) return;
			console.warn('[judgement] The topic record could not be read.', error);
			const unavailable = { state: 'unreachable' } as const;
			held = { days, generation: epoch, range: null, trialRange: null, metrics: unavailable, trials: unavailable };
		});
		return () => { active = false; };
	});

	providePanelControls((id) => {
		const displayed = current;
		if (!group.panels.includes(id) || displayed === null) return undefined;
		const [query, range, answer, key] = id === 'topic-trials'
			? [treeTrialsQuery, displayed.trialRange, displayed.trials, 'trials'] as const
			: [topicMetricsQuery, displayed.range, displayed.metrics, 'metrics'] as const;
		if (range === null || id === 'topic-lineage' || id === 'topic-clusters') return undefined;
		return {
			queries: panelReadQueries([answer]),
			refresh: () => refreshPanelQueries([{ id: key, query, range, displayed: answer }],
				() => displayed === current, (next) => {
					const fresh = next.get(key);
					if (fresh === undefined) return false;
					held = { ...displayed, [key]: fresh };
				})
		};
	});

	function retry() {
		retryAsks([topicMetricsQuery, treeTrialsQuery]);
		retries += 1;
	}
</script>

<ConsoleRouteFrame route="judgement" days={windowDays} presets={knobs.window_presets} {ready}
	busy={answers.includes('pending')} {sourceNotes} {sourceStatus} {onWindowChange} {answers}
	through={current?.range?.to ?? null} recordScope={group.title} shimmerAfterMs={knobs.shimmer_after_ms} onRetry={retry}
	{tabs} activeTab="topics" tabsLabel="Judgement sections" {onTabSelect}>
	<div role="tabpanel" aria-labelledby="route-tab-topics">
		<PanelGroup id={group.id} title={group.title} panels={group.panels.length}>
			{#each group.panels as id (id)}
				{#if id === 'topic-health'}
					<TopicHealth state={metricsState} {readings} {broken} {view} {windowDays} numbers={chart.number_format}
						onRetry={retry} />
				{:else if id === 'topic-quality'}
					<TopicQuality state={metricsState} {readings} {planted} {calendar} {tableReadings} {tableCalendar} {kept}
						{windowDays} {chart} height={sizes.topic_trend_height_px} onRetry={retry} />
				{:else if id === 'topic-trials'}
					<TopicTrials state={trialsState} {trials} numbers={chart.number_format} onRetry={retry} />
				{:else if id === 'topic-lineage'}
					<TopicLineage answer={viewAnswer} bandMax={sizes.topic_band_max_px}
						threadHeight={sizes.topic_thread_height_px} {chart} onRetry={retry} />
				{:else if id === 'topic-clusters'}
					<TopicClusters answer={viewAnswer} square={sizes.topic_square_px} onRetry={retry} />
				{/if}
			{/each}
		</PanelGroup>
	</div>
</ConsoleRouteFrame>
