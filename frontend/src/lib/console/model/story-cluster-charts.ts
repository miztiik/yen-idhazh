/** Build synchronized run/day projections, geometry, and readouts across the 5 StoryClusters tabs. */
import { dateSeries, type SeriesGeometry, type SeriesInput, type SeriesPoint } from '../../charts/d3/dateSeries';
import type { ModelRule } from '../../charts/d3/model-rule';
import { partsOfOne, type PartsGeometry } from '../../charts/d3/partsOfOne';
import type { Frame } from '../../charts/frame';
import { factsOf, readoutOf, type Readout, type ReadoutFacts } from '../../charts/readout';
import type { ChartToken } from '../../charts/theme';
import type { Row } from '../../data/ledger';
import { isDay } from '../../data/slice-shapes';
import { clockUtc, longDate, shortDate } from '../../format';
import { formatNumber, type NumberFormatConfig } from '../../number-format';
import { projectRunDaySeries, type RunDayGrain, type RunDaySeries } from '../project-run-day-series';
import { compareRuns } from '../queries/shared';
import { groupedArticles, type GroupingReading } from './story-grouping';

export const SETUP_CHANGE_WORDS = 'First recorded day with a different grouping setup';
export const JUDGE_CHANGE_WORDS = 'First recorded night with a different judge model';
const NARROW_WINDOW_MAX_DAYS = 14;
const NARROW_MIN_BAR_SLOT_PX = 2;
const RETRY_BUDGET_SECONDS = 900;
const STAGE2_GATE_SECONDS = 45;

export interface StoryClusterPlotItem {
	readonly kind: RunDayGrain;
	readonly key: string;
	readonly day: string;
	readonly indexInDay: number;
	readonly runsInDay: number;
	readonly reading: GroupingReading;
	readonly peakLatencyReading: GroupingReading;
	readonly dayTotalLatencyMs: number | null;
	readonly dayCacheHits: number | null;
	readonly dayCacheMisses: number | null;
	readonly runs: readonly GroupingReading[];
}

export interface StoryClusterSelection {
	readonly day: string;
	readonly item: StoryClusterPlotItem | null;
}

export interface StoryClusterRunDayView extends RunDaySeries<GroupingReading, StoryClusterPlotItem> {
	readonly settledDays: readonly GroupingReading[];
	readonly bySettledDay: ReadonlyMap<string, GroupingReading>;
	readonly hasPerRunEvidence: boolean;
	readonly hasUpgradedRollups: boolean;
	readonly legacyOnlyCount: number;
	readonly firstUpgradedDate: string | null;
}

export interface DecisionStratumSummary {
	readonly stratum: string;
	readonly label: string;
	readonly isMergeStratum: boolean;
	readonly eligibleCount: number;
	readonly sampledCount: number;
	readonly completedCount: number;
	readonly agreedCount: number;
	readonly yes: number;
	readonly no: number;
	readonly other: number;
	readonly estimatedYesRate: number | null;
}

export interface JudgePurityReading {
	readonly date: string;
	readonly runId: string;
	readonly attempt: number;
	readonly judgeModel: string | null;
	readonly sampleStatus: string | null;
	readonly samplePrecision: number | null;
	readonly sampleRecall: number | null;
	readonly sampleF05: number | null;
	readonly estimatedFalseMergeRate: number | null;
	readonly estimatedMissedMergeRate: number | null;
	readonly strata: readonly DecisionStratumSummary[] | null;
}

const STRATUM_META: Readonly<Record<string, { label: string; isMergeStratum: boolean }>> = {
	accepted_merge: { label: 'Accepted merges', isMergeStratum: true },
	title_relaxed_merge: { label: 'Relaxed-title merges', isMergeStratum: true },
	headline_override: { label: 'Headline overrides', isMergeStratum: true },
	same_outlet_fold: { label: 'Same-outlet folds', isMergeStratum: true },
	anchor_vetoed: { label: 'Anchor-vetoed pairs', isMergeStratum: false },
	near_floor_rejected: { label: 'Near-floor rejected', isMergeStratum: false },
	grey_zone_candidate: { label: 'Grey-zone candidates', isMergeStratum: false },
	random_noncandidate: { label: 'Random non-candidates', isMergeStratum: false }
};

export function hasUpgradedClusterRollup(row: GroupingReading): boolean {
	return (
		row.observed_at_utc !== null ||
		row.multi_outlet_groups_today !== null ||
		row.encode_elapsed_ms !== null
	);
}

function runTotalMs(row: GroupingReading): number | null {
	if (row.encode_elapsed_ms === null && row.cluster_elapsed_ms === null && row.verify_elapsed_ms === null) {
		return null;
	}
	return (row.encode_elapsed_ms ?? 0) + (row.cluster_elapsed_ms ?? 0) + (row.verify_elapsed_ms ?? 0);
}

function projectSingleRun(
	run: GroupingReading,
	day: string,
	indexInDay: number,
	runsInDay: number
): StoryClusterPlotItem {
	const rev = run.observation_revision ?? indexInDay + 1;
	return {
		kind: 'run',
		key: `${day}#rev-${rev}`,
		day,
		indexInDay,
		runsInDay,
		reading: run,
		peakLatencyReading: run,
		dayTotalLatencyMs: runTotalMs(run),
		dayCacheHits: run.vector_cache_hits,
		dayCacheMisses: run.vector_cache_misses,
		runs: [run]
	};
}

function summarizeClusterDay(day: string, runs: readonly GroupingReading[]): StoryClusterPlotItem {
	const latest = runs.at(-1)!;
	let peak = latest;
	let peakMs = runTotalMs(latest) ?? -1;
	let totalMs = 0;
	let hasLatency = false;
	let cacheHits = 0;
	let cacheMisses = 0;
	let hasCache = false;

	for (const run of runs) {
		const ms = runTotalMs(run);
		if (ms !== null) {
			hasLatency = true;
			totalMs += ms;
			if (ms > peakMs) {
				peakMs = ms;
				peak = run;
			}
		}
		if (run.vector_cache_hits !== null || run.vector_cache_misses !== null) {
			hasCache = true;
			cacheHits += run.vector_cache_hits ?? 0;
			cacheMisses += run.vector_cache_misses ?? 0;
		}
	}

	return {
		kind: 'day',
		key: day,
		day,
		indexInDay: 0,
		runsInDay: runs.length,
		reading: latest,
		peakLatencyReading: peak,
		dayTotalLatencyMs: hasLatency ? totalMs : null,
		dayCacheHits: hasCache ? cacheHits : null,
		dayCacheMisses: hasCache ? cacheMisses : null,
		runs
	};
}

