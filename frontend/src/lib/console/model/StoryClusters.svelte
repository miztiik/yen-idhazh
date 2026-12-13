<script lang="ts">
	import { onMount } from 'svelte';
	import { useNumberFormat } from '$lib/number-format-context';
	import { formatNumber } from '$lib/number-format';
	import { longDate, shortDate } from '$lib/format';
	import { chartWidth, observeWidth } from '$lib/charts/frame';
	import { useChartFrame } from '$lib/charts/label-context';
	import { lockReadoutHeight } from '$lib/charts/lock-readout-height';
	import DateSeries from '$lib/charts/d3/DateSeries.svelte';
	import PartsOfOne from '$lib/charts/d3/PartsOfOne.svelte';
	import EmptyState from '$lib/charts/d3/EmptyState.svelte';
	import { emptyState } from '$lib/charts/d3/empty';
	import PinChip from '$lib/components/PinChip.svelte';
	import RouteTabs from '$lib/components/RouteTabs.svelte';
	import SlidingGroove from '$lib/components/SlidingGroove.svelte';
	import { daysBetween } from '$lib/data/slice';
	import { readSession } from '$lib/data/read-session';
	import type { SliceResult } from '$lib/data/ledger';
	import type { ChartConfig } from '$lib/server/config';
	import type { RunDayGrain } from '../project-run-day-series';
	import { clusterJudgePurityQuery, storyGroupingQuery } from '../queries/judgement';
	import { routeReach, type Range } from '../queries/window';
	import { nameSpan } from '../span-words';
	import { createDaySelection } from '../sync-day-selection.svelte';
	import { evidenceOf, rowsOf, type Answer } from '../voices/record';
	import { utcSpan } from '../window-coverage';
	import { modelSlice } from './slice';
	import {
		buildClusterMetricPoints,
		buildCohesionCorridorChart,
		buildContinuitySkipsParts,
		buildCoverageVolumeChart,
		buildJudgePurityCharts,
		buildOutletMixParts,
		buildRecipeChangeRule,
		buildSilhouetteDbcvChart,
		buildSingleGeometryTrend,
		buildStage2OutcomesChart,
		buildStageLatencyChart,
		buildTriggersVetoesParts,
		buildUuidLifecycleChart,
		buildVectorCacheChart,
		deriveStoryClusterRunDayView,
		formatClusterSelectionHeading,
		JUDGE_CHANGE_WORDS,
		SETUP_CHANGE_WORDS,
		settleJudgePurityReadings,
		type StoryClusterPlotItem,
		type StoryClusterSelection
	} from './story-cluster-charts';
	import {
		DEFAULT_STORY_CLUSTER_TAB,
		resolveStoryClusterTab,
		STORY_CLUSTER_TABS,
		type StoryClusterTabId
	} from './story-cluster-tabs';
	import {
		bridgeGroupingRuns,
		RETIRED_STORY_GROUPING_END,
		RETIRED_STORY_GROUPING_START,
		storyClusterRunReadings,
		storyGroupingReadings,
		summarizeGrouping
	} from './story-grouping';

	let {
		answer,
		range,
		chart,
		committedFloor = 0.85,
		requestedGrain = 'day',
		onGrainChange
	}: {
		answer: Answer;
		range: Range | null;
		chart: ChartConfig;
		committedFloor?: number;
		requestedGrain?: RunDayGrain;
		onGrainChange?: (grain: RunDayGrain) => void;
	} = $props();

	const numberFormat = useNumberFormat();
	const count = (value: number) => formatNumber(value, numberFormat, { exact: true });
	const frame = useChartFrame(() => chart);
	let mounted = $state(false);
	let wideWidth = $state<number | null>(null);
	let leftWidth = $state<number | null>(null);
	let rightWidth = $state<number | null>(null);
	let activeTab = $state<StoryClusterTabId>(DEFAULT_STORY_CLUSTER_TAB);
	let localGrain = $state<RunDayGrain | null>(null);
	const chosenGrain = $derived(localGrain ?? requestedGrain);

	let legacyGroupingAnswer = $state<SliceResult | 'pending' | null>(null);
	let judgePurityAnswer = $state<SliceResult | 'pending' | null>(null);
	let legacyTicket = 0;
	let purityTicket = 0;

	const daySelection = createDaySelection<StoryClusterSelection>({
		same: (left, right) => left.day === right.day && left.item?.key === right.item?.key
	});

	onMount(() => {
		mounted = true;
		return () => {
			legacyTicket += 1;
			purityTicket += 1;
		};
	});

	const overlapsLegacyGrouping = $derived(
		range !== null &&
			range.from <= RETIRED_STORY_GROUPING_END &&
			range.to >= RETIRED_STORY_GROUPING_START
	);

	$effect(() => {
		const currentRange = range;
		if (!mounted || currentRange === null || !overlapsLegacyGrouping) {
			legacyGroupingAnswer = null;
			return;
		}
		const from = currentRange.from > RETIRED_STORY_GROUPING_START ? currentRange.from : RETIRED_STORY_GROUPING_START;
		const to = currentRange.to < RETIRED_STORY_GROUPING_END ? currentRange.to : RETIRED_STORY_GROUPING_END;
		const ticket = ++legacyTicket;
		const session = readSession();
		legacyGroupingAnswer = 'pending';
		void routeReach([storyGroupingQuery.ledger]).then(async (reach) => {
			if (ticket !== legacyTicket || session !== readSession()) return;
			const ledgerReach = reach.ledgers[storyGroupingQuery.ledger];
			if (ledgerReach?.state !== 'ok') {
				legacyGroupingAnswer = null;
				return;
			}
			const result = await modelSlice(storyGroupingQuery, {
				from,
				to,
				days: daysBetween(from, to).length,
				asked: currentRange.asked
			});
			if (ticket !== legacyTicket || session !== readSession()) return;
			legacyGroupingAnswer = result;
		});
	});

	$effect(() => {
		const currentRange = range;
		const tab = activeTab;
		if (!mounted || currentRange === null || tab !== 'purity') return;
		const ticket = ++purityTicket;
		const session = readSession();
		judgePurityAnswer = 'pending';
		void routeReach([clusterJudgePurityQuery.ledger]).then(async (reach) => {
			if (ticket !== purityTicket || session !== readSession()) return;
			const ledgerReach = reach.ledgers[clusterJudgePurityQuery.ledger];
			if (ledgerReach === undefined || ledgerReach.state === 'missing') {
				judgePurityAnswer = { state: 'missing', rows: [], fault: 'not-packed' };
				return;
			}
			if (ledgerReach.state !== 'ok') {
				judgePurityAnswer = { state: 'unreachable', rows: [], at: currentRange.from, fault: null };
				return;
			}
			const clampedTo = ledgerReach.through < currentRange.to ? ledgerReach.through : currentRange.to;
			const clampedFrom = ledgerReach.first > currentRange.from ? ledgerReach.first : currentRange.from;
			if (clampedFrom > clampedTo) {
				judgePurityAnswer = {
					state: 'quiet',
					rows: [],
					first: ledgerReach.first,
					through: ledgerReach.through,
					lostDays: [],
					setAside: {}
				};
				return;
			}
			const result = await modelSlice(clusterJudgePurityQuery, {
				from: clampedFrom,
				to: clampedTo,
				days: daysBetween(clampedFrom, clampedTo).length,
				asked: currentRange.asked
			});
			if (ticket !== purityTicket || session !== readSession()) return;
			judgePurityAnswer = result;
		});
	});

	$effect(() => {
		void range?.from;
		void range?.to;
		daySelection.clear();
	});

	const wideBox = $derived(frame(chartWidth(wideWidth, chart.width_px), chart.height_px));
	const halfDefaultWidth = $derived(Math.max(280, Math.floor((chart.width_px - 24) / 2)));
	const leftBox = $derived(frame(chartWidth(leftWidth, halfDefaultWidth), Math.round(chart.height_px * 0.88)));
	const rightBox = $derived(frame(chartWidth(rightWidth, halfDefaultWidth), Math.round(chart.height_px * 0.88)));

	const clusterRuns = $derived(storyClusterRunReadings(rowsOf(answer)) ?? []);
	const legacyDays = $derived(
		legacyGroupingAnswer !== null && legacyGroupingAnswer !== 'pending' && legacyGroupingAnswer.state === 'ok'
			? storyGroupingReadings(legacyGroupingAnswer.rows) ?? []
			: []
	);
	const bridgedRuns = $derived(bridgeGroupingRuns(clusterRuns, legacyDays));
	const dates = $derived(range === null ? [] : daysBetween(range.from, range.to));
	const view = $derived(
		deriveStoryClusterRunDayView({
			runs: bridgedRuns,
			calendar: dates,
			requestedGrain: chosenGrain,
			plotWidth: Math.max(120, wideBox.right - wideBox.left)
		})
	);
	const readings = $derived(view.settledDays);
	const last = $derived(readings.at(-1)?.date);
	const totals = $derived(summarizeGrouping(readings));
	const lost = $derived(new Set(answer !== 'pending' && 'lostDays' in answer ? answer.lostDays : []));
	const notes = $derived(evidenceOf(answer, range));
	const rule = $derived(buildRecipeChangeRule(readings));

	const activeSelection = $derived.by<StoryClusterSelection | null>(() => {
		const chosen = daySelection.active;
		if (chosen !== null) {
			const matched =
				chosen.item !== null
					? view.items.find((it) => it.key === chosen.item!.key) ??
						view.items.find((it) => it.day === chosen.day) ??
						null
					: view.items.find((it) => it.day === chosen.day) ?? null;
			return { day: chosen.day, item: matched };
		}
		const newest = view.items.at(-1) ?? null;
		return newest === null ? null : { day: newest.day, item: newest };
	});
	const activeDateIndex = $derived(
		activeSelection === null ? null : (() => {
			const idx = dates.indexOf(activeSelection.day);
			return idx >= 0 ? idx : null;
		})()
	);
	const pinnedIndex = $derived(daySelection.isPinned ? activeDateIndex : null);

	function handleInspect(column: number | null) {
		if (column === null) {
			daySelection.hover(null);
			return;
		}
		const day = dates[column];
		if (!day) return;
		const item = view.items.findLast((entry) => entry.day === day) ?? null;
		daySelection.hover({ day, item });
	}

	function handlePick(column: number) {
		const day = dates[column];
		if (!day) return;
		const item = view.items.findLast((entry) => entry.day === day) ?? null;
		daySelection.pin({ day, item });
	}

	function handleClear() {
		daySelection.clear();
	}

	function selectTab(next: string) {
		activeTab = resolveStoryClusterTab(next);
	}

	function selectGrain(next: RunDayGrain) {
		localGrain = next;
		onGrainChange?.(next);
		daySelection.clear();
	}

	const grainOptions = [
		{ value: 'run' as const, label: 'By run' },
		{ value: 'day' as const, label: 'By day' }
	];
	const grainDisabled = $derived(activeTab === 'purity' || view.autoCollapsed);
	const shownGrain = $derived(activeTab === 'purity' ? ('day' as const) : view.effectiveGrain);
	const onDatesPhrase = $derived(range?.asked === 1 ? 'on this date' : 'on these dates');

	const baseEmpty = $derived.by(() => {
		if (answer === 'pending') return emptyState('loading');
		if (answer.state === 'missing') return emptyState('missing', 'No grouping observations have been published yet.');
		if (answer.state === 'unreachable') {
			const at = 'at' in answer ? ` for ${longDate(answer.at)} UTC` : '';
			const missing = 'fault' in answer && answer.fault === 'day-missing';
			return emptyState('unreachable', missing ? `No grouping record was listed${at}.` : `The grouping record could not be read${at}.`);
		}
		if (range === null) return emptyState('quiet', 'There is no published digest date to read.');
		if (readings.length && totals.published === 0) return emptyState('quiet', 'No articles were published on the recorded dates.');
		if (readings.length && totals.assessed === 0) return emptyState('quiet', 'No published articles were assessed on the recorded dates.');
		return emptyState('quiet', 'No grouping observations are available for this period.');
	});
	const panelReady = $derived(answer !== 'pending' && answer.state === 'ok' && readings.length > 0 && totals.assessed > 0);

	// Tab 1: Coverage & Outlets
	const coverageVolume = $derived(
		buildCoverageVolumeChart({
			calendar: dates,
			view,
			lostDays: lost,
			frame: wideBox,
			density: chart.tick_density,
			numberFormat,
			rule
		})
	);
	const outletMix = $derived(buildOutletMixParts(view, activeSelection?.item ?? null, numberFormat));
	const continuitySkips = $derived(buildContinuitySkipsParts(view, activeSelection?.item ?? null, numberFormat));

	// Tab 2: Geometry & Cohesion
	const cohesionCorridor = $derived(
		activeTab === 'geometry'
			? buildCohesionCorridorChart({
					calendar: dates,
					view,
					lostDays: lost,
					frame: wideBox,
					density: chart.tick_density,
					numberFormat,
					rule,
					committedFloor
				})
			: null
	);
	const silhouetteDbcv = $derived(
		activeTab === 'geometry'
			? buildSilhouetteDbcvChart({
					calendar: dates,
					view,
					lostDays: lost,
					frame: leftBox,
					density: Math.max(3, Math.floor(chart.tick_density * 0.75)),
					numberFormat,
					rule
				})
			: null
	);
	const daviesBouldin = $derived(
		activeTab === 'geometry'
			? buildSingleGeometryTrend({
					calendar: dates,
					view,
					lostDays: lost,
					frame: rightBox,
					density: Math.max(3, Math.floor(chart.tick_density * 0.75)),
					numberFormat,
					rule,
					label: 'Davies-Bouldin index',
					token: '--chart-6',
					readValue: (r) => r.davies_bouldin_index,
					nullReason: 'Fewer than 2 groups',
					minimumCeiling: 1.8,
					rules: [{ at: 1.5, label: 'DBI ceiling (1.5)' }]
				})
			: null
	);
	const calinskiHarabasz = $derived(
		activeTab === 'geometry'
			? buildSingleGeometryTrend({
					calendar: dates,
					view,
					lostDays: lost,
					frame: leftBox,
					density: Math.max(3, Math.floor(chart.tick_density * 0.75)),
					numberFormat,
					rule,
					label: 'Calinski-Harabasz',
					token: '--chart-5',
					readValue: (r) => r.calinski_harabasz_index,
					nullReason: 'Fewer than 2 groups',
					digits: 1
				})
			: null
	);
	const summaryWords = $derived(
		activeTab === 'geometry'
			? buildSingleGeometryTrend({
					calendar: dates,
					view,
					lostDays: lost,
					frame: rightBox,
					density: Math.max(3, Math.floor(chart.tick_density * 0.75)),
					numberFormat,
					rule,
					label: 'Median summary, words',
					token: '--chart-4',
					readValue: (r) => r.grouped_median_summary_words,
					nullReason: 'No multi-article groups',
					unit: ' words',
					integerTicks: true
				})
			: null
	);
	const latestMeanCosine = $derived(
		readings.findLast((r) => r.grouped_centroid_mean_cosine !== null)?.grouped_centroid_mean_cosine ?? null
	);

	// Tab 3: Hubness & Guardrails
	const hubnessChart = $derived(
		activeTab === 'guardrails'
			? buildSingleGeometryTrend({
					calendar: dates,
					view,
					lostDays: lost,
					frame: wideBox,
					density: chart.tick_density,
					numberFormat,
					rule,
					label: 'Hubness skew (k=10)',
					token: '--chart-measure',
					readValue: (r) => r.hubness_skewness_k10,
					nullReason: 'Fewer than 12 articles',
					minimumCeiling: 3.2,
					rules: [
						{ at: 1.5, label: 'CSLS watch (1.5)' },
						{ at: 3.0, label: 'Severe hubness (3.0)' }
					]
				})
			: null
	);
	const triggersVetoes = $derived(
		activeTab === 'guardrails' ? buildTriggersVetoesParts(view, activeSelection?.item ?? null, numberFormat) : null
	);
	const stage2Outcomes = $derived(
		activeTab === 'guardrails'
			? buildStage2OutcomesChart({
					calendar: dates,
					view,
					lostDays: lost,
					frame: rightBox,
					density: Math.max(3, Math.floor(chart.tick_density * 0.75)),
					numberFormat,
					rule
				})
			: null
	);
	const latestHubness = $derived(
		readings.findLast((r) => r.hubness_skewness_k10 !== null)?.hubness_skewness_k10 ?? null
	);
	const totalGuardVetoes = $derived(
		readings.reduce(
			(sum, r) =>
				sum +
				(r.merges_vetoed_anchor ?? 0) +
				(r.merges_vetoed_same_outlet ?? 0) +
				(r.merges_vetoed_diameter ?? 0),
			0
		)
	);

	// Tab 4: Judge & Purity
	const judgeReadings = $derived(
		judgePurityAnswer !== null && judgePurityAnswer !== 'pending' && judgePurityAnswer.state === 'ok'
			? settleJudgePurityReadings(judgePurityAnswer.rows)
			: []
	);
	const judgeCharts = $derived(
		activeTab === 'purity'
			? buildJudgePurityCharts({
					calendar: dates,
					readings: judgeReadings,
					activeDate: activeSelection?.day ?? null,
					frame: wideBox,
					density: chart.tick_density,
					numberFormat
				})
			: null
	);
	const latestFalseMerge = $derived(
		judgeReadings.findLast((r) => r.estimatedFalseMergeRate !== null)?.estimatedFalseMergeRate ?? null
	);
	const latestSampleF05 = $derived(
		judgeReadings.findLast((r) => r.sampleF05 !== null)?.sampleF05 ?? null
	);
	const purityEmpty = $derived.by(() => {
		if (judgePurityAnswer === null || judgePurityAnswer === 'pending') return emptyState('loading');
		if (judgePurityAnswer.state === 'missing') {
			return emptyState('missing', 'No nightly similarity judge records have been published yet.');
		}
		if (judgePurityAnswer.state === 'unreachable') {
			return emptyState('unreachable', 'The similarity judge record could not be read for this window.');
		}
		return emptyState(
			'quiet',
			'False-merge and missed-merge estimates start with the stratified nightly judge draw.'
		);
	});

	// Tab 5: Lifecycle & Runtime
	const stageLatency = $derived(
		activeTab === 'runtime'
			? buildStageLatencyChart({
					calendar: dates,
					view,
					lostDays: lost,
					frame: wideBox,
					density: chart.tick_density,
					numberFormat,
					rule
				})
			: null
	);
	const vectorCache = $derived(
		activeTab === 'runtime'
			? buildVectorCacheChart({
					calendar: dates,
					view,
					lostDays: lost,
					frame: leftBox,
					density: Math.max(3, Math.floor(chart.tick_density * 0.75)),
					numberFormat,
					rule
				})
			: null
	);
	const uuidLifecycle = $derived(
		activeTab === 'runtime'
			? buildUuidLifecycleChart({
					calendar: dates,
					view,
					lostDays: lost,
					frame: rightBox,
					density: Math.max(3, Math.floor(chart.tick_density * 0.75)),
					numberFormat,
					rule
				})
			: null
	);
