<script lang="ts">
	import { onMount } from 'svelte';
	import { useNumberFormat } from '$lib/number-format-context';
	import { formatNumber } from '$lib/number-format';
	import { longDate, shortDate } from '$lib/format';
	import { chartWidth, MARGIN, observeWidth } from '$lib/charts/frame';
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
		buildAcceptedMergesParts,
		buildCohesionCorridorChart,
		buildContinuitySkipsParts,
		buildCoverageVolumeChart,
		buildGuardVetoesParts,
		buildJudgePurityCharts,
		buildOutletMixParts,
		buildSilhouetteDbcvChart,
		buildSingleGeometryTrend,
		buildStage2OutcomesChart,
		buildStageLatencyChart,
		buildUuidLifecycleChart,
		buildVectorCacheChart,
		deriveStoryClusterRunDayView,
		formatClusterSelectionHeading,
		formatJudgeSelectionHeading,
		SETUP_CHANGE_WORDS,
		settleJudgePurityReadings,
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

	const CLUSTER_MARGIN = { ...MARGIN, left: 44 };
	const numberFormat = useNumberFormat();
	const count = (value: number) => formatNumber(value, numberFormat, { exact: true });
	const floorPctLabel = $derived(`${formatNumber(committedFloor * 100, numberFormat, { si: false })}%`);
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

	const wideBox = $derived(frame(chartWidth(wideWidth, chart.width_px), chart.height_px, CLUSTER_MARGIN));
	const halfDefaultWidth = $derived(Math.max(280, Math.floor((chart.width_px - 24) / 2)));
	const leftBox = $derived(frame(chartWidth(leftWidth, halfDefaultWidth), Math.round(chart.height_px * 0.88), CLUSTER_MARGIN));
	const rightBox = $derived(frame(chartWidth(rightWidth, halfDefaultWidth), Math.round(chart.height_px * 0.88), CLUSTER_MARGIN));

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

	function findSlotIndex(target: StoryClusterSelection | null): number | null {
		if (target === null) return null;
		if (target.item !== null) {
			const exact = view.slots.findIndex((slot) => slot.key === target.item!.key);
			if (exact >= 0) return exact;
		}
		const byDay = view.slots.findLastIndex((slot) => slot.day === target.day);
		return byDay >= 0 ? byDay : null;
	}

	const activeSelection = $derived.by<StoryClusterSelection | null>(() => {
		const chosen = daySelection.active;
		if (chosen !== null) {
			const matched =
				chosen.item !== null
					? view.items.find((it) => it.key === chosen.item!.key) ??
						view.items.findLast((it) => it.day === chosen.day) ??
						null
					: view.items.findLast((it) => it.day === chosen.day) ?? null;
			return { day: chosen.day, item: matched };
		}
		const newest = view.items.at(-1) ?? null;
		return newest === null ? null : { day: newest.day, item: newest };
	});
	const hoveredSlotIndex = $derived(findSlotIndex(daySelection.hovered));
	const pinnedSlotIndex = $derived(daySelection.isPinned ? findSlotIndex(daySelection.pinned) : null);

	function handleInspect(column: number | null) {
		if (column === null) {
			daySelection.hover(null);
			return;
		}
		const slot = view.slots[column];
		if (!slot) return;
		daySelection.hover({ day: slot.day, item: slot.item });
	}

	function handlePick(column: number) {
		const slot = view.slots[column];
		if (!slot) return;
		daySelection.pin({ day: slot.day, item: slot.item });
	}

	function handleJudgeInspect(column: number | null) {
		if (column === null) {
			daySelection.hover(null);
			return;
		}
		const day = dates[column];
		if (!day) return;
		daySelection.hover({ day, item: null });
	}

	function handleJudgePick(column: number) {
		const day = dates[column];
		if (!day) return;
		daySelection.pin({ day, item: null });
	}

	function handleClear() {
		daySelection.clear();
	}

	function selectTab(next: string) {
		const resolved = resolveStoryClusterTab(next);
		if (resolved !== activeTab && (resolved === 'purity' || activeTab === 'purity')) {
			daySelection.clear();
		}
		activeTab = resolved;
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
	const grainTitle = $derived.by(() => {
		if (activeTab === 'purity') return 'Nightly Judge runs once per UTC edition.';
		if (!view.hasPerRunEvidence) {
			return 'Only daily settled snapshots are recorded in this window; per-run view activates when a day records multiple revisions.';
		}
		if (view.autoCollapsed) return 'Collapsed to daily grain to fit this window width.';
		return null;
	});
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
			numberFormat
		})
	);
	const outletMix = $derived(buildOutletMixParts(view, activeSelection?.item ?? null, numberFormat));
	const continuitySkips = $derived(buildContinuitySkipsParts(view, activeSelection?.item ?? null, numberFormat));

	// Tab 2: Cohesion & Separation
	const cohesionCorridor = $derived(
		activeTab === 'geometry'
			? buildCohesionCorridorChart({
					calendar: dates,
					view,
					lostDays: lost,
					frame: wideBox,
					density: chart.tick_density,
					numberFormat,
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
					numberFormat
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
					label: 'Within-to-between scatter',
					token: '--chart-measure',
					readValue: (r) => (r.davies_bouldin_index === null ? null : r.davies_bouldin_index * 100),
					nullReason: 'Fewer than 2 groups',
					minimumCeiling: 160,
					valueFormat: (v) => `${formatNumber(v, numberFormat, { si: false })}%`,
					readoutFormat: (v) => `${v.toFixed(1)}%`,
					rules: [{ at: 150, label: 'Scatter ceiling (150%)' }]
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
					label: 'Between-to-within variance',
					token: '--chart-measure',
					readValue: (r) => r.calinski_harabasz_index,
					nullReason: 'Fewer than 2 groups',
					digits: 1,
					readoutFormat: (v) => `${v.toFixed(1)}x`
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
					label: 'Median summary length',
					token: '--chart-measure',
					readValue: (r) => r.grouped_median_summary_words,
					nullReason: 'No multi-article groups',
					integerTicks: true,
					valueFormat: (v) => formatNumber(Math.round(v), numberFormat, { exact: true }),
					readoutFormat: (v) => `${count(Math.round(v))} words`
				})
			: null
	);
	const latestCohesionRow = $derived(readings.findLast((r) => r.grouped_centroid_mean_cosine !== null) ?? null);

	// Tab 3: Crowding & Guardrails
	const hubnessChart = $derived(
		activeTab === 'guardrails'
			? buildSingleGeometryTrend({
					calendar: dates,
					view,
					lostDays: lost,
					frame: wideBox,
					density: chart.tick_density,
					numberFormat,
					label: 'Neighbor crowding',
					token: '--chart-measure',
					readValue: (r) => r.hubness_skewness_k10,
					nullReason: 'Fewer than 12 articles',
					minimumCeiling: 3.2,
					includeEmptyRuleNote: true,
					rules: [
						{ at: 1.5, label: 'Neighbor crowding watch (1.5)' },
						{ at: 3.0, label: 'Crowding ceiling (3.0)' }
					]
				})
			: null
	);
	const acceptedMerges = $derived(
		activeTab === 'guardrails' ? buildAcceptedMergesParts(view, activeSelection?.item ?? null, numberFormat) : null
	);
	const guardVetoes = $derived(
		activeTab === 'guardrails' ? buildGuardVetoesParts(view, activeSelection?.item ?? null, numberFormat) : null
	);
	const stage2Outcomes = $derived(
		activeTab === 'guardrails'
			? buildStage2OutcomesChart({
					calendar: dates,
					view,
					lostDays: lost,
					frame: wideBox,
					density: chart.tick_density,
					numberFormat
				})
			: null
	);
	const latestHubnessRow = $derived(readings.findLast((r) => r.hubness_skewness_k10 !== null) ?? null);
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
	const newestJudgeReading = $derived(judgeReadings.at(-1) ?? null);
	const latestStratifiedJudge = $derived(
		judgeReadings.findLast((r) => r.estimatedFalseMergeRate !== null || r.estimatedMissedMergeRate !== null) ?? null
	);
	const latestScoredJudge = $derived(
		judgeReadings.findLast((r) => r.sampleF05 !== null) ?? null
	);
	const activeJudgeDay = $derived(daySelection.active?.day ?? newestJudgeReading?.date ?? null);
	const activeJudgeReading = $derived(
		activeJudgeDay === null ? null : judgeReadings.find((r) => r.date === activeJudgeDay) ?? null
	);
	const hoveredJudgeIndex = $derived.by(() => {
		if (daySelection.hovered === null) return null;
		const idx = dates.indexOf(daySelection.hovered.day);
		return idx >= 0 ? idx : null;
	});
	const pinnedJudgeIndex = $derived.by(() => {
		if (!daySelection.isPinned || daySelection.pinned === null) return null;
		const idx = dates.indexOf(daySelection.pinned.day);
		return idx >= 0 ? idx : null;
	});
	const judgeCharts = $derived(
		activeTab === 'purity'
			? buildJudgePurityCharts({
					calendar: dates,
					readings: judgeReadings,
					activeDate: activeJudgeDay,
					frame: wideBox,
					density: chart.tick_density,
					numberFormat
				})
			: null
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
			'No nightly similarity judge run was recorded inside this UTC window.'
		);
	});
	const preStratifiedJudgeNote = $derived(
		newestJudgeReading !== null
			? `Stratified false-merge, missed-merge, and decision-stratum counts were not recorded through ${longDate(newestJudgeReading.date)} UTC; earlier Judge runs used cosine-slice sampling.`
			: 'Stratified false-merge, missed-merge, and decision-stratum counts start with the stratified Judge draw.'
	);

	// Tab 5: Lifecycle & Runtime
	const stageLatency = $derived(
		activeTab === 'runtime'
			? buildStageLatencyChart({
					calendar: dates,
					view,
					lostDays: lost,
					frame: wideBox,
					density: chart.tick_density,
					numberFormat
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
					numberFormat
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
					numberFormat
				})
			: null
	);

	const coverageSummaryReady = $derived(
		range !== null && answer !== 'pending' && (answer.state === 'ok' || answer.state === 'quiet')
	);
	const toolbarReady = $derived(
		activeTab === 'purity'
			? judgePurityAnswer !== null && judgePurityAnswer !== 'pending' && judgeReadings.length > 0
			: panelReady
	);
	const toolbarPinDay = $derived(
		daySelection.isPinned
			? (activeTab === 'purity' ? daySelection.pinned?.day ?? null : activeSelection?.day ?? null)
			: null
	);
	const toolbarHeading = $derived(
		activeTab === 'purity'
			? formatJudgeSelectionHeading(activeJudgeReading, daySelection.active?.day ?? null)
			: formatClusterSelectionHeading(activeSelection?.item ?? null, daySelection.active?.day ?? null)
	);