export function deriveStoryClusterRunDayView(input: {
	runs: readonly GroupingReading[];
	calendar: readonly string[];
	requestedGrain: RunDayGrain;
	plotWidth: number;
	minBarSlotPx?: number;
}): StoryClusterRunDayView {
	const { runs, calendar, requestedGrain, plotWidth, minBarSlotPx = 4 } = input;
	const narrowWindow = calendar.length <= NARROW_WINDOW_MAX_DAYS;
	const effectiveMinSlot = narrowWindow ? Math.min(minBarSlotPx, NARROW_MIN_BAR_SLOT_PX) : minBarSlotPx;
	const hasPerRunEvidence = runs.some(
		(row) =>
			calendar.includes(row.date) &&
			(row.observed_at_utc !== null || (row.observation_revision !== null && row.observation_revision > 1))
	);

	const projected = projectRunDaySeries({
		runs,
		calendar,
		utcDayOf: (row) => row.date,
		requestedGrain: hasPerRunEvidence ? requestedGrain : 'day',
		plotWidth,
		daySlotGutterPx: narrowWindow && plotWidth < 400 ? 2 : 4,
		minBarSlotPx: effectiveMinSlot,
		collapseAtDays: 30,
		projectRun: projectSingleRun,
		summarizeDay: summarizeClusterDay
	});

	const settledDays: GroupingReading[] = [];
	const bySettledDay = new Map<string, GroupingReading>();
	for (const [day, dayRuns] of projected.byDay) {
		if (dayRuns.length > 0) {
			const settled = dayRuns.at(-1)!;
			settledDays.push(settled);
			bySettledDay.set(day, settled);
		}
	}

	const upgradedDays = settledDays.filter(hasUpgradedClusterRollup);
	const legacyOnlyCount = settledDays.length - upgradedDays.length;

	return {
		...projected,
		autoCollapsed: projected.autoCollapsed || !hasPerRunEvidence,
		effectiveGrain: hasPerRunEvidence ? projected.effectiveGrain : 'day',
		settledDays,
		bySettledDay,
		hasPerRunEvidence,
		hasUpgradedRollups: upgradedDays.length > 0,
		legacyOnlyCount,
		firstUpgradedDate: upgradedDays[0]?.date ?? null
	};
}

export function formatClusterSelectionHeading(item: StoryClusterPlotItem | null): string {
	if (item === null) return 'No recorded observation in this window';
	if (item.kind === 'run') {
		const rev = item.reading.observation_revision ?? item.indexInDay + 1;
		const at = item.reading.observed_at_utc ? ` (${clockUtc(item.reading.observed_at_utc)})` : '';
		return `${longDate(item.day)} UTC - rev ${rev} of ${item.runsInDay}${at}`;
	}
	const runSuffix = item.runsInDay > 1 ? ` - ${item.runsInDay} revisions` : '';
	return `${longDate(item.day)} UTC${runSuffix}`;
}

export function buildRecipeChangeRule(settledDays: readonly GroupingReading[]): ModelRule {
	const changes = settledDays.flatMap((row, index) =>
		index > 0 && row.recipe_sha256 !== settledDays[index - 1]!.recipe_sha256
			? [{ date: row.date, kind: 'settings' as const, words: SETUP_CHANGE_WORDS }]
			: []
	);
	return {
		note: changes.length === 0 ? 'No grouping setup changed in this window.' : null,
		changes
	};
}

export function buildJudgeChangeRule(readings: readonly JudgePurityReading[]): ModelRule {
	const changes = readings.flatMap((row, index) =>
		index > 0 &&
		row.judgeModel !== null &&
		readings[index - 1]!.judgeModel !== null &&
		row.judgeModel !== readings[index - 1]!.judgeModel
			? [{ date: row.date, kind: 'checker' as const, words: JUDGE_CHANGE_WORDS }]
			: []
	);
	return {
		note: changes.length === 0 ? 'No judge model changed in this window.' : null,
		changes
	};
}

export function buildClusterMetricPoints(
	calendar: readonly string[],
	view: StoryClusterRunDayView,
	readValue: (row: GroupingReading) => number | null
): SeriesPoint[] {
	return calendar.map((date) => {
		const dayRuns = view.byDay.get(date) ?? [];
		if (dayRuns.length === 0) return { date, value: null };
		if (view.effectiveGrain === 'run' && dayRuns.length > 1) {
			const samples = dayRuns.flatMap((run, idx) => {
				const value = readValue(run);
				return value === null
					? []
					: [{ value, offset: ((idx + 0.5) / dayRuns.length - 0.5) * 0.72 }];
			});
			return samples.length > 0 ? { date, value: null, samples } : { date, value: null };
		}
		return { date, value: readValue(dayRuns.at(-1)!) };
	});
}

function commonNotMeasuredReason(
	date: string,
	row: GroupingReading | undefined,
	lostDays: ReadonlySet<string>,
	requiresRollup: boolean
): string | null {
	if (lostDays.has(date)) return 'Record lost';
	if (row === undefined) return null;
	if (row.items_published === 0) return 'No articles published';
	if (row.items_grouping_eligible === 0) return 'No articles assessed';
	if (requiresRollup && !hasUpgradedClusterRollup(row)) return 'Not recorded before schema update';
	return null;
}

export function buildCoverageVolumeChart(input: {
	calendar: readonly string[];
	view: StoryClusterRunDayView;
	lostDays: ReadonlySet<string>;
	frame: Frame;
	density: number;
	numberFormat: NumberFormatConfig;
	rule: ModelRule;
}): { geometry: SeriesGeometry | null; readout: Readout } {
	const { calendar, view, lostDays, frame, density, numberFormat, rule } = input;
	const count = (value: number) => formatNumber(value, numberFormat, { exact: true });
	const groupedSeries: SeriesInput = {
		label: 'Articles in story groups',
		token: '--chart-measure',
		points: buildClusterMetricPoints(calendar, view, (row) =>
			row.items_grouping_eligible > 0 ? groupedArticles(row) : null
		)
	};
	const largestSeries: SeriesInput = {
		label: 'Largest group (articles)',
		token: '--chart-3',
		lineStyle: 'dotted',
		marker: 'open',
		points: buildClusterMetricPoints(calendar, view, (row) =>
			row.items_grouping_eligible > 0 ? row.largest_group_size : null
		)
	};

	const geometry = dateSeries([groupedSeries, largestSeries], {
		frame,
		integerTicks: true,
		density,
		valueTicks: 4,
		padding: 0.2,
		number_format: numberFormat,
		rule
	});

	const settled = calendar.map((date) => view.bySettledDay.get(date));
	const readout = readoutOf({
		type: 'dateSeries',
		columns: calendar.map((date) => `${shortDate(date)} UTC`),
		resting: 'newest',
		series: [
			{
				label: groupedSeries.label,
				swatch: `var(${groupedSeries.token})`,
				values: settled.map((row) =>
					row !== undefined && row.items_grouping_eligible > 0 ? groupedArticles(row) : null
				),
				format: count
			},
			{
				label: largestSeries.label,
				swatch: `var(${largestSeries.token})`,
				swatchStyle: 'outline',
				values: settled.map((row) =>
					row !== undefined && row.items_grouping_eligible > 0 ? row.largest_group_size : null
				),
				format: count
			},
			{ label: 'Published', swatch: null, values: settled.map((row) => row?.items_published ?? null), format: count },
			{ label: 'Assessed', swatch: null, values: settled.map((row) => row?.items_grouping_eligible ?? null), format: count },
			{ label: 'Story groups', swatch: null, values: settled.map((row) => row !== undefined && row.items_grouping_eligible > 0 ? row.groups_with_folds : null), format: count },
			...(view.hasUpgradedRollups
				? [
						{
							label: 'Faithful outlet sum',
							swatch: null,
							values: settled.map((row) => row?.faithful_outlet_coverage_sum ?? null),
							format: count
						},
						{
							label: 'Total outlet sum',
							swatch: null,
							values: settled.map((row) => row?.total_outlet_coverage_sum ?? null),
							format: count
						}
					]
				: [])
		],
		notMeasured: 'No observation',
		notMeasuredAt: calendar.map((date, idx) => commonNotMeasuredReason(date, settled[idx], lostDays, false)),
		events: {
			lines: calendar.map((_date, idx) => {
				const lines = [];
				const row = settled[idx];
				if (row !== undefined && !hasUpgradedClusterRollup(row) && view.hasUpgradedRollups) {
					lines.push({ label: 'Record scope', value: 'Not recorded before schema update', swatch: 'var(--color-text-tertiary)' });
				}
				return lines;
			})
		}
	});

	return { geometry, readout };
}