</script>

<div class="cluster-workbench" use:observeWidth={(width) => (wideWidth = width)}>
	<p>Related articles share one card in the digest. Every article stays published and shareable.</p>

	{#if range !== null && answer !== 'pending'}
		<p data-grouping-coverage>{count(readings.length)} of {count(range.asked)} dates with observations
			({utcSpan({ start: range.from, end: range.to })}).
			{#if last !== undefined}
				{count(totals.assessed)} of {count(totals.published)} published articles assessed on those dates.
				Latest observation: {longDate(last)} UTC.
			{/if}
		</p>
	{/if}
	{#if notes.length}
		<p data-record-note><strong>Partial record.</strong> {notes.join(' ')}</p>
	{/if}

	<RouteTabs
		tabs={STORY_CLUSTER_TABS}
		active={activeTab}
		label="Digest story clustering views"
		onSelect={selectTab}
	/>

	<div class="cluster-toolbar">
		<div class="steady-slot" data-steady-slot use:lockReadoutHeight>
			{#if daySelection.isPinned && activeSelection !== null}
				<PinChip label={`${shortDate(activeSelection.day)} UTC`} onClear={handleClear} />
			{/if}
			<span class="selection-heading">{formatClusterSelectionHeading(activeSelection?.item ?? null)}</span>
			{#if activeTab === 'purity'}
				<span class="grain-note">Nightly judge grain</span>
			{:else if !view.hasPerRunEvidence && readings.length > 0}
				<span class="grain-note">Daily summary record</span>
			{:else if view.autoCollapsed && readings.length > 0}
				<span class="grain-note">Daily grain for this window</span>
			{/if}
		</div>
		<div class="grain-controls">
			<SlidingGroove
				options={grainOptions}
				value={shownGrain}
				name="story-clusters-grain"
				ariaLabel="Story cluster chart grain"
				disabled={grainDisabled}
				onChange={selectGrain}
			/>
		</div>
	</div>

	<div
		class="cluster-tabpanel"
		role="tabpanel"
		aria-labelledby="route-tab-{activeTab}"
		data-cluster-tabpanel={activeTab}
	>
		{#if activeTab === 'coverage'}
			{#if totals.share !== null}
				<p data-lede data-grouping-total>{count(totals.grouped)} of {count(totals.assessed)} assessed articles were in story groups
					({formatNumber(totals.share * 100, numberFormat, { si: false })}%).</p>
				<p data-comparison="Daily grouped articles against largest story group">Daily article counts: solid for all story groups, dotted for the largest group.</p>
			{/if}
			{#if 'changes' in rule && rule.changes.length && coverageVolume.geometry !== null}
				<p data-record-note>Dashed line: {SETUP_CHANGE_WORDS}.</p>
			{/if}
			{#if view.effectiveGrain === 'run' && view.hasUpgradedRollups && view.legacyOnlyCount > 0 && view.firstUpgradedDate !== null}
				<p data-record-note>Per-run clustering records started on {longDate(view.firstUpgradedDate)} UTC. Earlier dates in this window recorded one daily summary.</p>
			{/if}

			<div class="band">
				<DateSeries
					geometry={coverageVolume.geometry}
					readout={coverageVolume.readout}
					empty={baseEmpty}
					name="merged-stories"
					label="Articles in story groups and largest group size by UTC date"
					width={wideBox.width}
					height={wideBox.height}
					readoutMaxShare={chart.readout_max_share}
					inspected={activeDateIndex}
					picked={pinnedIndex}
					onInspect={handleInspect}
					onPick={handlePick}
					onClear={handleClear}
				/>
				{#if totals.largest !== null}
					<p>Largest recorded group: {count(totals.largest.largest_group_size)} articles, including the lead article,
						on {longDate(totals.largest.date)} UTC.</p>
				{/if}
			</div>

			{#if panelReady}
				{#if view.hasUpgradedRollups && view.legacyOnlyCount > 0 && view.firstUpgradedDate !== null}
					<p data-record-note>Outlet-mix and skip breakdowns started on {longDate(view.firstUpgradedDate)} UTC. Earlier in this window, {count(view.legacyOnlyCount)} recorded {view.legacyOnlyCount === 1 ? 'day' : 'days'} kept group totals only.</p>
				{/if}
				<div class="band band-two">
					<div class="subpanel" use:observeWidth={(w) => (leftWidth = w)}>
						<h4>Outlet corroboration mix</h4>
						<p class="subpanel-note">Multi-outlet vs single-outlet story groups and repeated wire summaries.</p>
						<PartsOfOne
							geometry={outletMix.geometry}
							readout={outletMix.readout}
							empty={view.hasUpgradedRollups
								? emptyState('quiet', 'No multi-article groups formed on the recorded dates.')
								: emptyState('quiet', `Outlet coverage mix was not recorded ${onDatesPhrase}. Earlier records kept article and group totals only.`)}
							name="cluster-outlet-mix"
							label="Multi-outlet, single-outlet, and repeated-summary story groups"
							width={leftBox.width}
							height={leftBox.height}
							readoutMaxShare={chart.readout_max_share}
							separateSegments
						/>
					</div>
					<div class="subpanel" use:observeWidth={(w) => (rightWidth = w)}>
						<h4>Earlier 36h links and skip reasons</h4>
						<p class="subpanel-note">Articles linked to an earlier edition inside 36 hours alongside skipped articles.</p>
						<PartsOfOne
							geometry={continuitySkips.geometry}
							readout={continuitySkips.readout}
							empty={view.hasUpgradedRollups
								? emptyState('quiet', 'Zero 36-hour earlier links or skipped articles on the recorded dates.')
								: emptyState('quiet', `Earlier-edition links and skip reasons were not recorded ${onDatesPhrase}.`)}
							name="cluster-continuity-skips"
							label="Articles linked to earlier 36h editions and skipped articles by reason"
							width={rightBox.width}
							height={rightBox.height}
							readoutMaxShare={chart.readout_max_share}
							separateSegments
						/>
					</div>
				</div>
			{/if}

		{:else if activeTab === 'geometry'}
			{#if panelReady}
				{#if latestMeanCosine !== null}
					<p data-lede>Mean group-centre cosine {latestMeanCosine.toFixed(3)} on the newest grouped edition (merge floor {committedFloor.toFixed(2)}).</p>
				{:else if view.hasUpgradedRollups}
					<p data-lede>No multi-article groups formed on the upgraded dates in this window.</p>
				{:else}
					<p data-lede>Group cohesion and topology figures start with the clustering telemetry update.</p>
				{/if}
				<p data-comparison="Group centre cosine corridor against the configured merge floor">Solid mean and P10 min cosine, dotted weakest group cosine against the {committedFloor.toFixed(2)} merge floor.</p>
				{#if !view.hasUpgradedRollups && range !== null}
					<p data-record-note>{count(readings.length)} recorded {readings.length === 1 ? 'date' : 'dates'} in {nameSpan(range.asked)} ({utcSpan({ start: range.from, end: range.to })}) come from the earlier grouping record, before cohesion, guardrail, and runtime figures were added.</p>
				{:else if view.legacyOnlyCount > 0 && view.firstUpgradedDate !== null}
					<p data-record-note>Cohesion and geometry figures started on {longDate(view.firstUpgradedDate)} UTC. Earlier in this window, {count(view.legacyOnlyCount)} recorded {view.legacyOnlyCount === 1 ? 'day' : 'days'} kept group counts only.</p>
				{/if}
			{/if}

			<div class="band">
				<DateSeries
					geometry={cohesionCorridor?.geometry ?? null}
					readout={cohesionCorridor?.readout ?? null}
					empty={!panelReady
						? baseEmpty
						: view.hasUpgradedRollups
							? emptyState('quiet', 'No multi-article groups formed to measure centre similarity.')
							: emptyState('quiet', 'Group-centre similarity was not recorded before the clustering telemetry update.')}
					name="cluster-cohesion-corridor"
					label="Mean, P10 min, and weakest group-centre cosine by UTC date"
					width={wideBox.width}
					height={wideBox.height}
					readoutMaxShare={chart.readout_max_share}
					inspected={activeDateIndex}
					picked={pinnedIndex}
					onInspect={handleInspect}
					onPick={handlePick}
					onClear={handleClear}
				/>
			</div>

			{#if panelReady}
				<div class="band band-two">
					<div class="subpanel" use:observeWidth={(w) => (leftWidth = w)}>
						<h4>Separation and density (higher is better)</h4>
						<p class="subpanel-note">Grouped vs all-article Silhouette (0.25 target) and density index DBCV (0.15 target).</p>
						<DateSeries
							geometry={silhouetteDbcv?.geometry ?? null}
							readout={silhouetteDbcv?.readout ?? null}
							empty={view.hasUpgradedRollups
								? emptyState('quiet', 'Silhouette and DBCV need at least two multi-article groups.')
								: emptyState('quiet', `Cluster separation and density indices were not recorded ${onDatesPhrase}.`)}
							name="cluster-silhouette-dbcv"
							label="Grouped Silhouette, all-article Silhouette, and DBCV index by UTC date"
							width={leftBox.width}
							height={leftBox.height}
							readoutMaxShare={chart.readout_max_share}
							inspected={activeDateIndex}
							picked={pinnedIndex}
							onInspect={handleInspect}
							onPick={handlePick}
							onClear={handleClear}
						/>
					</div>
					<div class="subpanel" use:observeWidth={(w) => (rightWidth = w)}>
						<h4>Davies-Bouldin dispersion (lower is better)</h4>
						<p class="subpanel-note">Ratio of within-group scatter to between-group separation (1.5 ceiling).</p>
						<DateSeries
							geometry={daviesBouldin?.geometry ?? null}
							readout={daviesBouldin?.readout ?? null}
							empty={view.hasUpgradedRollups
								? emptyState('quiet', 'Davies-Bouldin index needs at least two multi-article groups.')
								: emptyState('quiet', `Cluster dispersion was not recorded ${onDatesPhrase}.`)}
							name="cluster-davies-bouldin"
							label="Davies-Bouldin cluster dispersion index by UTC date"
							width={rightBox.width}
							height={rightBox.height}
							readoutMaxShare={chart.readout_max_share}
							inspected={activeDateIndex}
							picked={pinnedIndex}
							onInspect={handleInspect}
							onPick={handlePick}
							onClear={handleClear}
						/>
					</div>
				</div>
				<div class="band band-two">
					<div class="subpanel">
						<h4>Calinski-Harabasz variance ratio (higher is better)</h4>
						<p class="subpanel-note">Between-cluster to within-cluster cosine dispersion across assessed articles.</p>
						<DateSeries
							geometry={calinskiHarabasz?.geometry ?? null}
							readout={calinskiHarabasz?.readout ?? null}
							empty={view.hasUpgradedRollups
								? emptyState('quiet', 'Calinski-Harabasz index needs at least two clusters below N articles.')
								: emptyState('quiet', `Calinski-Harabasz dispersion was not recorded ${onDatesPhrase}.`)}
							name="cluster-calinski-harabasz"
							label="Calinski-Harabasz variance ratio by UTC date"
							width={leftBox.width}
							height={leftBox.height}
							readoutMaxShare={chart.readout_max_share}
							inspected={activeDateIndex}
							picked={pinnedIndex}
							onInspect={handleInspect}
							onPick={handlePick}
							onClear={handleClear}
						/>
					</div>
					<div class="subpanel">
						<h4>Grouped median summary length</h4>
						<p class="subpanel-note">Median word count across multi-article story groups on each UTC date.</p>
						<DateSeries
							geometry={summaryWords?.geometry ?? null}
							readout={summaryWords?.readout ?? null}
							empty={view.hasUpgradedRollups
								? emptyState('quiet', 'No multi-article groups formed to measure summary words.')
								: emptyState('quiet', `Grouped summary lengths were not recorded ${onDatesPhrase}.`)}
							name="cluster-summary-words"
							label="Median summary word count across multi-article groups by UTC date"
							width={rightBox.width}
							height={rightBox.height}
							readoutMaxShare={chart.readout_max_share}
							inspected={activeDateIndex}
							picked={pinnedIndex}
							onInspect={handleInspect}
							onPick={handlePick}
							onClear={handleClear}
						/>
					</div>
				</div>
			{/if}

		{:else if activeTab === 'guardrails'}
			{#if panelReady}
				{#if latestHubness !== null}
					<p data-lede>Neighbour hubness skew {latestHubness.toFixed(2)} on the newest window ({count(totalGuardVetoes)} deterministic vetoes in span).</p>
				{:else if view.hasUpgradedRollups}
					<p data-lede>{count(totalGuardVetoes)} candidate joins vetoed by event-compatibility guards in this window.</p>
				{:else}
					<p data-lede>Hubness skew, guardrail vetoes, and Stage-2 outcomes start with the clustering telemetry update.</p>
				{/if}
				<p data-comparison="Top-10 neighbour hubness skewness against CSLS watch and severe thresholds">Window k=10 neighbour occurrence skewness against the 1.5 CSLS watch line and 3.0 hub ceiling.</p>
				{#if !view.hasUpgradedRollups && range !== null}
					<p data-record-note>{count(readings.length)} recorded {readings.length === 1 ? 'date' : 'dates'} in {nameSpan(range.asked)} ({utcSpan({ start: range.from, end: range.to })}) come from the earlier grouping record, before cohesion, guardrail, and runtime figures were added.</p>
				{:else if view.legacyOnlyCount > 0 && view.firstUpgradedDate !== null}
					<p data-record-note>Hubness and guardrail figures started on {longDate(view.firstUpgradedDate)} UTC. Earlier in this window, {count(view.legacyOnlyCount)} recorded {view.legacyOnlyCount === 1 ? 'day' : 'days'} kept group counts only.</p>
				{/if}
			{/if}

			<div class="band">
				<DateSeries
					geometry={hubnessChart?.geometry ?? null}
					readout={hubnessChart?.readout ?? null}
					empty={!panelReady
						? baseEmpty
						: view.hasUpgradedRollups
							? emptyState('quiet', 'Hubness skewness requires at least 12 assessed articles in the window.')
							: emptyState('quiet', 'Neighbour hubness skew was not recorded before the clustering telemetry update.')}
					name="cluster-hubness"
					label="Top-10 neighbour hubness skewness by UTC date"
					width={wideBox.width}
					height={wideBox.height}
					readoutMaxShare={chart.readout_max_share}
					inspected={activeDateIndex}
					picked={pinnedIndex}
					onInspect={handleInspect}
					onPick={handlePick}
					onClear={handleClear}
				/>
			</div>

			{#if panelReady}
				<div class="band band-two">
					<div class="subpanel" use:observeWidth={(w) => (leftWidth = w)}>
						<h4>Stage-1 merge triggers vs deterministic vetoes</h4>
						<p class="subpanel-note">Accepted joins by rule alongside anchor, same-outlet, and diameter vetoes.</p>
						<PartsOfOne
							geometry={triggersVetoes?.geometry ?? null}
							readout={triggersVetoes?.readout ?? null}
							empty={view.hasUpgradedRollups
								? emptyState('quiet', 'Zero Stage-1 merges or deterministic vetoes fired on these dates.')
								: emptyState('quiet', `Merge triggers and guardrail vetoes were not recorded ${onDatesPhrase}.`)}
							name="cluster-triggers-vetoes"
							label="Stage-1 merge triggers and deterministic guardrail vetoes"
							width={leftBox.width}
							height={leftBox.height}
							readoutMaxShare={chart.readout_max_share}
							separateSegments
						/>
					</div>
					<div class="subpanel" use:observeWidth={(w) => (rightWidth = w)}>
						<h4>Stage-2 event verification outcomes</h4>
						<p class="subpanel-note">Ambiguous joins verified as same event, deferred (shadow or budget), or rejected as different event.</p>
						<DateSeries
							geometry={stage2Outcomes?.geometry ?? null}
							readout={stage2Outcomes?.readout ?? null}
							empty={view.hasUpgradedRollups
								? emptyState('quiet', 'No Stage-2 event verification checks ran on these dates.')
								: emptyState('quiet', `Stage-2 event verification counts were not recorded ${onDatesPhrase}.`)}
							name="cluster-stage2-outcomes"
							label="Stage-2 event verification outcomes by UTC date"
							width={rightBox.width}
							height={rightBox.height}
							readoutMaxShare={chart.readout_max_share}
							inspected={activeDateIndex}
							picked={pinnedIndex}
							onInspect={handleInspect}
							onPick={handlePick}
							onClear={handleClear}
						/>
					</div>
				</div>
			{/if}

		{:else if activeTab === 'purity'}
			{#if judgePurityAnswer !== null && judgePurityAnswer !== 'pending' && judgeReadings.length > 0}
				{#if latestFalseMerge !== null}
					<p data-lede>Estimated false-merge rate {(latestFalseMerge * 100).toFixed(1)}% on the newest stratified night (5.0% ceiling).</p>
				{:else if latestSampleF05 !== null}
					<p data-lede>Sample F0.5 {(latestSampleF05 * 100).toFixed(1)}% on the newest recorded Judge night.</p>
				{:else}
					<p data-lede>{count(judgeReadings.length)} nightly similarity judge {judgeReadings.length === 1 ? 'record' : 'records'} in this window.</p>
				{/if}
				<p data-comparison="Horvitz-Thompson false-merge and missed-merge rates against the 5% error ceiling">Inverse-probability-weighted merge error rates (lower is better) against the 5% target ceiling.</p>
			{/if}

			<div class="band">
				<DateSeries
					geometry={judgeCharts?.errorGeometry ?? null}
					readout={judgeCharts?.errorReadout ?? null}
					empty={purityEmpty}
					name="cluster-judge-error-rates"
					label="Estimated false-merge and missed-merge rates by UTC digest date"
					width={wideBox.width}
					height={wideBox.height}
					readoutMaxShare={chart.readout_max_share}
					inspected={activeDateIndex}
					picked={pinnedIndex}
					onInspect={handleInspect}
					onPick={handlePick}
					onClear={handleClear}
				/>
			</div>

			<div class="band">
				<h4>Sample precision, recall, and F0.5</h4>
				<p class="subpanel-note">Hard-decision sample precision, recall, and precision-weighted F0.5 across evaluated nights.</p>
				<DateSeries
					geometry={judgeCharts?.sampleGeometry ?? null}
					readout={judgeCharts?.sampleReadout ?? null}
					empty={judgePurityAnswer === null || judgePurityAnswer === 'pending'
						? emptyState('loading')
						: emptyState('quiet', 'No measured Judge sample scores were filed in this window.')}
					name="cluster-judge-sample-scores"
					label="Judge sample precision, recall, and F0.5 by UTC digest date"
					width={wideBox.width}
					height={Math.round(chart.height_px * 0.88)}
					readoutMaxShare={chart.readout_max_share}
					inspected={activeDateIndex}
					picked={pinnedIndex}
					onInspect={handleInspect}
					onPick={handlePick}
					onClear={handleClear}
				/>
			</div>

			<div class="band band-two">
				<div class="subpanel" use:observeWidth={(w) => (leftWidth = w)}>
					<h4>Per-stratum Judge outcomes{judgeCharts?.strataDate ? ` (${longDate(judgeCharts.strataDate)} UTC)` : ''}</h4>
					<p class="subpanel-note">Agreed same-event vs different-event verdicts across cluster decision strata.</p>
					<PartsOfOne
						geometry={judgeCharts?.strataGeometry ?? null}
						readout={judgeCharts?.strataReadout ?? null}
						empty={judgePurityAnswer === null || judgePurityAnswer === 'pending'
							? emptyState('loading')
							: emptyState('quiet', 'Decision-stratum pair counts were not recorded on these nights.')}
						name="cluster-strata-outcomes"
						label="Nightly similarity judge verdicts by cluster decision stratum"
						width={leftBox.width}
						height={leftBox.height}
						readoutMaxShare={chart.readout_max_share}
						separateSegments
					>
						{#snippet rowTotal(index)}
							{@const entry = judgeCharts?.strataRows[index]}
							{#if entry}
								{entry.estimatedYesRate !== null && entry.completedCount >= 5
									? `${(entry.estimatedYesRate * 100).toFixed(0)}% yes (${count(entry.completedCount)}/${count(entry.eligibleCount)})`
									: `${count(entry.completedCount)}/${count(entry.eligibleCount)}`}
							{/if}
						{/snippet}
						{#snippet rowNote(index)}
							{@const entry = judgeCharts?.strataRows[index]}
							{#if entry}
								{entry.isMergeStratum ? 'Merged stratum: yes = merge precision' : 'Held-apart stratum: yes = missed merge'}
							{/if}
						{/snippet}
					</PartsOfOne>
				</div>
				<div class="subpanel" use:observeWidth={(w) => (rightWidth = w)}>
					<h4>Confirmation partition quality</h4>
					<p class="subpanel-note">Offline B-cubed F1, CEAF-e F1, pair overlap F1, and mixed-event cluster rate (5% ceiling).</p>
					<EmptyState
						drawing={emptyState(
							'quiet',
							'No human-labelled confirmation run was recorded in this period. B-cubed F1, CEAF-e F1, overlap pair F1, and mixed-event cluster rate are scored offline when confirmation labels are filed.'
						)}
						width={rightBox.width}
						height={rightBox.height}
						name="cluster-confirmation-purity"
						label="Offline confirmation partition quality metrics"
					/>
				</div>
			</div>

		{:else if activeTab === 'runtime'}
			{#if panelReady}
				{#if stageLatency?.peakSeconds !== null && stageLatency !== null}
					<p data-lede>Peak clustering run {stageLatency.peakSeconds.toFixed(2)} s ({(stageLatency.budgetSharePct ?? 0).toFixed(1)}% of the 15 min retry budget).</p>
				{:else}
					<p data-lede>Stage latency, vector cache reuse, and UUID churn start with the clustering telemetry update.</p>
				{/if}
				<p data-comparison="Run clustering stage durations against the 15-minute conflict-retry budget">Stacked encoding, clustering, and Stage-2 verification seconds against the 45 s Stage-2 gate and 15 min retry budget.</p>
				{#if !view.hasUpgradedRollups && range !== null}
					<p data-record-note>{count(readings.length)} recorded {readings.length === 1 ? 'date' : 'dates'} in {nameSpan(range.asked)} ({utcSpan({ start: range.from, end: range.to })}) come from the earlier grouping record, before cohesion, guardrail, and runtime figures were added.</p>
				{:else if view.legacyOnlyCount > 0 && view.firstUpgradedDate !== null}
					<p data-record-note>Lifecycle and runtime figures started on {longDate(view.firstUpgradedDate)} UTC. Earlier in this window, {count(view.legacyOnlyCount)} recorded {view.legacyOnlyCount === 1 ? 'day' : 'days'} kept group counts only.</p>
				{/if}
			{/if}

			<div class="band">
				<DateSeries
					geometry={stageLatency?.geometry ?? null}
					readout={stageLatency?.readout ?? null}
					empty={!panelReady
						? baseEmpty
						: emptyState('quiet', `Stage timings for encoding, clustering, and verification were not recorded ${onDatesPhrase}.`)}
					name="cluster-stage-latency"
					label="Stacked encoding, clustering, and Stage-2 verification latency in seconds"
					width={wideBox.width}
					height={wideBox.height}
					readoutMaxShare={chart.readout_max_share}
					inspected={activeDateIndex}
					picked={pinnedIndex}
					onInspect={handleInspect}
					onPick={handlePick}
					onClear={handleClear}
				/>
			</div>

			{#if panelReady}
				<div class="band band-two">
					<div class="subpanel" use:observeWidth={(w) => (leftWidth = w)}>
						<h4>Vector cache reuse vs fresh forwards</h4>
						<p class="subpanel-note">Content-addressed cached vectors reused on conflict retries vs fresh ONNX forwards.</p>
						<DateSeries
							geometry={vectorCache?.geometry ?? null}
							readout={vectorCache?.readout ?? null}
							empty={emptyState('quiet', `Vector cache hits were not recorded ${onDatesPhrase}.`)}
							name="cluster-vector-cache"
							label="Cached story vectors vs fresh encoder forwards by UTC date"
							width={leftBox.width}
							height={leftBox.height}
							readoutMaxShare={chart.readout_max_share}
							inspected={activeDateIndex}
							picked={pinnedIndex}
							onInspect={handleInspect}
							onPick={handlePick}
							onClear={handleClear}
						/>
					</div>
					<div class="subpanel" use:observeWidth={(w) => (rightWidth = w)}>
						<h4>36-hour UUID cluster lifecycle</h4>
						<p class="subpanel-note">Active accepted UUIDv5 clusters alongside merged losers and 36-hour expiries.</p>
						<DateSeries
							geometry={uuidLifecycle?.geometry ?? null}
							readout={uuidLifecycle?.readout ?? null}
							empty={emptyState('quiet', `Active, merged, and expired cluster counts were not recorded ${onDatesPhrase}.`)}
							name="cluster-uuid-lifecycle"
							label="Active, merged, and expired story cluster UUIDs by UTC date"
							width={rightBox.width}
							height={rightBox.height}
							readoutMaxShare={chart.readout_max_share}
							inspected={activeDateIndex}
							picked={pinnedIndex}
							onInspect={handleInspect}
							onPick={handlePick}
							onClear={handleClear}
						/>
					</div>
				</div>
			{/if}
		{/if}
	</div>
</div>

<style>
	.cluster-workbench {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--space-3);
		min-inline-size: 0;
	}

	.cluster-workbench :global(.route-tabs) {
		margin-block-end: 0;
	}

	.cluster-toolbar {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-2) var(--space-3);
		min-inline-size: 0;
	}

	.steady-slot {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-2);
		min-block-size: 1.85rem;
		min-inline-size: 0;
		font-size: var(--text-xs);
		color: var(--color-text-secondary);
		font-variant-numeric: tabular-nums;
	}

	.selection-heading {
		color: var(--color-text);
		font-weight: 500;
	}

	.grain-note {
		color: var(--color-text-tertiary);
	}

	.grain-controls {
		flex: none;
	}

	.cluster-tabpanel {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--space-3);
		min-inline-size: 0;
	}

	.band {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--space-2);
		min-inline-size: 0;
	}

	.band + .band {
		padding-block-start: var(--console-panel-gap);
		border-block-start: 1px solid var(--color-rule);
	}

	.band-two {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: var(--console-panel-gap);
		min-inline-size: 0;
	}

	.subpanel {
		display: grid;
		align-content: start;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--space-2);
		min-inline-size: 0;
	}

	h4 {
		margin: 0;
		font-family: var(--font-display);
		font-size: var(--console-subpanel-title-size, 0.9375rem);
		line-height: var(--console-subpanel-title-leading, 1.3rem);
		font-weight: 400;
		letter-spacing: -0.005em;
		color: var(--color-text);
	}

	.subpanel-note {
		margin: 0;
		font-size: var(--text-xs);
		line-height: var(--leading-sm);
		color: var(--color-text-secondary);
	}

	@media (max-width: 1023px) {
		.band-two {
			grid-template-columns: minmax(0, 1fr);
		}

		.subpanel + .subpanel {
			padding-block-start: var(--console-panel-gap);
			border-block-start: 1px solid var(--color-rule);
		}
	}
</style>