</script>

<div class="cluster-workbench" use:observeWidth={(width) => (wideWidth = width)}>
	<p>Related articles share one card in the digest. Every article stays published and shareable.</p>

	{#if coverageSummaryReady && range !== null}
		<p data-grouping-coverage>{count(readings.length)} of {count(range.asked)} {range.asked === 1 ? 'date' : 'dates'} with observations
			({utcSpan({ start: range.from, end: range.to })}).
			{#if last !== undefined}
				{count(totals.assessed)} of {count(totals.published)} published articles assessed {readings.length === 1 ? 'on that date' : 'on those dates'}.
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

	{#if toolbarReady}
		<div class="cluster-toolbar">
			<div class="cluster-selection-slot" data-steady-slot use:lockReadoutHeight>
				{#if toolbarPinDay !== null}
					<PinChip label={`${shortDate(toolbarPinDay)} UTC`} onClear={handleClear} />
				{/if}
				<span class="selection-heading">{toolbarHeading}</span>
				{#if activeTab === 'purity'}
					<span class="grain-note">Nightly Judge grain</span>
				{:else if !view.hasPerRunEvidence && readings.length > 0}
					<span class="grain-note">Daily settled record</span>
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
					title={grainTitle}
					disabled={grainDisabled}
					onChange={selectGrain}
				/>
			</div>
		</div>
	{/if}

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
				<p data-comparison="Daily grouped articles against largest story group">Article counts: solid for all story groups, dotted for the largest group.</p>
			{/if}
			{#if 'changes' in coverageVolume.rule && coverageVolume.rule.changes.length && coverageVolume.geometry !== null}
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
					inspected={hoveredSlotIndex}
					picked={pinnedSlotIndex}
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
						<h4>Outlet corroboration</h4>
						<p class="subpanel-note">Multi-outlet vs single-outlet story groups.</p>
						<PartsOfOne
							geometry={outletMix.geometry}
							readout={outletMix.readout}
							activeIndex={outletMix.activeIndex}
							empty={view.hasUpgradedRollups
								? emptyState('quiet', 'No multi-article groups formed on the recorded dates.')
								: emptyState('quiet', `Outlet coverage mix was not recorded ${onDatesPhrase}. Earlier records kept article and group totals only.`)}
							name="cluster-outlet-mix"
							label="Multi-outlet and single-outlet story groups"
							width={leftBox.width}
							height={leftBox.height}
							readoutMaxShare={chart.readout_max_share}
							separateSegments
						>
							{#snippet rowTotal(index)}
								{@const total = outletMix.totals[index] ?? 0}
								{count(total)} {total === 1 ? 'group' : 'groups'}
							{/snippet}
						</PartsOfOne>
					</div>
					<div class="subpanel" use:observeWidth={(w) => (rightWidth = w)}>
						<h4>36-hour continuity and admission</h4>
						<p class="subpanel-note">Articles linked to an earlier edition inside 36 hours alongside skipped articles.</p>
						<PartsOfOne
							geometry={continuitySkips.geometry}
							readout={continuitySkips.readout}
							activeIndex={continuitySkips.activeIndex}
							hint=""
							empty={view.hasUpgradedRollups
								? emptyState('quiet', 'Zero 36-hour earlier links or skipped articles on the recorded dates.')
								: emptyState('quiet', `Earlier-edition links and skip reasons were not recorded ${onDatesPhrase}.`)}
							name="cluster-continuity-skips"
							label="Articles linked to earlier 36h editions and skipped articles by reason"
							width={rightBox.width}
							height={rightBox.height}
							readoutMaxShare={chart.readout_max_share}
							separateSegments
						>
							{#snippet rowTotal(index)}
								{@const total = continuitySkips.totals[index] ?? 0}
								{count(total)} {total === 1 ? 'article' : 'articles'}
							{/snippet}
						</PartsOfOne>
					</div>
				</div>
			{/if}

		{:else if activeTab === 'geometry'}
			{#if panelReady}
				{#if latestCohesionRow !== null && latestCohesionRow.grouped_centroid_mean_cosine !== null}
					<p data-lede>Mean group tightness {(latestCohesionRow.grouped_centroid_mean_cosine * 100).toFixed(1)}% on {longDate(latestCohesionRow.date)} UTC ({floorPctLabel} merge floor).</p>
				{:else if view.hasUpgradedRollups}
					<p data-lede>No multi-article groups formed on the upgraded dates in this window.</p>
				{:else}
					<p data-lede>Group tightness and separation figures start with the clustering telemetry update.</p>
				{/if}
				<p data-comparison="Group-centre tightness corridor against the configured merge floor">Solid mean and 10th-percentile group tightness, dotted weakest group against the {floorPctLabel} merge floor.</p>
				{#if !view.hasUpgradedRollups && range !== null}
					<p data-record-note>{count(readings.length)} recorded {readings.length === 1 ? 'date' : 'dates'} in {nameSpan(range.asked)} ({utcSpan({ start: range.from, end: range.to })}) come from the earlier grouping record, before tightness, guardrail, and runtime figures were added.</p>
				{:else if view.legacyOnlyCount > 0 && view.firstUpgradedDate !== null}
					<p data-record-note>Tightness and separation figures started on {longDate(view.firstUpgradedDate)} UTC. Earlier in this window, {count(view.legacyOnlyCount)} recorded {view.legacyOnlyCount === 1 ? 'day' : 'days'} kept group counts only.</p>
				{/if}
			{/if}

			<div class="band">
				<DateSeries
					geometry={cohesionCorridor?.geometry ?? null}
					readout={cohesionCorridor?.readout ?? null}
					empty={!panelReady
						? baseEmpty
						: view.hasUpgradedRollups
							? emptyState('quiet', 'No multi-article groups formed to measure group tightness.')
							: emptyState('quiet', 'Group tightness was not recorded before the clustering telemetry update.')}
					name="cluster-cohesion-corridor"
					label="Mean, 10th-percentile, and weakest group tightness by UTC date"
					width={wideBox.width}
					height={wideBox.height}
					readoutMaxShare={chart.readout_max_share}
					inspected={hoveredSlotIndex}
					picked={pinnedSlotIndex}
					onInspect={handleInspect}
					onPick={handlePick}
					onClear={handleClear}
				/>
			</div>

			{#if panelReady}
				<div class="band band-two">
					<div class="subpanel" use:observeWidth={(w) => (leftWidth = w)}>
						<h4>Group separation and density, %</h4>
						<p class="subpanel-note">Grouped separation (25% target), all-article separation, and density separation (15% target); higher is better.</p>
						<DateSeries
							geometry={silhouetteDbcv?.geometry ?? null}
							readout={silhouetteDbcv?.readout ?? null}
							hint=""
							empty={view.hasUpgradedRollups
								? emptyState('quiet', 'Group separation and density require at least two multi-article groups.')
								: emptyState('quiet', `Group separation and density were not recorded ${onDatesPhrase}.`)}
							name="cluster-silhouette-dbcv"
							label="Grouped separation, all-article separation, and density separation by UTC date"
							width={leftBox.width}
							height={leftBox.height}
							readoutMaxShare={chart.readout_max_share}
							inspected={hoveredSlotIndex}
							picked={pinnedSlotIndex}
							onInspect={handleInspect}
							onPick={handlePick}
							onClear={handleClear}
						/>
					</div>
					<div class="subpanel" use:observeWidth={(w) => (rightWidth = w)}>
						<h4>Within-to-between scatter, %</h4>
						<p class="subpanel-note">Within-group scatter relative to between-group distance (150% ceiling; lower is better).</p>
						<DateSeries
							geometry={daviesBouldin?.geometry ?? null}
							readout={daviesBouldin?.readout ?? null}
							hint=""
							empty={view.hasUpgradedRollups
								? emptyState('quiet', 'Within-to-between scatter requires at least two multi-article groups.')
								: emptyState('quiet', `Cluster scatter ratio was not recorded ${onDatesPhrase}.`)}
							name="cluster-davies-bouldin"
							label="Within-to-between cluster scatter percentage by UTC date"
							width={rightBox.width}
							height={rightBox.height}
							readoutMaxShare={chart.readout_max_share}
							inspected={hoveredSlotIndex}
							picked={pinnedSlotIndex}
							onInspect={handleInspect}
							onPick={handlePick}
							onClear={handleClear}
						/>
					</div>
				</div>
				<div class="band band-two">
					<div class="subpanel">
						<h4>Between-to-within variance ratio</h4>
						<p class="subpanel-note">Between-group to within-group variance across assessed articles (higher is better).</p>
						<DateSeries
							geometry={calinskiHarabasz?.geometry ?? null}
							readout={calinskiHarabasz?.readout ?? null}
							hint=""
							empty={view.hasUpgradedRollups
								? emptyState('quiet', 'Between-to-within variance requires at least two groups.')
								: emptyState('quiet', `Between-to-within variance was not recorded ${onDatesPhrase}.`)}
							name="cluster-calinski-harabasz"
							label="Between-to-within variance ratio by UTC date"
							width={leftBox.width}
							height={leftBox.height}
							readoutMaxShare={chart.readout_max_share}
							inspected={hoveredSlotIndex}
							picked={pinnedSlotIndex}
							onInspect={handleInspect}
							onPick={handlePick}
							onClear={handleClear}
						/>
					</div>
					<div class="subpanel">
						<h4>Grouped median summary length, words</h4>
						<p class="subpanel-note">Median word count across multi-article story groups on each UTC observation.</p>
						<DateSeries
							geometry={summaryWords?.geometry ?? null}
							readout={summaryWords?.readout ?? null}
							hint=""
							empty={view.hasUpgradedRollups
								? emptyState('quiet', 'No multi-article groups formed to measure summary words.')
								: emptyState('quiet', `Grouped summary lengths were not recorded ${onDatesPhrase}.`)}
							name="cluster-summary-words"
							label="Median summary word count across multi-article groups by UTC date"
							width={rightBox.width}
							height={rightBox.height}
							readoutMaxShare={chart.readout_max_share}
							inspected={hoveredSlotIndex}
							picked={pinnedSlotIndex}
							onInspect={handleInspect}
							onPick={handlePick}
							onClear={handleClear}
						/>
					</div>
				</div>
			{/if}

		{:else if activeTab === 'guardrails'}
			{#if panelReady}
				{#if latestHubnessRow !== null && latestHubnessRow.hubness_skewness_k10 !== null}
					<p data-lede>Neighbor crowding {latestHubnessRow.hubness_skewness_k10.toFixed(2)} on {longDate(latestHubnessRow.date)} UTC ({count(totalGuardVetoes)} candidate {totalGuardVetoes === 1 ? 'pair' : 'pairs'} vetoed in window).</p>
				{:else if view.hasUpgradedRollups}
					<p data-lede>{count(totalGuardVetoes)} candidate {totalGuardVetoes === 1 ? 'pair' : 'pairs'} vetoed by event-compatibility guards in this window.</p>
				{:else}
					<p data-lede>Neighbor crowding, guardrail vetoes, and Stage-2 outcomes start with the clustering telemetry update.</p>
				{/if}
				<p data-comparison="Neighbor crowding skew against the 1.5 crowding watch and 3.0 ceiling">10-nearest-neighbor crowding skew against the 1.5 watch line and 3.0 crowding ceiling.</p>
				{#if !view.hasUpgradedRollups && range !== null}
					<p data-record-note>{count(readings.length)} recorded {readings.length === 1 ? 'date' : 'dates'} in {nameSpan(range.asked)} ({utcSpan({ start: range.from, end: range.to })}) come from the earlier grouping record, before crowding, guardrail, and runtime figures were added.</p>
				{:else if view.legacyOnlyCount > 0 && view.firstUpgradedDate !== null}
					<p data-record-note>Neighbor crowding and guardrail figures started on {longDate(view.firstUpgradedDate)} UTC. Earlier in this window, {count(view.legacyOnlyCount)} recorded {view.legacyOnlyCount === 1 ? 'day' : 'days'} kept group counts only.</p>
				{/if}
			{/if}

			<div class="band">
				<DateSeries
					geometry={hubnessChart?.geometry ?? null}
					readout={hubnessChart?.readout ?? null}
					empty={!panelReady
						? baseEmpty
						: view.hasUpgradedRollups
							? emptyState('quiet', 'Neighbor crowding requires at least 12 assessed articles in the window.')
							: emptyState('quiet', 'Neighbor crowding was not recorded before the clustering telemetry update.')}
					name="cluster-hubness"
					label="Neighbor crowding skewness by UTC date"
					width={wideBox.width}
					height={wideBox.height}
					readoutMaxShare={chart.readout_max_share}
					inspected={hoveredSlotIndex}
					picked={pinnedSlotIndex}
					onInspect={handleInspect}
					onPick={handlePick}
					onClear={handleClear}
				/>
			</div>

			{#if panelReady}
				<div class="band band-two">
					<div class="subpanel" use:observeWidth={(w) => (leftWidth = w)}>
						<h4>Stage-1 merges accepted</h4>
						<p class="subpanel-note">Accepted group joins by Stage-1 matching rule.</p>
						<PartsOfOne
							geometry={acceptedMerges?.geometry ?? null}
							readout={acceptedMerges?.readout ?? null}
							activeIndex={acceptedMerges?.activeIndex ?? 0}
							empty={view.hasUpgradedRollups
								? emptyState('quiet', `Zero Stage-1 merges were accepted ${onDatesPhrase}.`)
								: emptyState('quiet', `Accepted merge triggers were not recorded ${onDatesPhrase}.`)}
							name="cluster-accepted-merges"
							label="Stage-1 accepted merges by matching rule"
							width={leftBox.width}
							height={leftBox.height}
							readoutMaxShare={chart.readout_max_share}
							separateSegments
						>
							{#snippet rowTotal(index)}
								{@const total = acceptedMerges?.totals[index] ?? 0}
								{count(total)} {total === 1 ? 'merge' : 'merges'} accepted
							{/snippet}
						</PartsOfOne>
					</div>
					<div class="subpanel" use:observeWidth={(w) => (rightWidth = w)}>
						<h4>Candidate pairs vetoed</h4>
						<p class="subpanel-note">Candidate article pairs blocked by event-compatibility guards.</p>
						<PartsOfOne
							geometry={guardVetoes?.geometry ?? null}
							readout={guardVetoes?.readout ?? null}
							activeIndex={guardVetoes?.activeIndex ?? 0}
							hint=""
							empty={view.hasUpgradedRollups
								? emptyState('quiet', `Zero candidate pairs were vetoed ${onDatesPhrase}.`)
								: emptyState('quiet', `Guardrail pair vetoes were not recorded ${onDatesPhrase}.`)}
							name="cluster-guard-vetoes"
							label="Candidate story pairs vetoed by compatibility guard"
							width={rightBox.width}
							height={rightBox.height}
							readoutMaxShare={chart.readout_max_share}
							separateSegments
						>
							{#snippet rowTotal(index)}
								{@const total = guardVetoes?.totals[index] ?? 0}
								{count(total)} {total === 1 ? 'pair' : 'pairs'} vetoed
							{/snippet}
						</PartsOfOne>
					</div>
				</div>

				<div class="band">
					<h4>Stage-2 event verification outcomes</h4>
					<p class="subpanel-note">
						{stage2Outcomes?.deferredOnly
							? 'Grey-zone candidate joins scanned while live Stage-2 verification was deferred.'
							: 'Grey-zone candidate joins verified as same event, rejected as different event, or deferred.'}
					</p>
					<DateSeries
						geometry={stage2Outcomes?.geometry ?? null}
						readout={stage2Outcomes?.readout ?? null}
						hint=""
						empty={view.hasUpgradedRollups
							? emptyState('quiet', 'Stage-2 event verification was not active in this window.')
							: emptyState('quiet', `Stage-2 event verification counts were not recorded ${onDatesPhrase}.`)}
						name="cluster-stage2-outcomes"
						label="Stage-2 event verification outcomes by UTC date"
						width={wideBox.width}
						height={Math.round(chart.height_px * 0.88)}
						readoutMaxShare={chart.readout_max_share}
						inspected={hoveredSlotIndex}
						picked={pinnedSlotIndex}
						onInspect={handleInspect}
						onPick={handlePick}
						onClear={handleClear}
					/>
				</div>
			{/if}

		{:else if activeTab === 'purity'}
			{#if judgePurityAnswer !== null && judgePurityAnswer !== 'pending' && newestJudgeReading !== null}
				{#if latestStratifiedJudge !== null && latestStratifiedJudge.estimatedFalseMergeRate !== null}
					<p data-lede>Estimated false-merge rate {(latestStratifiedJudge.estimatedFalseMergeRate * 100).toFixed(1)}% on {longDate(latestStratifiedJudge.date)} UTC (5.0% ceiling).</p>
					<p data-comparison="Estimated false-merge and missed-merge rates against the 5% error ceiling">Inverse-probability-weighted merge error rates (lower is better) against the 5% target ceiling.</p>
				{:else if latestScoredJudge !== null && latestScoredJudge.sampleF05 !== null}
					<p data-lede>
						Judge precision-weighted score {(latestScoredJudge.sampleF05 * 100).toFixed(1)}% on {longDate(latestScoredJudge.date)} UTC{#if latestScoredJudge.samplePrecision !== null && latestScoredJudge.sampleRecall !== null}
							{' '}(precision {(latestScoredJudge.samplePrecision * 100).toFixed(1)}%, recall {(latestScoredJudge.sampleRecall * 100).toFixed(1)}%){/if}.
					</p>
					<p data-comparison="Judge sample precision and recall against precision-weighted score">Evaluated-night Judge precision, recall, and precision-weighted score across judged editions.</p>
				{:else}
					<p data-lede>Latest nightly Judge check: {longDate(newestJudgeReading.date)} UTC ({count(judgeReadings.length)} {judgeReadings.length === 1 ? 'night' : 'nights'} in window).</p>
				{/if}
			{/if}

			{#if judgePurityAnswer === null || judgePurityAnswer === 'pending' || judgeReadings.length === 0}
				<div class="band">
					<DateSeries
						geometry={null}
						readout={null}
						empty={purityEmpty}
						name="cluster-judge-error-rates"
						label="Estimated false-merge and missed-merge rates by UTC digest date"
						width={wideBox.width}
						height={wideBox.height}
						readoutMaxShare={chart.readout_max_share}
					/>
				</div>
			{:else if judgeCharts?.errorGeometry !== null || judgeCharts?.strataGeometry !== null}
				<div class="band">
					<DateSeries
						geometry={judgeCharts?.errorGeometry ?? null}
						readout={judgeCharts?.errorReadout ?? null}
						empty={emptyState('quiet', preStratifiedJudgeNote)}
						name="cluster-judge-error-rates"
						label="Estimated false-merge and missed-merge rates by UTC digest date"
						width={wideBox.width}
						height={wideBox.height}
						readoutMaxShare={chart.readout_max_share}
						inspected={hoveredJudgeIndex}
						picked={pinnedJudgeIndex}
						onInspect={handleJudgeInspect}
						onPick={handleJudgePick}
						onClear={handleClear}
					/>
				</div>

				{#if judgeCharts?.sampleGeometry !== null}
					<div class="band">
						<h4>Judge precision, recall, and precision-weighted score, %</h4>
						<p class="subpanel-note">Hard-decision Judge precision, recall, and precision-weighted score across evaluated nights.</p>
						<DateSeries
							geometry={judgeCharts?.sampleGeometry ?? null}
							readout={judgeCharts?.sampleReadout ?? null}
							hint=""
							empty={emptyState('quiet', 'No measured Judge sample scores were filed in this window.')}
							name="cluster-judge-sample-scores"
							label="Judge precision, recall, and precision-weighted score by UTC digest date"
							width={wideBox.width}
							height={Math.round(chart.height_px * 0.88)}
							readoutMaxShare={chart.readout_max_share}
							inspected={hoveredJudgeIndex}
							picked={pinnedJudgeIndex}
							onInspect={handleJudgeInspect}
							onPick={handleJudgePick}
							onClear={handleClear}
						/>
					</div>
				{/if}

				<div class="band">
					<h4>Decision-stratum Judge verdicts{judgeCharts?.strataDate ? ` (${longDate(judgeCharts.strataDate)} UTC)` : ''}</h4>
					<p class="subpanel-note">Agreed Judge verdicts by decision stratum. Merged strata measure merge precision; held-apart strata flag missed merges.</p>
					<PartsOfOne
						geometry={judgeCharts?.strataGeometry ?? null}
						readout={judgeCharts?.strataReadout ?? null}
						empty={emptyState('quiet', preStratifiedJudgeNote)}
						name="cluster-strata-outcomes"
						label="Nightly similarity judge verdicts by cluster decision stratum"
						width={wideBox.width}
						height={leftBox.height}
						readoutMaxShare={chart.readout_max_share}
						separateSegments
					>
						{#snippet rowTotal(index)}
							{@const entry = judgeCharts?.strataRows[index]}
							{#if entry}
								{entry.estimatedYesRate !== null && entry.completedCount >= 5
									? `${(entry.estimatedYesRate * 100).toFixed(0)}% same event (${count(entry.completedCount)}/${count(entry.eligibleCount)})`
									: `${count(entry.completedCount)}/${count(entry.eligibleCount)} pairs`}
							{/if}
						{/snippet}
					</PartsOfOne>
				</div>
			{:else}
				{#if judgeCharts?.sampleGeometry !== null}
					<div class="band">
						<h4>Judge precision, recall, and precision-weighted score, %</h4>
						<p class="subpanel-note">Hard-decision Judge precision, recall, and precision-weighted score on evaluated nights in this window.</p>
						<DateSeries
							geometry={judgeCharts?.sampleGeometry ?? null}
							readout={judgeCharts?.sampleReadout ?? null}
							empty={emptyState('quiet', 'No measured Judge sample scores were filed in this window.')}
							name="cluster-judge-sample-scores"
							label="Judge precision, recall, and precision-weighted score by UTC digest date"
							width={wideBox.width}
							height={wideBox.height}
							readoutMaxShare={chart.readout_max_share}
							inspected={hoveredJudgeIndex}
							picked={pinnedJudgeIndex}
							onInspect={handleJudgeInspect}
							onPick={handleJudgePick}
							onClear={handleClear}
						/>
					</div>
				{/if}
				<div class="band">
					<h4>Stratified error rates and decision-stratum verdicts</h4>
					<EmptyState
						drawing={emptyState('quiet', preStratifiedJudgeNote)}
						width={wideBox.width}
						height={Math.round(chart.height_px * 0.72)}
						name="cluster-judge-stratified-pending"
						label="Stratified merge error rates and decision-stratum verdicts"
					/>
				</div>
			{/if}

		{:else if activeTab === 'runtime'}
			{#if panelReady}
				{#if stageLatency !== null && stageLatency.peakSeconds !== null}
					<p data-lede>
						Peak clustering run {stageLatency.peakSeconds.toFixed(2)} s{#if stageLatency.peakDate !== null}
							{' '}on {longDate(stageLatency.peakDate)} UTC{/if}
						({(stageLatency.budgetSharePct ?? 0).toFixed(1)}% of the 15 min retry budget).
					</p>
				{:else}
					<p data-lede>Stage durations, vector cache reuse, and 36-hour ID lifecycle start with the clustering telemetry update.</p>
				{/if}
				<p data-comparison="Clustering stage durations against the 45-second Stage-2 gate and 15-minute retry budget">Stacked stage durations per run (policy limits: 45 s Stage-2 gate, 15 min conflict-retry budget; guide lines appear above 10 s).</p>
				{#if !view.hasUpgradedRollups && range !== null}
					<p data-record-note>{count(readings.length)} recorded {readings.length === 1 ? 'date' : 'dates'} in {nameSpan(range.asked)} ({utcSpan({ start: range.from, end: range.to })}) come from the earlier grouping record, before tightness, guardrail, and runtime figures were added.</p>
				{:else if view.legacyOnlyCount > 0 && view.firstUpgradedDate !== null}
					<p data-record-note>Lifecycle and runtime figures started on {longDate(view.firstUpgradedDate)} UTC. Earlier in this window, {count(view.legacyOnlyCount)} recorded {view.legacyOnlyCount === 1 ? 'day' : 'days'} kept group counts only.</p>
				{/if}
			{/if}

			<div class="band">
				<h4>Stage durations, seconds</h4>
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
					inspected={hoveredSlotIndex}
					picked={pinnedSlotIndex}
					onInspect={handleInspect}
					onPick={handlePick}
					onClear={handleClear}
				/>
			</div>

			{#if panelReady}
				<div class="band band-two">
					<div class="subpanel" use:observeWidth={(w) => (leftWidth = w)}>
						<h4>Cached vectors vs fresh encodings</h4>
						<p class="subpanel-note">Content-addressed cached vectors reused across retries vs fresh encoder passes.</p>
						<DateSeries
							geometry={vectorCache?.geometry ?? null}
							readout={vectorCache?.readout ?? null}
							hint=""
							empty={emptyState('quiet', `Vector cache hits were not recorded ${onDatesPhrase}.`)}
							name="cluster-vector-cache"
							label="Cached story vectors vs fresh encodings by UTC date"
							width={leftBox.width}
							height={leftBox.height}
							readoutMaxShare={chart.readout_max_share}
							inspected={hoveredSlotIndex}
							picked={pinnedSlotIndex}
							onInspect={handleInspect}
							onPick={handlePick}
							onClear={handleClear}
						/>
					</div>
					<div class="subpanel" use:observeWidth={(w) => (rightWidth = w)}>
						<h4>36-hour group ID lifecycle</h4>
						<p class="subpanel-note">Active story group IDs alongside groups merged into a stronger group and 36-hour expiries.</p>
						<DateSeries
							geometry={uuidLifecycle?.geometry ?? null}
							readout={uuidLifecycle?.readout ?? null}
							hint=""
							empty={emptyState('quiet', `Active, merged, and expired group counts were not recorded ${onDatesPhrase}.`)}
							name="cluster-uuid-lifecycle"
							label="Active, merged, and expired story group IDs by UTC date"
							width={rightBox.width}
							height={rightBox.height}
							readoutMaxShare={chart.readout_max_share}
							inspected={hoveredSlotIndex}
							picked={pinnedSlotIndex}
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

	.cluster-workbench p {
		margin: 0;
		max-inline-size: 75ch;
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

	.cluster-selection-slot {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-1) var(--space-2);
		min-block-size: 1.85rem;
		block-size: auto;
		min-inline-size: 0;
		white-space: normal;
		overflow: visible;
		font-size: var(--text-xs);
		line-height: var(--leading-sm);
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
		font-weight: 500;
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