function selectPartsItems(
	view: StoryClusterRunDayView,
	activeItem: StoryClusterPlotItem | null
): { label: string; reading: GroupingReading }[] {
	const upgraded = view.items.filter((item) => hasUpgradedClusterRollup(item.reading));
	if (upgraded.length === 0) return [];
	const labelOf = (item: StoryClusterPlotItem) =>
		item.kind === 'run' && item.runsInDay > 1
			? `${shortDate(item.day)} r${item.reading.observation_revision ?? item.indexInDay + 1}`
			: `${shortDate(item.day)} UTC`;

	if (upgraded.length <= 8) {
		return upgraded.map((item) => ({ label: labelOf(item), reading: item.reading }));
	}
	const chosen =
		activeItem !== null && hasUpgradedClusterRollup(activeItem.reading)
			? activeItem
			: upgraded.at(-1)!;
	const sum = (pick: (r: GroupingReading) => number | null) =>
		upgraded.reduce((acc, item) => acc + (pick(item.reading) ?? 0), 0);
	const pooled: GroupingReading = {
		...chosen.reading,
		multi_outlet_groups_today: sum((r) => r.multi_outlet_groups_today),
		same_outlet_only_groups_today: sum((r) => r.same_outlet_only_groups_today),
		boilerplate_collapsed_groups: sum((r) => r.boilerplate_collapsed_groups),
		faithful_outlet_coverage_sum: sum((r) => r.faithful_outlet_coverage_sum),
		total_outlet_coverage_sum: sum((r) => r.total_outlet_coverage_sum),
		groups_with_earlier_outlets_36h: sum((r) => r.groups_with_earlier_outlets_36h),
		items_linked_earlier_36h: sum((r) => r.items_linked_earlier_36h),
		items_skipped_missing_time: sum((r) => r.items_skipped_missing_time),
		items_skipped_other: sum((r) => r.items_skipped_other),
		merges_by_headline: sum((r) => r.merges_by_headline),
		merges_by_singleton_cosine: sum((r) => r.merges_by_singleton_cosine),
		merges_by_centroid_guard: sum((r) => r.merges_by_centroid_guard),
		merges_by_title_relax: sum((r) => r.merges_by_title_relax),
		merges_vetoed_anchor: sum((r) => r.merges_vetoed_anchor),
		merges_vetoed_same_outlet: sum((r) => r.merges_vetoed_same_outlet),
		merges_vetoed_diameter: sum((r) => r.merges_vetoed_diameter)
	};
	return [
		{ label: labelOf(chosen), reading: chosen.reading },
		{ label: `Window (${upgraded.length})`, reading: pooled }
	];
}

export function buildOutletMixParts(
	view: StoryClusterRunDayView,
	activeItem: StoryClusterPlotItem | null,
	numberFormat: NumberFormatConfig
): { geometry: PartsGeometry | null; readout: ReadoutFacts[] } {
	const count = (value: number) => formatNumber(value, numberFormat, { exact: true });
	const rows = selectPartsItems(view, activeItem);
	if (rows.length === 0) return { geometry: null, readout: [] };

	const order = ['Multi-outlet groups', 'Single-outlet groups', 'Repeated summaries'] as const;
	const tokens: readonly ChartToken[] = ['--chart-published', '--chart-2', '--chart-6'];
	const geometry = partsOfOne(
		rows.map(({ label, reading }) => ({
			label,
			parts: [
				{ label: order[0], value: reading.multi_outlet_groups_today ?? 0 },
				{ label: order[1], value: reading.same_outlet_only_groups_today ?? 0 },
				{ label: order[2], value: reading.boilerplate_collapsed_groups ?? 0 }
			]
		})),
		{ order, tokens, overlapping: true }
	);

	const readout = rows.map(({ label, reading }) =>
		factsOf(
			label,
			[
				{ label: order[0], value: reading.multi_outlet_groups_today, format: count, swatch: `var(${tokens[0]})` },
				{ label: order[1], value: reading.same_outlet_only_groups_today, format: count, swatch: `var(${tokens[1]})` },
				{ label: order[2], value: reading.boilerplate_collapsed_groups, format: count, swatch: `var(${tokens[2]})` },
				{ label: 'Faithful outlet sum', value: reading.faithful_outlet_coverage_sum, format: count, swatch: null },
				{ label: 'Total outlet sum', value: reading.total_outlet_coverage_sum, format: count, swatch: null }
			],
			'No multi-article groups.'
		)
	);
	return { geometry, readout };
}

export function buildContinuitySkipsParts(
	view: StoryClusterRunDayView,
	activeItem: StoryClusterPlotItem | null,
	numberFormat: NumberFormatConfig
): { geometry: PartsGeometry | null; readout: ReadoutFacts[] } {
	const count = (value: number) => formatNumber(value, numberFormat, { exact: true });
	const rows = selectPartsItems(view, activeItem);
	if (rows.length === 0) return { geometry: null, readout: [] };

	const order = ['Linked earlier (36h)', 'Skipped (no time)', 'Skipped (other)'] as const;
	const tokens: readonly ChartToken[] = ['--chart-1', '--chart-5', '--chart-8'];
	const geometry = partsOfOne(
		rows.map(({ label, reading }) => ({
			label,
			parts: [
				{ label: order[0], value: reading.items_linked_earlier_36h ?? 0 },
				{ label: order[1], value: reading.items_skipped_missing_time ?? 0 },
				{ label: order[2], value: reading.items_skipped_other ?? 0 }
			]
		})),
		{ order, tokens, overlapping: true }
	);

	const readout = rows.map(({ label, reading }) =>
		factsOf(
			label,
			[
				{ label: order[0], value: reading.items_linked_earlier_36h, format: count, swatch: `var(${tokens[0]})` },
				{ label: 'Earlier-linked groups', value: reading.groups_with_earlier_outlets_36h, format: count, swatch: null },
				{ label: order[1], value: reading.items_skipped_missing_time, format: count, swatch: `var(${tokens[1]})` },
				{ label: order[2], value: reading.items_skipped_other, format: count, swatch: `var(${tokens[2]})` }
			],
			'Zero 36h links or skips.'
		)
	);
	return { geometry, readout };
}

export function buildCohesionCorridorChart(input: {
	calendar: readonly string[];
	view: StoryClusterRunDayView;
	lostDays: ReadonlySet<string>;
	frame: Frame;
	density: number;
	numberFormat: NumberFormatConfig;
	rule: ModelRule;
	committedFloor: number;
}): { geometry: SeriesGeometry | null; readout: Readout } {
	const { calendar, view, lostDays, frame, density, numberFormat, rule, committedFloor } = input;
	const cosineFmt = (value: number) => value.toFixed(3);
	const meanSeries: SeriesInput = {
		label: 'Mean centre cosine',
		token: '--chart-measure',
		points: buildClusterMetricPoints(calendar, view, (r) => r.grouped_centroid_mean_cosine)
	};
	const p10Series: SeriesInput = {
		label: 'P10 group min cosine',
		token: '--chart-2',
		points: buildClusterMetricPoints(calendar, view, (r) => r.p10_group_centroid_min_cosine)
	};
	const worstSeries: SeriesInput = {
		label: 'Weakest group cosine',
		token: '--chart-3',
		lineStyle: 'dotted',
		marker: 'open',
		points: buildClusterMetricPoints(calendar, view, (r) => r.worst_group_centroid_min_cosine)
	};

	const hasPoints = [meanSeries, p10Series, worstSeries].some((s) =>
		s.points.some((p) => p.value !== null || (p.samples !== undefined && p.samples.length > 0))
	);
	const geometry = hasPoints
		? dateSeries([meanSeries, p10Series, worstSeries], {
				frame,
				density,
				valueTicks: 4,
				padding: 0.2,
				number_format: numberFormat,
				rule,
				domain: [0, 1],
				rules: [{ at: committedFloor, label: `Merge floor (${committedFloor.toFixed(2)})` }]
			})
		: null;

	const settled = calendar.map((date) => view.bySettledDay.get(date));
	const readout = readoutOf({
		type: 'dateSeries',
		columns: calendar.map((date) => `${shortDate(date)} UTC`),
		resting: 'newest',
		series: [
			{ label: meanSeries.label, swatch: `var(${meanSeries.token})`, values: settled.map((r) => r?.grouped_centroid_mean_cosine ?? null), format: cosineFmt },
			{ label: p10Series.label, swatch: `var(${p10Series.token})`, values: settled.map((r) => r?.p10_group_centroid_min_cosine ?? null), format: cosineFmt },
			{ label: worstSeries.label, swatch: `var(${worstSeries.token})`, swatchStyle: 'outline', values: settled.map((r) => r?.worst_group_centroid_min_cosine ?? null), format: cosineFmt }
		],
		notMeasured: 'No observation',
		notMeasuredAt: calendar.map((date, idx) => {
			const base = commonNotMeasuredReason(date, settled[idx], lostDays, true);
			if (base !== null) return base;
			const row = settled[idx];
			if (row !== undefined && row.groups_with_folds === 0) return 'No multi-article groups';
			return null;
		})
	});
	return { geometry, readout };
}

export function buildSilhouetteDbcvChart(input: {
	calendar: readonly string[];
	view: StoryClusterRunDayView;
	lostDays: ReadonlySet<string>;
	frame: Frame;
	density: number;
	numberFormat: NumberFormatConfig;
	rule: ModelRule;
}): { geometry: SeriesGeometry | null; readout: Readout } {
	const { calendar, view, lostDays, frame, density, numberFormat, rule } = input;
	const fmt = (value: number) => value.toFixed(3);
	const groupedSil: SeriesInput = {
		label: 'Grouped silhouette',
		token: '--chart-measure',
		points: buildClusterMetricPoints(calendar, view, (r) => r.silhouette_grouped)
	};
	const allSil: SeriesInput = {
		label: 'All-item silhouette',
		token: '--chart-8',
		lineStyle: 'dotted',
		marker: 'open',
		points: buildClusterMetricPoints(calendar, view, (r) => r.silhouette_all)
	};
	const dbcv: SeriesInput = {
		label: 'Density index (DBCV)',
		token: '--chart-1',
		points: buildClusterMetricPoints(calendar, view, (r) => r.dbcv_index)
	};

	const hasPoints = [groupedSil, allSil, dbcv].some((s) =>
		s.points.some((p) => p.value !== null || (p.samples !== undefined && p.samples.length > 0))
	);
	const geometry = hasPoints
		? dateSeries([groupedSil, allSil, dbcv], {
				frame,
				density,
				valueTicks: 4,
				padding: 0.2,
				minimumCeiling: 0.3,
				number_format: numberFormat,
				rule,
				rules: [
					{ at: 0.25, label: 'Silhouette target (0.25)' },
					{ at: 0.15, label: 'DBCV target (0.15)' }
				]
			})
		: null;

	const settled = calendar.map((date) => view.bySettledDay.get(date));
	const readout = readoutOf({
		type: 'dateSeries',
		columns: calendar.map((date) => `${shortDate(date)} UTC`),
		resting: 'newest',
		series: [
			{ label: groupedSil.label, swatch: `var(${groupedSil.token})`, values: settled.map((r) => r?.silhouette_grouped ?? null), format: fmt },
			{ label: allSil.label, swatch: `var(${allSil.token})`, swatchStyle: 'outline', values: settled.map((r) => r?.silhouette_all ?? null), format: fmt },
			{ label: dbcv.label, swatch: `var(${dbcv.token})`, values: settled.map((r) => r?.dbcv_index ?? null), format: fmt }
		],
		notMeasured: 'No observation',
		notMeasuredAt: calendar.map((date, idx) => {
			const base = commonNotMeasuredReason(date, settled[idx], lostDays, true);
			if (base !== null) return base;
			const row = settled[idx];
			if (row !== undefined && row.silhouette_grouped === null && row.silhouette_all === null && row.dbcv_index === null) {
				return 'Fewer than 2 groups';
			}
			return null;
		})
	});
	return { geometry, readout };
}

export function buildSingleGeometryTrend(input: {
	calendar: readonly string[];
	view: StoryClusterRunDayView;
	lostDays: ReadonlySet<string>;
	frame: Frame;
	density: number;
	numberFormat: NumberFormatConfig;
	rule: ModelRule;
	label: string;
	token: ChartToken;
	readValue: (row: GroupingReading) => number | null;
	nullReason: string;
	unit?: string;
	integerTicks?: boolean;
	minimumCeiling?: number;
	rules?: readonly { at: number; label: string }[];
	digits?: number;
}): { geometry: SeriesGeometry | null; readout: Readout } {
	const {
		calendar, view, lostDays, frame, density, numberFormat, rule, label, token,
		readValue, nullReason, unit, integerTicks, minimumCeiling, rules, digits = 2
	} = input;
	const fmt = (value: number) =>
		integerTicks ? formatNumber(value, numberFormat, { exact: true }) : value.toFixed(digits);
	const series: SeriesInput = {
		label,
		token,
		...(unit === undefined ? {} : { unit }),
		points: buildClusterMetricPoints(calendar, view, readValue)
	};
	const hasPoints = series.points.some(
		(p) => p.value !== null || (p.samples !== undefined && p.samples.length > 0)
	);
	const geometry = hasPoints
		? dateSeries([series], {
				frame,
				density,
				valueTicks: 4,
				padding: 0.2,
				number_format: numberFormat,
				rule,
				...(integerTicks ? { integerTicks: true } : {}),
				...(minimumCeiling !== undefined ? { minimumCeiling } : {}),
				...(rules !== undefined ? { rules } : {})
			})
		: null;
	const settled = calendar.map((date) => view.bySettledDay.get(date));
	const readout = readoutOf({
		type: 'dateSeries',
		columns: calendar.map((date) => `${shortDate(date)} UTC`),
		resting: 'newest',
		series: [
			{ label, swatch: `var(${token})`, values: settled.map((r) => (r === undefined ? null : readValue(r))), format: fmt }
		],
		notMeasured: 'No observation',
		notMeasuredAt: calendar.map((date, idx) => {
			const base = commonNotMeasuredReason(date, settled[idx], lostDays, true);
			if (base !== null) return base;
			const row = settled[idx];
			if (row !== undefined && readValue(row) === null) return nullReason;
			return null;
		})
	});
	return { geometry, readout };
}

export function buildTriggersVetoesParts(
	view: StoryClusterRunDayView,
	activeItem: StoryClusterPlotItem | null,
	numberFormat: NumberFormatConfig
): { geometry: PartsGeometry | null; readout: ReadoutFacts[] } {
	const count = (value: number) => formatNumber(value, numberFormat, { exact: true });
	const rows = selectPartsItems(view, activeItem);
	if (rows.length === 0) return { geometry: null, readout: [] };

	const order = [
		'Headline match',
		'Pairwise cosine',
		'Centre guard',
		'Relaxed title',
		'Veto: anchor clash',
		'Veto: same outlet',
		'Veto: diameter cap'
	] as const;
	const tokens: readonly ChartToken[] = [
		'--chart-1', '--chart-2', '--chart-5', '--chart-6', '--chart-3', '--chart-4', '--chart-7'
	];

	const geometry = partsOfOne(
		rows.map(({ label, reading }) => ({
			label,
			parts: [
				{ label: order[0], value: reading.merges_by_headline ?? 0 },
				{ label: order[1], value: reading.merges_by_singleton_cosine ?? 0 },
				{ label: order[2], value: reading.merges_by_centroid_guard ?? 0 },
				{ label: order[3], value: reading.merges_by_title_relax ?? 0 },
				{ label: order[4], value: reading.merges_vetoed_anchor ?? 0 },
				{ label: order[5], value: reading.merges_vetoed_same_outlet ?? 0 },
				{ label: order[6], value: reading.merges_vetoed_diameter ?? 0 }
			]
		})),
		{ order, tokens }
	);

	const readout = rows.map(({ label, reading }) =>
		factsOf(
			label,
			[
				{ label: order[0], value: reading.merges_by_headline, format: count, swatch: `var(${tokens[0]})` },
				{ label: order[1], value: reading.merges_by_singleton_cosine, format: count, swatch: `var(${tokens[1]})` },
				{ label: order[2], value: reading.merges_by_centroid_guard, format: count, swatch: `var(${tokens[2]})` },
				{ label: order[3], value: reading.merges_by_title_relax, format: count, swatch: `var(${tokens[3]})` },
				{ label: order[4], value: reading.merges_vetoed_anchor, format: count, swatch: `var(${tokens[4]})` },
				{ label: order[5], value: reading.merges_vetoed_same_outlet, format: count, swatch: `var(${tokens[5]})` },
				{ label: order[6], value: reading.merges_vetoed_diameter, format: count, swatch: `var(${tokens[6]})` }
			],
			'Zero merges or vetoes.'
		)
	);
	return { geometry, readout };
}

export function buildStage2OutcomesChart(input: {
	calendar: readonly string[];
	view: StoryClusterRunDayView;
	lostDays: ReadonlySet<string>;
	frame: Frame;
	density: number;
	numberFormat: NumberFormatConfig;
	rule: ModelRule;
}): { geometry: SeriesGeometry | null; readout: Readout } {
	const { calendar, view, lostDays, frame, density, numberFormat, rule } = input;
	const count = (value: number) => formatNumber(value, numberFormat, { exact: true });
	const settled = calendar.map((date) => view.bySettledDay.get(date));

	const sameSeries: SeriesInput = {
		label: 'Verified same event',
		token: '--fill-high',
		points: calendar.map((date, idx) => ({
			date,
			value: settled[idx]?.merges_verified_same_event ?? null
		}))
	};
	const deferSeries: SeriesInput = {
		label: 'Deferred (Stage 2)',
		token: '--fill-medium',
		points: calendar.map((date, idx) => ({
			date,
			value: settled[idx]?.merges_deferred_stage2 ?? null
		}))
	};
	const diffSeries: SeriesInput = {
		label: 'Different event',
		token: '--fill-low',
		points: calendar.map((date, idx) => ({
			date,
			value: settled[idx]?.merges_rejected_different_event ?? null
		}))
	};

	const hasNonZero = settled.some(
		(r) =>
			r !== undefined &&
			((r.merges_verified_same_event ?? 0) > 0 ||
				(r.merges_deferred_stage2 ?? 0) > 0 ||
				(r.merges_rejected_different_event ?? 0) > 0)
	);
	const hasMeasured = settled.some((r) => r !== undefined && r.merges_verified_same_event !== null);

	const geometry = hasMeasured
		? dateSeries([sameSeries, deferSeries, diffSeries], {
				frame,
				stacked: true,
				markBarZeros: !hasNonZero,
				integerTicks: true,
				density,
				valueTicks: 4,
				padding: 0.24,
				number_format: numberFormat,
				rule
			})
		: null;

	const readout = readoutOf({
		type: 'dateSeries',
		columns: calendar.map((date) => `${shortDate(date)} UTC`),
		resting: 'newest',
		series: [
			{ label: sameSeries.label, swatch: `var(${sameSeries.token})`, values: settled.map((r) => r?.merges_verified_same_event ?? null), format: count },
			{ label: deferSeries.label, swatch: `var(${deferSeries.token})`, values: settled.map((r) => r?.merges_deferred_stage2 ?? null), format: count },
			{ label: diffSeries.label, swatch: `var(${diffSeries.token})`, values: settled.map((r) => r?.merges_rejected_different_event ?? null), format: count }
		],
		notMeasured: 'No observation',
		notMeasuredAt: calendar.map((date, idx) => commonNotMeasuredReason(date, settled[idx], lostDays, true))
	});
	return { geometry, readout };
}

export function parseDecisionStrataOutcomes(raw: unknown): DecisionStratumSummary[] | null {
	if (typeof raw !== 'string' || raw.trim() === '') return null;
	try {
		const parsed = JSON.parse(raw) as unknown;
		if (typeof parsed !== 'object' || parsed === null || !Array.isArray((parsed as { strata?: unknown }).strata)) {
			return null;
		}
		const items = (parsed as { strata: unknown[] }).strata;
		const summaries: DecisionStratumSummary[] = [];
		for (const entry of items) {
			if (typeof entry !== 'object' || entry === null) return null;
			const rec = entry as Record<string, unknown>;
			if (typeof rec.stratum !== 'string') return null;
			const meta = STRATUM_META[rec.stratum] ?? { label: rec.stratum, isMergeStratum: false };
			const eligibleCount = typeof rec.eligible_count === 'number' && Number.isSafeInteger(rec.eligible_count) && rec.eligible_count >= 0 ? rec.eligible_count : 0;
			const sampledCount = typeof rec.sampled_count === 'number' && Number.isSafeInteger(rec.sampled_count) && rec.sampled_count >= 0 ? rec.sampled_count : 0;
			const completedCount = typeof rec.completed_count === 'number' && Number.isSafeInteger(rec.completed_count) && rec.completed_count >= 0 ? rec.completed_count : 0;
			const agreedCount = typeof rec.agreed_count === 'number' && Number.isSafeInteger(rec.agreed_count) && rec.agreed_count >= 0 ? rec.agreed_count : 0;
			const yes = typeof rec.yes === 'number' && Number.isSafeInteger(rec.yes) && rec.yes >= 0 ? rec.yes : 0;
			const no = typeof rec.no === 'number' && Number.isSafeInteger(rec.no) && rec.no >= 0 ? rec.no : 0;
			const unclear = typeof rec.unclear === 'number' && Number.isSafeInteger(rec.unclear) && rec.unclear >= 0 ? rec.unclear : 0;
			const split = typeof rec.split === 'number' && Number.isSafeInteger(rec.split) && rec.split >= 0 ? rec.split : 0;
			const refused = typeof rec.refused === 'number' && Number.isSafeInteger(rec.refused) && rec.refused >= 0 ? rec.refused : 0;
			const estimatedYesRate =
				typeof rec.estimated_yes_rate === 'number' && Number.isFinite(rec.estimated_yes_rate)
					? rec.estimated_yes_rate
					: null;
			summaries.push({
				stratum: rec.stratum,
				label: meta.label,
				isMergeStratum: meta.isMergeStratum,
				eligibleCount,
				sampledCount,
				completedCount,
				agreedCount,
				yes,
				no,
				other: unclear + split + refused,
				estimatedYesRate
			});
		}
		return summaries.length > 0 ? summaries : null;
	} catch {
		return null;
	}
}

export function settleJudgePurityReadings(rows: readonly Row[]): JudgePurityReading[] {
	const byDay = new Map<string, JudgePurityReading>();
	for (const row of rows) {
		if (!isDay(row.date) || typeof row.run_id !== 'string') continue;
		const attempt = typeof row.attempt === 'number' && Number.isSafeInteger(row.attempt) && row.attempt >= 1 ? row.attempt : 1;
		const prev = byDay.get(row.date);
		if (prev !== undefined) {
			let newer = false;
			try {
				const cmp = compareRuns(row.run_id, prev.runId);
				newer = cmp > 0 || (cmp === 0 && attempt > prev.attempt);
			} catch {
				newer = row.run_id > prev.runId || (row.run_id === prev.runId && attempt > prev.attempt);
			}
			if (!newer) continue;
		}
		const share = (v: unknown) =>
			typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1 ? v : null;
		byDay.set(row.date, {
			date: row.date,
			runId: row.run_id,
			attempt,
			judgeModel: typeof row.judge_model === 'string' ? row.judge_model : null,
			sampleStatus: typeof row.sample_status === 'string' ? row.sample_status : null,
			samplePrecision: share(row.sample_precision),
			sampleRecall: share(row.sample_recall),
			sampleF05: share(row.sample_f0_5),
			estimatedFalseMergeRate: share(row.estimated_false_merge_rate),
			estimatedMissedMergeRate: share(row.estimated_missed_merge_rate),
			strata: parseDecisionStrataOutcomes(row.decision_strata_outcomes)
		});
	}
	return [...byDay.values()].sort((a, b) => a.date.localeCompare(b.date));
}

export function buildJudgePurityCharts(input: {
	calendar: readonly string[];
	readings: readonly JudgePurityReading[];
	activeDate: string | null;
	frame: Frame;
	density: number;
	numberFormat: NumberFormatConfig;
}): {
	errorGeometry: SeriesGeometry | null;
	errorReadout: Readout;
	sampleGeometry: SeriesGeometry | null;
	sampleReadout: Readout;
	strataGeometry: PartsGeometry | null;
	strataReadout: ReadoutFacts[];
	strataRows: readonly DecisionStratumSummary[];
	strataDate: string | null;
} {
	const { calendar, readings, activeDate, frame, density, numberFormat } = input;
	const byDay = new Map(readings.map((r) => [r.date, r]));
	const rule = buildJudgeChangeRule(readings);
	const pctFmt = (v: number) => `${v.toFixed(1)}%`;
	const count = (v: number) => formatNumber(v, numberFormat, { exact: true });

	const falseMergeSeries: SeriesInput = {
		label: 'False-merge rate',
		token: '--chart-3',
		unit: '%',
		points: calendar.map((date) => {
			const r = byDay.get(date);
			return { date, value: r?.estimatedFalseMergeRate != null ? r.estimatedFalseMergeRate * 100 : null };
		})
	};
	const missedMergeSeries: SeriesInput = {
		label: 'Missed-merge rate',
		token: '--chart-2',
		lineStyle: 'dotted',
		marker: 'open',
		unit: '%',
		points: calendar.map((date) => {
			const r = byDay.get(date);
			return { date, value: r?.estimatedMissedMergeRate != null ? r.estimatedMissedMergeRate * 100 : null };
		})
	};

	const hasErrorRates = [falseMergeSeries, missedMergeSeries].some((s) =>
		s.points.some((p) => p.value !== null)
	);
	const errorGeometry = hasErrorRates
		? dateSeries([falseMergeSeries, missedMergeSeries], {
				frame,
				density,
				valueTicks: 4,
				padding: 0.2,
				minimumCeiling: 10,
				number_format: numberFormat,
				rule,
				rules: [{ at: 5, label: 'Error ceiling (5%)' }]
			})
		: null;

	const errorReadout = readoutOf({
		type: 'dateSeries',
		columns: calendar.map((d) => `${shortDate(d)} UTC`),
		resting: 'newest',
		series: [
			{ label: falseMergeSeries.label, swatch: `var(${falseMergeSeries.token})`, values: calendar.map((d) => { const v = byDay.get(d)?.estimatedFalseMergeRate; return v != null ? v * 100 : null; }), format: pctFmt },
			{ label: missedMergeSeries.label, swatch: `var(${missedMergeSeries.token})`, swatchStyle: 'outline', values: calendar.map((d) => { const v = byDay.get(d)?.estimatedMissedMergeRate; return v != null ? v * 100 : null; }), format: pctFmt }
		],
		notMeasured: 'No judge run',
		notMeasuredAt: calendar.map((d) => {
			const r = byDay.get(d);
			if (r === undefined) return null;
			if (r.estimatedFalseMergeRate === null && r.estimatedMissedMergeRate === null) {
				return 'Not recorded before stratified judge draw';
			}
			return null;
		})
	});

	const precisionSeries: SeriesInput = {
		label: 'Sample precision',
		token: '--chart-1',
		unit: '%',
		points: calendar.map((date) => {
			const v = byDay.get(date)?.samplePrecision;
			return { date, value: v != null ? v * 100 : null };
		})
	};
	const recallSeries: SeriesInput = {
		label: 'Sample recall',
		token: '--chart-2',
		unit: '%',
		points: calendar.map((date) => {
			const v = byDay.get(date)?.sampleRecall;
			return { date, value: v != null ? v * 100 : null };
		})
	};
	const f05Series: SeriesInput = {
		label: 'Sample F0.5',
		token: '--chart-5',
		lineStyle: 'dotted',
		marker: 'open',
		unit: '%',
		points: calendar.map((date) => {
			const v = byDay.get(date)?.sampleF05;
			return { date, value: v != null ? v * 100 : null };
		})
	};

	const hasSampleScores = [precisionSeries, recallSeries, f05Series].some((s) =>
		s.points.some((p) => p.value !== null)
	);
	const sampleGeometry = hasSampleScores
		? dateSeries([precisionSeries, recallSeries, f05Series], {
				frame,
				density,
				valueTicks: 4,
				padding: 0.2,
				domain: [0, 100],
				number_format: numberFormat,
				rule
			})
		: null;

	const sampleReadout = readoutOf({
		type: 'dateSeries',
		columns: calendar.map((d) => `${shortDate(d)} UTC`),
		resting: 'newest',
		series: [
			{ label: precisionSeries.label, swatch: `var(${precisionSeries.token})`, values: calendar.map((d) => { const v = byDay.get(d)?.samplePrecision; return v != null ? v * 100 : null; }), format: pctFmt },
			{ label: recallSeries.label, swatch: `var(${recallSeries.token})`, values: calendar.map((d) => { const v = byDay.get(d)?.sampleRecall; return v != null ? v * 100 : null; }), format: pctFmt },
			{ label: f05Series.label, swatch: `var(${f05Series.token})`, swatchStyle: 'outline', values: calendar.map((d) => { const v = byDay.get(d)?.sampleF05; return v != null ? v * 100 : null; }), format: pctFmt }
		],
		notMeasured: 'No judge run',
		notMeasuredAt: calendar.map((d) => {
			const r = byDay.get(d);
			if (r !== undefined && r.sampleStatus !== null && r.sampleStatus !== 'measured') {
				return 'Sample not measured';
			}
			return null;
		})
	});

	const withStrata = readings.filter((r) => r.strata !== null);
	const target =
		(activeDate !== null ? withStrata.find((r) => r.date === activeDate) : undefined) ??
		withStrata.at(-1) ??
		null;
	const strataRows = target?.strata ?? [];
	const order = ['Same event (yes)', 'Different event (no)', 'Unclear / split / refused'] as const;
	const tokens: readonly ChartToken[] = ['--fill-high', '--fill-low', '--chart-8'];
	const strataGeometry =
		strataRows.length > 0
			? partsOfOne(
					strataRows.map((entry) => ({
						label: entry.label,
						parts: [
							{ label: order[0], value: entry.yes },
							{ label: order[1], value: entry.no },
							{ label: order[2], value: entry.other }
						]
					})),
					{ order, tokens }
				)
			: null;
	const strataReadout = strataRows.map((entry) =>
		factsOf(
			entry.label,
			[
				{ label: order[0], value: entry.yes, format: count, swatch: `var(${tokens[0]})` },
				{ label: order[1], value: entry.no, format: count, swatch: `var(${tokens[1]})` },
				{ label: order[2], value: entry.other, format: count, swatch: `var(${tokens[2]})` },
				{ label: 'Eligible pool', value: entry.eligibleCount, format: count, swatch: null }
			],
			'Zero sampled pairs in this stratum.'
		)
	);

	return {
		errorGeometry,
		errorReadout,
		sampleGeometry,
		sampleReadout,
		strataGeometry,
		strataReadout,
		strataRows,
		strataDate: target?.date ?? null
	};
}

export function buildStageLatencyChart(input: {
	calendar: readonly string[];
	view: StoryClusterRunDayView;
	lostDays: ReadonlySet<string>;
	frame: Frame;
	density: number;
	numberFormat: NumberFormatConfig;
	rule: ModelRule;
}): {
	geometry: SeriesGeometry | null;
	readout: Readout;
	peakSeconds: number | null;
	budgetSharePct: number | null;
} {
	const { calendar, view, lostDays, frame, density, numberFormat, rule } = input;
	const secFmt = (v: number) => `${v.toFixed(2)} s`;
	const byDayItem = new Map<string, StoryClusterPlotItem>();
	for (const item of view.items) {
		const prev = byDayItem.get(item.day);
		const ms = runTotalMs(item.peakLatencyReading) ?? -1;
		const prevMs = prev ? runTotalMs(prev.peakLatencyReading) ?? -1 : -1;
		if (prev === undefined || ms >= prevMs) byDayItem.set(item.day, item);
	}

	let peakSeconds: number | null = null;
	for (const item of byDayItem.values()) {
		const total = runTotalMs(item.peakLatencyReading);
		if (total !== null) {
			const sec = total / 1000;
			if (peakSeconds === null || sec > peakSeconds) peakSeconds = sec;
		}
	}

	const encodeSeries: SeriesInput = {
		label: 'Encode time',
		token: '--chart-1',
		unit: ' s',
		points: calendar.map((date) => {
			const r = byDayItem.get(date)?.peakLatencyReading;
			return { date, value: r?.encode_elapsed_ms != null ? r.encode_elapsed_ms / 1000 : null };
		})
	};
	const clusterSeries: SeriesInput = {
		label: 'Cluster & guards',
		token: '--chart-2',
		unit: ' s',
		points: calendar.map((date) => {
			const r = byDayItem.get(date)?.peakLatencyReading;
			return { date, value: r?.cluster_elapsed_ms != null ? r.cluster_elapsed_ms / 1000 : null };
		})
	};
	const verifySeries: SeriesInput = {
		label: 'Stage-2 verify',
		token: '--chart-6',
		unit: ' s',
		points: calendar.map((date) => {
			const r = byDayItem.get(date)?.peakLatencyReading;
			return { date, value: r?.verify_elapsed_ms != null ? r.verify_elapsed_ms / 1000 : null };
		})
	};

	const guideRules =
		peakSeconds !== null && peakSeconds >= 180
			? [{ at: RETRY_BUDGET_SECONDS, label: 'Retry budget (900 s)' }]
			: peakSeconds !== null && peakSeconds >= 10
				? [{ at: STAGE2_GATE_SECONDS, label: 'Stage-2 gate (45 s)' }]
				: [];

	const geometry =
		peakSeconds !== null
			? dateSeries([encodeSeries, clusterSeries, verifySeries], {
					frame,
					stacked: true,
					markBarZeros: peakSeconds === 0,
					density,
					valueTicks: 4,
					padding: 0.24,
					number_format: numberFormat,
					rule,
					...(guideRules.length > 0 ? { rules: guideRules } : {})
				})
			: null;

	const settled = calendar.map((date) => view.bySettledDay.get(date));
	const readout = readoutOf({
		type: 'dateSeries',
		columns: calendar.map((d) => `${shortDate(d)} UTC`),
		resting: 'newest',
		series: [
			{ label: encodeSeries.label, swatch: `var(${encodeSeries.token})`, values: calendar.map((d) => { const v = byDayItem.get(d)?.peakLatencyReading.encode_elapsed_ms; return v != null ? v / 1000 : null; }), format: secFmt },
			{ label: clusterSeries.label, swatch: `var(${clusterSeries.token})`, values: calendar.map((d) => { const v = byDayItem.get(d)?.peakLatencyReading.cluster_elapsed_ms; return v != null ? v / 1000 : null; }), format: secFmt },
			{ label: verifySeries.label, swatch: `var(${verifySeries.token})`, values: calendar.map((d) => { const v = byDayItem.get(d)?.peakLatencyReading.verify_elapsed_ms; return v != null ? v / 1000 : null; }), format: secFmt }
		],
		notMeasured: 'No observation',
		notMeasuredAt: calendar.map((d, idx) => commonNotMeasuredReason(d, settled[idx], lostDays, true))
	});

	return {
		geometry,
		readout,
		peakSeconds,
		budgetSharePct: peakSeconds !== null ? (peakSeconds / RETRY_BUDGET_SECONDS) * 100 : null
	};
}

export function buildVectorCacheChart(input: {
	calendar: readonly string[];
	view: StoryClusterRunDayView;
	lostDays: ReadonlySet<string>;
	frame: Frame;
	density: number;
	numberFormat: NumberFormatConfig;
	rule: ModelRule;
}): { geometry: SeriesGeometry | null; readout: Readout } {
	const { calendar, view, lostDays, frame, density, numberFormat, rule } = input;
	const count = (v: number) => formatNumber(v, numberFormat, { exact: true });
	const settled = calendar.map((date) => view.bySettledDay.get(date));
	const dayTotals = calendar.map((date) => {
		const runs = view.byDay.get(date) ?? [];
		const measured = runs.filter((r) => r.vector_cache_hits !== null || r.vector_cache_misses !== null);
		if (measured.length === 0) return { hits: null, misses: null };
		const hits = measured.reduce((s, r) => s + (r.vector_cache_hits ?? 0), 0);
		const misses = measured.reduce((s, r) => {
			if (r.vector_cache_misses !== null) return s + r.vector_cache_misses;
			return s + Math.max(0, r.items_grouping_eligible * 2 - (r.vector_cache_hits ?? 0));
		}, 0);
		return { hits, misses };
	});

	const hasAny = dayTotals.some((t) => t.hits !== null);
	const hasPositive = dayTotals.some((t) => (t.hits ?? 0) + (t.misses ?? 0) > 0);
	const cachedSeries: SeriesInput = {
		label: 'Cached vectors',
		token: '--chart-prompt-cached',
		points: calendar.map((date, idx) => ({ date, value: dayTotals[idx]!.hits }))
	};
	const freshSeries: SeriesInput = {
		label: 'Fresh forwards',
		token: '--chart-measure',
		points: calendar.map((date, idx) => ({ date, value: dayTotals[idx]!.misses }))
	};

	const geometry = hasAny
		? dateSeries([cachedSeries, freshSeries], {
				frame,
				stacked: true,
				markBarZeros: !hasPositive,
				integerTicks: true,
				density,
				valueTicks: 4,
				padding: 0.24,
				number_format: numberFormat,
				rule
			})
		: null;

	const readout = readoutOf({
		type: 'dateSeries',
		columns: calendar.map((d) => `${shortDate(d)} UTC`),
		resting: 'newest',
		series: [
			{ label: cachedSeries.label, swatch: `var(${cachedSeries.token})`, values: dayTotals.map((t) => t.hits), format: count },
			{ label: freshSeries.label, swatch: `var(${freshSeries.token})`, values: dayTotals.map((t) => t.misses), format: count }
		],
		notMeasured: 'No observation',
		notMeasuredAt: calendar.map((d, idx) => commonNotMeasuredReason(d, settled[idx], lostDays, true))
	});
	return { geometry, readout };
}

export function buildUuidLifecycleChart(input: {
	calendar: readonly string[];
	view: StoryClusterRunDayView;
	lostDays: ReadonlySet<string>;
	frame: Frame;
	density: number;
	numberFormat: NumberFormatConfig;
	rule: ModelRule;
}): { geometry: SeriesGeometry | null; readout: Readout } {
	const { calendar, view, lostDays, frame, density, numberFormat, rule } = input;
	const count = (v: number) => formatNumber(v, numberFormat, { exact: true });
	const activeSeries: SeriesInput = {
		label: 'Active clusters',
		token: '--chart-measure',
		points: buildClusterMetricPoints(calendar, view, (r) => r.active_cluster_count)
	};
	const mergedSeries: SeriesInput = {
		label: 'Merged clusters',
		token: '--chart-3',
		points: buildClusterMetricPoints(calendar, view, (r) => r.lifecycle_merged_count)
	};
	const expiredSeries: SeriesInput = {
		label: 'Expired (36h)',
		token: '--chart-8',
		lineStyle: 'dotted',
		marker: 'open',
		points: buildClusterMetricPoints(calendar, view, (r) => r.lifecycle_expired_count)
	};

	const hasAny = [activeSeries, mergedSeries, expiredSeries].some((s) =>
		s.points.some((p) => p.value !== null || (p.samples !== undefined && p.samples.length > 0))
	);
	const geometry = hasAny
		? dateSeries([activeSeries, mergedSeries, expiredSeries], {
				frame,
				integerTicks: true,
				density,
				valueTicks: 4,
				padding: 0.2,
				number_format: numberFormat,
				rule
			})
		: null;

	const settled = calendar.map((date) => view.bySettledDay.get(date));
	const readout = readoutOf({
		type: 'dateSeries',
		columns: calendar.map((d) => `${shortDate(d)} UTC`),
		resting: 'newest',
		series: [
			{ label: activeSeries.label, swatch: `var(${activeSeries.token})`, values: settled.map((r) => r?.active_cluster_count ?? null), format: count },
			{ label: mergedSeries.label, swatch: `var(${mergedSeries.token})`, values: settled.map((r) => r?.lifecycle_merged_count ?? null), format: count },
			{ label: expiredSeries.label, swatch: `var(${expiredSeries.token})`, swatchStyle: 'outline', values: settled.map((r) => r?.lifecycle_expired_count ?? null), format: count }
		],
		notMeasured: 'No observation',
		notMeasuredAt: calendar.map((d, idx) => commonNotMeasuredReason(d, settled[idx], lostDays, true))
	});
	return { geometry, readout };
}
