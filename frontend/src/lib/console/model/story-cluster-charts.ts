/** Build synchronized run/day projections, geometry, and readouts across the 5 StoryClusters tabs. */
import { dateSeries, type SeriesGeometry, type SeriesInput, type SeriesPoint } from '../../charts/d3/dateSeries';
import type { ModelRule } from '../../charts/d3/model-rule';
import { partsOfOne, type PartsGeometry } from '../../charts/d3/partsOfOne';
import type { Frame } from '../../charts/frame';
import { factsOf, readoutOf, type FactInput, type Readout, type ReadoutFacts } from '../../charts/readout';
import type { ChartToken } from '../../charts/theme';
import type { Row } from '../../data/ledger';
import { isDay } from '../../data/slice-shapes';
import { clockUtc, longDate, shortDate } from '../../format';
import { formatNumber, type NumberFormatConfig } from '../../number-format';
import {
	projectRunDaySeries, RUN_GRAIN_COLLAPSE_DAYS, type RunDayGrain, type RunDaySeries
} from '../project-run-day-series';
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

export interface StoryClusterSlot {
	readonly key: string;
	readonly day: string;
	readonly columnLabel: string;
	readonly item: StoryClusterPlotItem | null;
}

export interface StoryClusterSelection {
	readonly day: string;
	readonly item: StoryClusterPlotItem | null;
}

export interface StoryClusterRunDayView extends RunDaySeries<GroupingReading, StoryClusterPlotItem> {
	readonly slots: readonly StoryClusterSlot[];
	readonly settledDays: readonly GroupingReading[];
	readonly bySettledDay: ReadonlyMap<string, GroupingReading>;
	readonly hasPerRunEvidence: boolean;
	readonly hasUpgradedRollups: boolean;
	readonly legacyOnlyCount: number;
	readonly firstUpgradedDate: string | null;
}

export interface PartsBuildResult {
	readonly geometry: PartsGeometry | null;
	readonly readout: ReadoutFacts[];
	readonly activeIndex: number;
	readonly totals: readonly number[];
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
	anchor_vetoed: { label: 'Conflicting-detail vetoes', isMergeStratum: false },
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

function cacheMissesOf(row: GroupingReading): number | null {
	if (row.vector_cache_hits === null && row.vector_cache_misses === null) return null;
	if (row.vector_cache_misses !== null) return row.vector_cache_misses;
	return Math.max(0, row.items_grouping_eligible * 2 - (row.vector_cache_hits ?? 0));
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
		dayCacheHits: run.vector_cache_hits !== null || run.vector_cache_misses !== null ? (run.vector_cache_hits ?? 0) : null,
		dayCacheMisses: cacheMissesOf(run),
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
		const misses = cacheMissesOf(run);
		if (misses !== null) {
			hasCache = true;
			cacheHits += run.vector_cache_hits ?? 0;
			cacheMisses += misses;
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

function formatSlotColumnLabel(item: StoryClusterPlotItem | null, day: string): string {
	if (item === null || item.kind === 'day') return `${shortDate(day)} UTC`;
	const rev = item.reading.observation_revision ?? item.indexInDay + 1;
	const at = item.reading.observed_at_utc ? clockUtc(item.reading.observed_at_utc) : null;
	if (item.runsInDay > 1) {
		return at !== null ? `${shortDate(day)} UTC, rev ${rev} (${at})` : `${shortDate(day)} UTC, rev ${rev}`;
	}
	if (at !== null && item.reading.observation_revision !== null && !item.reading.from_legacy_grouping) {
		return `${shortDate(day)} UTC (${at}, rev ${rev})`;
	}
	return at !== null ? `${shortDate(day)} UTC (${at})` : `${shortDate(day)} UTC`;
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
	const calendarSet = new Set(calendar);
	const countsByDay = new Map<string, number>();
	for (const row of runs) {
		if (!calendarSet.has(row.date)) continue;
		countsByDay.set(row.date, (countsByDay.get(row.date) ?? 0) + 1);
	}
	// Per-run grain requires at least one UTC day in the window with >= 2 recorded runs.
	const hasPerRunEvidence = [...countsByDay.values()].some((dayCount) => dayCount >= 2);

	const projected = projectRunDaySeries({
		runs,
		calendar,
		utcDayOf: (row) => row.date,
		requestedGrain: hasPerRunEvidence ? requestedGrain : 'day',
		plotWidth,
		daySlotGutterPx: narrowWindow && plotWidth < 400 ? 2 : 4,
		minBarSlotPx: effectiveMinSlot,
		collapseAtDays: RUN_GRAIN_COLLAPSE_DAYS,
		projectRun: projectSingleRun,
		summarizeDay: summarizeClusterDay
	});

	const effectiveGrain: RunDayGrain = hasPerRunEvidence ? projected.effectiveGrain : 'day';
	const itemsByDay = new Map<string, StoryClusterPlotItem[]>();
	for (const item of projected.items) {
		const list = itemsByDay.get(item.day);
		if (list) list.push(item);
		else itemsByDay.set(item.day, [item]);
	}

	const slots: StoryClusterSlot[] = [];
	for (const day of calendar) {
		const dayItems = itemsByDay.get(day);
		if (!dayItems || dayItems.length === 0) {
			slots.push({ key: day, day, columnLabel: `${shortDate(day)} UTC`, item: null });
			continue;
		}
		if (effectiveGrain === 'run') {
			for (const item of dayItems) {
				slots.push({
					key: item.key,
					day,
					columnLabel: formatSlotColumnLabel(item, day),
					item
				});
			}
		} else {
			const dayItem = dayItems[0]!;
			slots.push({
				key: day,
				day,
				columnLabel: formatSlotColumnLabel(dayItem, day),
				item: dayItem
			});
		}
	}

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
		effectiveGrain,
		slots,
		settledDays,
		bySettledDay,
		hasPerRunEvidence,
		hasUpgradedRollups: upgradedDays.length > 0,
		legacyOnlyCount,
		firstUpgradedDate: upgradedDays[0]?.date ?? null
	};
}

export function formatClusterSelectionHeading(
	item: StoryClusterPlotItem | null,
	fallbackDay?: string | null
): string {
	if (item === null) {
		return fallbackDay ? `${longDate(fallbackDay)} UTC - no observation` : 'No recorded observation in this window';
	}
	const rev = item.reading.observation_revision;
	const at = item.reading.observed_at_utc ? clockUtc(item.reading.observed_at_utc) : null;
	if (item.runsInDay <= 1) {
		if (at !== null && rev !== null && !item.reading.from_legacy_grouping) {
			return `${longDate(item.day)} UTC (${at}, rev ${rev})`;
		}
		if (at !== null) return `${longDate(item.day)} UTC (${at})`;
		if (rev !== null && !item.reading.from_legacy_grouping) {
			return `${longDate(item.day)} UTC (rev ${rev})`;
		}
		return `${longDate(item.day)} UTC`;
	}
	if (item.kind === 'run') {
		const shownRev = rev ?? item.indexInDay + 1;
		const timePart = at !== null ? `, ${at}` : '';
		return `${longDate(item.day)} UTC (rev ${shownRev} of ${item.runsInDay}${timePart})`;
	}
	const timePart = at !== null ? `${at}, ` : '';
	return `${longDate(item.day)} UTC (${timePart}${item.runsInDay} revisions)`;
}

export function formatJudgeSelectionHeading(
	reading: JudgePurityReading | null,
	fallbackDay?: string | null
): string {
	if (reading === null) {
		return fallbackDay ? `${longDate(fallbackDay)} UTC - no Judge run` : 'No nightly Judge observation in this window';
	}
	return `${longDate(reading.date)} UTC (nightly Judge)`;
}

export function buildRecipeChangeRule(
	settledDays: readonly GroupingReading[],
	isMeasured: (row: GroupingReading) => boolean = () => true,
	includeEmptyNote = true
): ModelRule {
	const measured = settledDays.filter(isMeasured);
	const changes = measured.flatMap((row, index) =>
		index > 0 && row.recipe_sha256 !== measured[index - 1]!.recipe_sha256
			? [{ date: row.date, kind: 'settings' as const, words: SETUP_CHANGE_WORDS }]
			: []
	);
	return {
		note: changes.length === 0 && includeEmptyNote && measured.length > 1
			? 'No grouping setup changed across measured dates in this window.'
			: null,
		changes
	};
}

export function buildJudgeChangeRule(
	readings: readonly JudgePurityReading[],
	isMeasured: (row: JudgePurityReading) => boolean = () => true,
	includeEmptyNote = true
): ModelRule {
	const measured = readings.filter(isMeasured);
	const changes = measured.flatMap((row, index) =>
		index > 0 &&
		row.judgeModel !== null &&
		measured[index - 1]!.judgeModel !== null &&
		row.judgeModel !== measured[index - 1]!.judgeModel
			? [{ date: row.date, kind: 'checker' as const, words: JUDGE_CHANGE_WORDS }]
			: []
	);
	return {
		note: changes.length === 0 && includeEmptyNote && measured.length > 1
			? 'No judge model changed across measured nights in this window.'
			: null,
		changes
	};
}

export function buildClusterMetricPoints(
	_calendar: readonly string[],
	view: StoryClusterRunDayView,
	readValue: (row: GroupingReading) => number | null
): SeriesPoint[] {
	const runMode = view.effectiveGrain === 'run';
	return view.slots.map((slot) => ({
		date: slot.day,
		...(runMode ? { key: slot.key } : {}),
		value: slot.item === null ? null : readValue(slot.item.reading)
	}));
}

function buildSlotPoints(
	view: StoryClusterRunDayView,
	readItemValue: (item: StoryClusterPlotItem) => number | null
): SeriesPoint[] {
	const runMode = view.effectiveGrain === 'run';
	return view.slots.map((slot) => ({
		date: slot.day,
		...(runMode ? { key: slot.key } : {}),
		value: slot.item === null ? null : readItemValue(slot.item)
	}));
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
	rule?: ModelRule;
}): { geometry: SeriesGeometry | null; readout: Readout; rule: ModelRule } {
	const { calendar, view, lostDays, frame, density, numberFormat } = input;
	const scopedRule = input.rule ?? buildRecipeChangeRule(view.settledDays, (r) => r.items_grouping_eligible > 0);
	const count = (value: number) => formatNumber(value, numberFormat, { exact: true });
	const groupedSeries: SeriesInput = {
		label: 'Articles in story groups',
		token: '--chart-measure',
		points: buildClusterMetricPoints(calendar, view, (row) =>
			row.items_grouping_eligible > 0 ? groupedArticles(row) : null
		)
	};
	const largestSeries: SeriesInput = {
		label: 'Largest story group',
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
		rule: scopedRule
	});

	const slotReadings = view.slots.map((slot) => slot.item?.reading);
	const readout = readoutOf({
		type: 'dateSeries',
		columns: view.slots.map((slot) => slot.columnLabel),
		resting: 'newest',
		series: [
			{
				label: groupedSeries.label,
				swatch: `var(${groupedSeries.token})`,
				values: slotReadings.map((row) =>
					row !== undefined && row.items_grouping_eligible > 0 ? groupedArticles(row) : null
				),
				format: count
			},
			{
				label: largestSeries.label,
				swatch: `var(${largestSeries.token})`,
				swatchStyle: 'outline',
				values: slotReadings.map((row) =>
					row !== undefined && row.items_grouping_eligible > 0 ? row.largest_group_size : null
				),
				format: count
			},
			{ label: 'Published', swatch: null, values: slotReadings.map((row) => row?.items_published ?? null), format: count },
			{ label: 'Assessed', swatch: null, values: slotReadings.map((row) => row?.items_grouping_eligible ?? null), format: count },
			{ label: 'Story groups', swatch: null, values: slotReadings.map((row) => row !== undefined && row.items_grouping_eligible > 0 ? row.groups_with_folds : null), format: count },
			...(view.hasUpgradedRollups
				? [
						{
							label: 'Corroborating outlets',
							swatch: null,
							values: slotReadings.map((row) => row?.faithful_outlet_coverage_sum ?? null),
							format: count
						},
						{
							label: 'Outlets across groups',
							swatch: null,
							values: slotReadings.map((row) => row?.total_outlet_coverage_sum ?? null),
							format: count
						}
					]
				: [])
		],
		notMeasured: 'No observation',
		notMeasuredAt: view.slots.map((slot, idx) => commonNotMeasuredReason(slot.day, slotReadings[idx], lostDays, false)),
		events: {
			lines: view.slots.map((_slot, idx) => {
				const lines = [];
				const row = slotReadings[idx];
				if (row !== undefined && !hasUpgradedClusterRollup(row) && view.hasUpgradedRollups) {
					lines.push({ label: 'Record scope', value: 'Not recorded before schema update', swatch: 'var(--color-text-tertiary)' });
				}
				return lines;
			})
		}
	});

	return { geometry, readout, rule: scopedRule };
}

interface SelectedPartsRows {
	readonly rows: readonly { key: string; day: string; label: string; reading: GroupingReading }[];
	readonly activeIndex: number;
}

function selectPartsItems(
	view: StoryClusterRunDayView,
	activeItem: StoryClusterPlotItem | null
): SelectedPartsRows {
	const upgraded = view.items.filter((item) => hasUpgradedClusterRollup(item.reading));
	if (upgraded.length === 0) return { rows: [], activeIndex: 0 };
	const labelOf = (item: StoryClusterPlotItem) =>
		item.kind === 'run' && item.runsInDay > 1
			? `${shortDate(item.day)} r${item.reading.observation_revision ?? item.indexInDay + 1}`
			: `${shortDate(item.day)} UTC`;

	if (upgraded.length <= 8) {
		const rows = upgraded.map((item) => ({
			key: item.key,
			day: item.day,
			label: labelOf(item),
			reading: item.reading
		}));
		let activeIndex = rows.length - 1;
		if (activeItem !== null) {
			const exact = rows.findIndex((entry) => entry.key === activeItem.key);
			if (exact >= 0) activeIndex = exact;
			else {
				const sameDay = rows.findLastIndex((entry) => entry.day === activeItem.day);
				if (sameDay >= 0) activeIndex = sameDay;
			}
		}
		return { rows, activeIndex };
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
	return {
		rows: [
			{ key: chosen.key, day: chosen.day, label: labelOf(chosen), reading: chosen.reading },
			{ key: '__window__', day: chosen.day, label: `Window (${upgraded.length})`, reading: pooled }
		],
		activeIndex: 0
	};
}

function buildFilteredParts(input: {
	selected: SelectedPartsRows;
	defs: readonly { label: string; token: ChartToken; pick: (r: GroupingReading) => number }[];
	extraFacts?: (r: GroupingReading) => FactInput[];
	emptyNote: string;
	numberFormat: NumberFormatConfig;
}): PartsBuildResult {
	const { selected, defs, extraFacts, emptyNote, numberFormat } = input;
	const { rows, activeIndex } = selected;
	if (rows.length === 0) return { geometry: null, readout: [], activeIndex: 0, totals: [] };
	const count = (value: number) => formatNumber(value, numberFormat, { exact: true });

	// Omit legend series whose values are 0 across all rows in the window.
	const activeDefs = defs.filter((def) => rows.some((entry) => def.pick(entry.reading) > 0));
	if (activeDefs.length === 0) return { geometry: null, readout: [], activeIndex: 0, totals: [] };

	const order = activeDefs.map((def) => def.label);
	const tokens = activeDefs.map((def) => def.token);
	const totals = rows.map((entry) => activeDefs.reduce((sum, def) => sum + def.pick(entry.reading), 0));
	const geometry = partsOfOne(
		rows.map((entry) => ({
			label: entry.label,
			parts: activeDefs.map((def) => ({ label: def.label, value: def.pick(entry.reading) }))
		})),
		{ order, tokens, overlapping: false }
	);

	const readout = rows.map((entry) =>
		factsOf(
			entry.label,
			[
				...activeDefs.map((def) => ({
					label: def.label,
					value: def.pick(entry.reading),
					format: count,
					swatch: `var(${def.token})`
				})),
				...(extraFacts ? extraFacts(entry.reading) : [])
			],
			emptyNote
		)
	);
	return { geometry, readout, activeIndex, totals };
}

export function buildOutletMixParts(
	view: StoryClusterRunDayView,
	activeItem: StoryClusterPlotItem | null,
	numberFormat: NumberFormatConfig
): PartsBuildResult {
	const count = (value: number) => formatNumber(value, numberFormat, { exact: true });
	const selected = selectPartsItems(view, activeItem);
	const hasBoilerplate = selected.rows.some((r) => (r.reading.boilerplate_collapsed_groups ?? 0) > 0);
	return buildFilteredParts({
		selected,
		defs: [
			{ label: 'Multi-outlet groups', token: '--chart-1', pick: (r) => r.multi_outlet_groups_today ?? 0 },
			{ label: 'Single-outlet groups', token: '--chart-2', pick: (r) => r.same_outlet_only_groups_today ?? 0 }
		],
		extraFacts: (r) => [
			...(hasBoilerplate
				? [{ label: 'Repeated wire summaries', value: r.boilerplate_collapsed_groups, format: count, swatch: null }]
				: []),
			{ label: 'Corroborating outlets', value: r.faithful_outlet_coverage_sum, format: count, swatch: null },
			{ label: 'Outlets across groups', value: r.total_outlet_coverage_sum, format: count, swatch: null }
		],
		emptyNote: 'No multi-article groups.',
		numberFormat
	});
}

export function buildContinuitySkipsParts(
	view: StoryClusterRunDayView,
	activeItem: StoryClusterPlotItem | null,
	numberFormat: NumberFormatConfig
): PartsBuildResult {
	const count = (value: number) => formatNumber(value, numberFormat, { exact: true });
	const selected = selectPartsItems(view, activeItem);
	return buildFilteredParts({
		selected,
		defs: [
			{ label: 'Linked to earlier 36h', token: '--chart-1', pick: (r) => r.items_linked_earlier_36h ?? 0 },
			{ label: 'Skipped, missing time', token: '--chart-5', pick: (r) => r.items_skipped_missing_time ?? 0 },
			{ label: 'Skipped, other', token: '--chart-6', pick: (r) => r.items_skipped_other ?? 0 }
		],
		extraFacts: (r) => [
			{ label: 'Groups linked to earlier 36h', value: r.groups_with_earlier_outlets_36h, format: count, swatch: null }
		],
		emptyNote: 'Zero 36h links or skips.',
		numberFormat
	});
}

export function buildCohesionCorridorChart(input: {
	calendar: readonly string[];
	view: StoryClusterRunDayView;
	lostDays: ReadonlySet<string>;
	frame: Frame;
	density: number;
	numberFormat: NumberFormatConfig;
	rule?: ModelRule;
	committedFloor: number;
}): { geometry: SeriesGeometry | null; readout: Readout; rule: ModelRule } {
	const { calendar, view, lostDays, frame, density, numberFormat, committedFloor } = input;
	const scopedRule = buildRecipeChangeRule(view.settledDays, (r) => r.grouped_centroid_mean_cosine !== null);
	const pctFmt = (value: number) => `${value.toFixed(1)}%`;
	const tickFmt = (value: number) => `${formatNumber(value, numberFormat, { si: false })}%`;
	const toPct = (v: number | null) => (v === null ? null : v * 100);
	const floorPct = committedFloor * 100;

	const meanSeries: SeriesInput = {
		label: 'Mean group tightness',
		token: '--chart-measure',
		points: buildClusterMetricPoints(calendar, view, (r) => toPct(r.grouped_centroid_mean_cosine))
	};
	const p10Series: SeriesInput = {
		label: '10th-percentile tightness',
		token: '--chart-2',
		points: buildClusterMetricPoints(calendar, view, (r) => toPct(r.p10_group_centroid_min_cosine))
	};
	const worstSeries: SeriesInput = {
		label: 'Weakest group tightness',
		token: '--chart-3',
		lineStyle: 'dotted',
		marker: 'open',
		points: buildClusterMetricPoints(calendar, view, (r) => toPct(r.worst_group_centroid_min_cosine))
	};

	const observedValues = [meanSeries, p10Series, worstSeries].flatMap((series) =>
		series.points.flatMap((p) => (p.value === null ? [] : [p.value]))
	);
	const hasPoints = observedValues.length > 0;
	const worstObservedPct = hasPoints ? Math.min(...observedValues) : floorPct;
	const rawLower = Math.min(floorPct - 5, worstObservedPct - 3);
	const domainLow = worstObservedPct >= 0
		? Math.max(0, Math.min(90, Math.floor(rawLower / 5) * 5))
		: Math.max(-100, Math.floor(rawLower / 5) * 5);

	const geometry = hasPoints
		? dateSeries([meanSeries, p10Series, worstSeries], {
				frame,
				density,
				valueTicks: 4,
				padding: 0.2,
				valueFormat: tickFmt,
				number_format: numberFormat,
				rule: scopedRule,
				domain: [domainLow, 100],
				rules: [{ at: floorPct, label: `Merge floor (${formatNumber(floorPct, numberFormat, { si: false })}%)` }]
			})
		: null;

	const slotReadings = view.slots.map((slot) => slot.item?.reading);
	const readout = readoutOf({
		type: 'dateSeries',
		columns: view.slots.map((slot) => slot.columnLabel),
		resting: 'newest',
		series: [
			{ label: meanSeries.label, swatch: `var(${meanSeries.token})`, values: slotReadings.map((r) => toPct(r?.grouped_centroid_mean_cosine ?? null)), format: pctFmt },
			{ label: p10Series.label, swatch: `var(${p10Series.token})`, values: slotReadings.map((r) => toPct(r?.p10_group_centroid_min_cosine ?? null)), format: pctFmt },
			{ label: worstSeries.label, swatch: `var(${worstSeries.token})`, swatchStyle: 'outline', values: slotReadings.map((r) => toPct(r?.worst_group_centroid_min_cosine ?? null)), format: pctFmt }
		],
		notMeasured: 'No observation',
		notMeasuredAt: view.slots.map((slot, idx) => {
			const base = commonNotMeasuredReason(slot.day, slotReadings[idx], lostDays, true);
			if (base !== null) return base;
			const row = slotReadings[idx];
			if (row !== undefined && row.groups_with_folds === 0) return 'No multi-article groups';
			return null;
		})
	});
	return { geometry, readout, rule: scopedRule };
}

export function buildSilhouetteDbcvChart(input: {
	calendar: readonly string[];
	view: StoryClusterRunDayView;
	lostDays: ReadonlySet<string>;
	frame: Frame;
	density: number;
	numberFormat: NumberFormatConfig;
	rule?: ModelRule;
}): { geometry: SeriesGeometry | null; readout: Readout; rule: ModelRule } {
	const { calendar, view, lostDays, frame, density, numberFormat } = input;
	const scopedRule = buildRecipeChangeRule(
		view.settledDays,
		(r) => r.silhouette_grouped !== null || r.silhouette_all !== null || r.dbcv_index !== null,
		false
	);
	const pctFmt = (value: number) => `${value.toFixed(1)}%`;
	const tickFmt = (value: number) => `${formatNumber(value, numberFormat, { si: false })}%`;
	const toPct = (v: number | null) => (v === null ? null : v * 100);

	const groupedSil: SeriesInput = {
		label: 'Grouped separation',
		token: '--chart-measure',
		points: buildClusterMetricPoints(calendar, view, (r) => toPct(r.silhouette_grouped))
	};
	const allSil: SeriesInput = {
		label: 'All-article separation',
		token: '--chart-8',
		lineStyle: 'dotted',
		marker: 'open',
		points: buildClusterMetricPoints(calendar, view, (r) => toPct(r.silhouette_all))
	};
	const dbcv: SeriesInput = {
		label: 'Density separation',
		token: '--chart-1',
		points: buildClusterMetricPoints(calendar, view, (r) => toPct(r.dbcv_index))
	};

	const hasPoints = [groupedSil, allSil, dbcv].some((s) =>
		s.points.some((p) => p.value !== null)
	);
	const geometry = hasPoints
		? dateSeries([groupedSil, allSil, dbcv], {
				frame,
				density,
				valueTicks: 4,
				padding: 0.2,
				minimumCeiling: 30,
				valueFormat: tickFmt,
				number_format: numberFormat,
				rule: scopedRule,
				rules: [
					{ at: 25, label: 'Separation target (25%)' },
					{ at: 15, label: 'Density target (15%)' }
				]
			})
		: null;

	const slotReadings = view.slots.map((slot) => slot.item?.reading);
	const readout = readoutOf({
		type: 'dateSeries',
		columns: view.slots.map((slot) => slot.columnLabel),
		resting: 'newest',
		series: [
			{ label: groupedSil.label, swatch: `var(${groupedSil.token})`, values: slotReadings.map((r) => toPct(r?.silhouette_grouped ?? null)), format: pctFmt },
			{ label: allSil.label, swatch: `var(${allSil.token})`, swatchStyle: 'outline', values: slotReadings.map((r) => toPct(r?.silhouette_all ?? null)), format: pctFmt },
			{ label: dbcv.label, swatch: `var(${dbcv.token})`, values: slotReadings.map((r) => toPct(r?.dbcv_index ?? null)), format: pctFmt }
		],
		notMeasured: 'No observation',
		notMeasuredAt: view.slots.map((slot, idx) => {
			const base = commonNotMeasuredReason(slot.day, slotReadings[idx], lostDays, true);
			if (base !== null) return base;
			const row = slotReadings[idx];
			if (row !== undefined && row.silhouette_grouped === null && row.silhouette_all === null && row.dbcv_index === null) {
				return 'Fewer than 2 groups';
			}
			return null;
		})
	});
	return { geometry, readout, rule: scopedRule };
}

export function buildSingleGeometryTrend(input: {
	calendar: readonly string[];
	view: StoryClusterRunDayView;
	lostDays: ReadonlySet<string>;
	frame: Frame;
	density: number;
	numberFormat: NumberFormatConfig;
	rule?: ModelRule;
	label: string;
	token: ChartToken;
	readValue: (row: GroupingReading) => number | null;
	nullReason: string;
	integerTicks?: boolean;
	minimumCeiling?: number;
	rules?: readonly { at: number; label: string }[];
	digits?: number;
	includeEmptyRuleNote?: boolean;
	valueFormat?: (value: number) => string;
	readoutFormat?: (value: number) => string;
}): { geometry: SeriesGeometry | null; readout: Readout; rule: ModelRule } {
	const {
		calendar, view, lostDays, frame, density, numberFormat, label, token,
		readValue, nullReason, integerTicks, minimumCeiling, rules, digits = 2,
		includeEmptyRuleNote = false, valueFormat, readoutFormat
	} = input;
	const scopedRule = buildRecipeChangeRule(view.settledDays, (r) => readValue(r) !== null, includeEmptyRuleNote);
	const defaultTickFmt = integerTicks
		? (value: number) => formatNumber(Math.round(value), numberFormat, { exact: true })
		: undefined;
	const fmt = readoutFormat ?? ((value: number) =>
		integerTicks ? formatNumber(Math.round(value), numberFormat, { exact: true }) : value.toFixed(digits));
	const series: SeriesInput = {
		label,
		token,
		points: buildClusterMetricPoints(calendar, view, readValue)
	};
	const hasPoints = series.points.some((p) => p.value !== null);
	const resolvedTickFmt = valueFormat ?? defaultTickFmt;
	const geometry = hasPoints
		? dateSeries([series], {
				frame,
				density,
				valueTicks: 4,
				padding: 0.2,
				number_format: numberFormat,
				rule: scopedRule,
				...(resolvedTickFmt === undefined ? {} : { valueFormat: resolvedTickFmt }),
				...(integerTicks ? { integerTicks: true } : {}),
				...(minimumCeiling !== undefined ? { minimumCeiling } : {}),
				...(rules !== undefined ? { rules } : {})
			})
		: null;
	const slotReadings = view.slots.map((slot) => slot.item?.reading);
	const readout = readoutOf({
		type: 'dateSeries',
		columns: view.slots.map((slot) => slot.columnLabel),
		resting: 'newest',
		series: [
			{ label, swatch: `var(${token})`, values: slotReadings.map((r) => (r === undefined ? null : readValue(r))), format: fmt }
		],
		notMeasured: 'No observation',
		notMeasuredAt: view.slots.map((slot, idx) => {
			const base = commonNotMeasuredReason(slot.day, slotReadings[idx], lostDays, true);
			if (base !== null) return base;
			const row = slotReadings[idx];
			if (row !== undefined && readValue(row) === null) return nullReason;
			return null;
		})
	});
	return { geometry, readout, rule: scopedRule };
}

export function buildAcceptedMergesParts(
	view: StoryClusterRunDayView,
	activeItem: StoryClusterPlotItem | null,
	numberFormat: NumberFormatConfig
): PartsBuildResult {
	const selected = selectPartsItems(view, activeItem);
	return buildFilteredParts({
		selected,
		defs: [
			{ label: 'Headline match', token: '--chart-1', pick: (r) => r.merges_by_headline ?? 0 },
			{ label: 'Pairwise similarity', token: '--chart-2', pick: (r) => r.merges_by_singleton_cosine ?? 0 },
			{ label: 'Group-centre guard', token: '--chart-5', pick: (r) => r.merges_by_centroid_guard ?? 0 },
			{ label: 'Relaxed title', token: '--chart-6', pick: (r) => r.merges_by_title_relax ?? 0 }
		],
		emptyNote: 'Zero Stage-1 merges.',
		numberFormat
	});
}

export function buildGuardVetoesParts(
	view: StoryClusterRunDayView,
	activeItem: StoryClusterPlotItem | null,
	numberFormat: NumberFormatConfig
): PartsBuildResult {
	const selected = selectPartsItems(view, activeItem);
	return buildFilteredParts({
		selected,
		defs: [
			{ label: 'Conflicting event details', token: '--chart-3', pick: (r) => r.merges_vetoed_anchor ?? 0 },
			{ label: 'Same-outlet margin', token: '--chart-5', pick: (r) => r.merges_vetoed_same_outlet ?? 0 },
			{ label: 'Group diameter cap', token: '--chart-6', pick: (r) => r.merges_vetoed_diameter ?? 0 }
		],
		emptyNote: 'Zero candidate pairs vetoed.',
		numberFormat
	});
}

export function buildStage2OutcomesChart(input: {
	calendar: readonly string[];
	view: StoryClusterRunDayView;
	lostDays: ReadonlySet<string>;
	frame: Frame;
	density: number;
	numberFormat: NumberFormatConfig;
	rule?: ModelRule;
}): { geometry: SeriesGeometry | null; readout: Readout; rule: ModelRule; deferredOnly: boolean } {
	const { view, lostDays, frame, density, numberFormat } = input;
	const count = (value: number) => formatNumber(value, numberFormat, { exact: true });
	const scopedRule = buildRecipeChangeRule(
		view.settledDays,
		(r) =>
			(r.merges_verified_same_event ?? 0) +
				(r.merges_deferred_stage2 ?? 0) +
				(r.merges_rejected_different_event ?? 0) >
			0,
		false
	);

	const candidates: readonly { label: string; token: ChartToken; pick: (r: GroupingReading) => number | null }[] = [
		{ label: 'Verified same event', token: '--chart-1', pick: (r) => r.merges_verified_same_event },
		{ label: 'Deferred without live check', token: '--chart-2', pick: (r) => r.merges_deferred_stage2 },
		{ label: 'Rejected different event', token: '--chart-3', pick: (r) => r.merges_rejected_different_event }
	];

	const activeDefs = candidates.filter((def) =>
		view.slots.some((slot) => slot.item !== null && (def.pick(slot.item.reading) ?? 0) > 0)
	);
	const hasLiveVerdict = view.slots.some(
		(slot) =>
			slot.item !== null &&
			((slot.item.reading.merges_verified_same_event ?? 0) > 0 ||
				(slot.item.reading.merges_rejected_different_event ?? 0) > 0)
	);
	const deferredOnly = activeDefs.length > 0 && !hasLiveVerdict;

	const seriesList: SeriesInput[] = activeDefs.map((def) => ({
		label: def.label,
		token: def.token,
		points: buildSlotPoints(view, (item) => def.pick(item.reading))
	}));

	// Render concise EmptyState when all Stage-2 counts across the window are 0.
	const geometry =
		seriesList.length > 0
			? dateSeries(seriesList, {
					frame,
					stacked: true,
					integerTicks: true,
					density,
					valueTicks: 4,
					padding: 0.24,
					number_format: numberFormat,
					rule: scopedRule
				})
			: null;

	const slotReadings = view.slots.map((slot) => slot.item?.reading);
	const readout = readoutOf({
		type: 'dateSeries',
		columns: view.slots.map((slot) => slot.columnLabel),
		resting: 'newest',
		series: activeDefs.map((def) => ({
			label: def.label,
			swatch: `var(${def.token})`,
			values: slotReadings.map((r) => (r === undefined ? null : def.pick(r))),
			format: count
		})),
		notMeasured: 'No observation',
		notMeasuredAt: view.slots.map((slot, idx) => commonNotMeasuredReason(slot.day, slotReadings[idx], lostDays, true))
	});
	return { geometry, readout, rule: scopedRule, deferredOnly };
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
	const hasStratified = readings.some((r) => r.estimatedFalseMergeRate !== null || r.estimatedMissedMergeRate !== null);
	const errorRule = buildJudgeChangeRule(
		readings,
		(r) => r.estimatedFalseMergeRate !== null || r.estimatedMissedMergeRate !== null,
		true
	);
	const sampleRule = buildJudgeChangeRule(
		readings,
		(r) => r.samplePrecision !== null || r.sampleRecall !== null || r.sampleF05 !== null,
		!hasStratified
	);
	const pctFmt = (v: number) => `${v.toFixed(1)}%`;
	const tickFmt = (v: number) => `${formatNumber(v, numberFormat, { si: false })}%`;
	const count = (v: number) => formatNumber(v, numberFormat, { exact: true });

	const falseMergeSeries: SeriesInput = {
		label: 'False-merge rate',
		token: '--chart-3',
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
				valueFormat: tickFmt,
				number_format: numberFormat,
				rule: errorRule,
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
		label: 'Judge precision',
		token: '--chart-1',
		points: calendar.map((date) => {
			const v = byDay.get(date)?.samplePrecision;
			return { date, value: v != null ? v * 100 : null };
		})
	};
	const recallSeries: SeriesInput = {
		label: 'Judge recall',
		token: '--chart-2',
		points: calendar.map((date) => {
			const v = byDay.get(date)?.sampleRecall;
			return { date, value: v != null ? v * 100 : null };
		})
	};
	const f05Series: SeriesInput = {
		label: 'Judge precision-weighted score',
		token: '--chart-5',
		lineStyle: 'dotted',
		marker: 'open',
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
				valueFormat: tickFmt,
				number_format: numberFormat,
				rule: sampleRule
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
	const strataDefs: readonly { label: string; token: ChartToken; pick: (s: DecisionStratumSummary) => number }[] = [
		{ label: 'Same event (agreed)', token: '--chart-1', pick: (s) => s.yes },
		{ label: 'Different event (agreed)', token: '--chart-3', pick: (s) => s.no },
		{ label: 'Unclear or split', token: '--chart-8', pick: (s) => s.other }
	];
	const activeStrataDefs = strataDefs.filter((def) => strataRows.some((s) => def.pick(s) > 0));
	const strataGeometry =
		strataRows.length > 0 && activeStrataDefs.length > 0
			? partsOfOne(
					strataRows.map((entry) => ({
						label: entry.label,
						parts: activeStrataDefs.map((def) => ({ label: def.label, value: def.pick(entry) }))
					})),
					{
						order: activeStrataDefs.map((def) => def.label),
						tokens: activeStrataDefs.map((def) => def.token),
						overlapping: false
					}
				)
			: null;
	const strataReadout = strataRows.map((entry) =>
		factsOf(
			entry.label,
			[
				...activeStrataDefs.map((def) => ({
					label: def.label,
					value: def.pick(entry),
					format: count,
					swatch: `var(${def.token})`
				})),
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
	rule?: ModelRule;
}): {
	geometry: SeriesGeometry | null;
	readout: Readout;
	rule: ModelRule;
	peakSeconds: number | null;
	peakDate: string | null;
	budgetSharePct: number | null;
} {
	const { view, lostDays, frame, density, numberFormat } = input;
	const scopedRule = buildRecipeChangeRule(view.settledDays, (r) => runTotalMs(r) !== null);
	const secFmt = (v: number) => `${v.toFixed(2)} s`;
	const tickFmt = (v: number) => formatNumber(v, numberFormat, { si: false });

	const latencyReadingOf = (item: StoryClusterPlotItem): GroupingReading =>
		view.effectiveGrain === 'run' ? item.reading : item.peakLatencyReading;

	let peakSeconds: number | null = null;
	let peakDate: string | null = null;
	for (const slot of view.slots) {
		if (slot.item === null) continue;
		const total = runTotalMs(latencyReadingOf(slot.item));
		if (total !== null) {
			const sec = total / 1000;
			if (peakSeconds === null || sec >= peakSeconds) {
				peakSeconds = sec;
				peakDate = slot.day;
			}
		}
	}

	const stageDefs: readonly { label: string; token: ChartToken; pick: (r: GroupingReading) => number | null }[] = [
		{ label: 'Encoding', token: '--chart-1', pick: (r) => (r.encode_elapsed_ms != null ? r.encode_elapsed_ms / 1000 : null) },
		{ label: 'Clustering and guards', token: '--chart-2', pick: (r) => (r.cluster_elapsed_ms != null ? r.cluster_elapsed_ms / 1000 : null) },
		{ label: 'Stage-2 verification', token: '--chart-6', pick: (r) => (r.verify_elapsed_ms != null ? r.verify_elapsed_ms / 1000 : null) }
	];
	const activeDefs = stageDefs.filter((def) =>
		view.slots.some((slot) => slot.item !== null && (def.pick(latencyReadingOf(slot.item)) ?? 0) > 0)
	);
	const plottedDefs = activeDefs.length > 0 ? activeDefs : stageDefs;

	const seriesList: SeriesInput[] = plottedDefs.map((def) => ({
		label: def.label,
		token: def.token,
		points: buildSlotPoints(view, (item) => def.pick(latencyReadingOf(item)))
	}));

	const guideRules =
		peakSeconds !== null && peakSeconds >= 180
			? [{ at: RETRY_BUDGET_SECONDS, label: 'Retry budget (900 s)' }]
			: peakSeconds !== null && peakSeconds >= 10
				? [{ at: STAGE2_GATE_SECONDS, label: 'Stage-2 gate (45 s)' }]
				: [];

	const geometry =
		peakSeconds !== null
			? dateSeries(seriesList, {
					frame,
					stacked: true,
					markBarZeros: peakSeconds === 0,
					density,
					valueTicks: 4,
					padding: 0.24,
					valueFormat: tickFmt,
					number_format: numberFormat,
					rule: scopedRule,
					...(guideRules.length > 0 ? { rules: guideRules } : {})
				})
			: null;

	const slotItems = view.slots.map((slot) => slot.item);
	const hasMultiRunDays = view.effectiveGrain === 'day' && slotItems.some((it) => it !== null && it.runsInDay > 1);
	const readout = readoutOf({
		type: 'dateSeries',
		columns: view.slots.map((slot) => slot.columnLabel),
		resting: 'newest',
		series: [
			...plottedDefs.map((def) => ({
				label: def.label,
				swatch: `var(${def.token})`,
				values: slotItems.map((it) => (it === null ? null : def.pick(latencyReadingOf(it)))),
				format: secFmt
			})),
			...(hasMultiRunDays
				? [
						{
							label: 'Day total across runs',
							swatch: null,
							values: slotItems.map((it) => (it?.dayTotalLatencyMs != null ? it.dayTotalLatencyMs / 1000 : null)),
							format: secFmt
						}
					]
				: [])
		],
		notMeasured: 'No observation',
		notMeasuredAt: view.slots.map((slot, idx) => commonNotMeasuredReason(slot.day, slotItems[idx]?.reading, lostDays, true))
	});

	return {
		geometry,
		readout,
		rule: scopedRule,
		peakSeconds,
		peakDate,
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
	rule?: ModelRule;
}): { geometry: SeriesGeometry | null; readout: Readout; rule: ModelRule } {
	const { view, lostDays, frame, density, numberFormat } = input;
	const count = (v: number) => formatNumber(v, numberFormat, { exact: true });
	const scopedRule = buildRecipeChangeRule(
		view.settledDays,
		(r) => r.vector_cache_hits !== null || r.vector_cache_misses !== null,
		false
	);

	const hasAny = view.slots.some((slot) => slot.item?.dayCacheHits != null);
	const hasCachedPositive = view.slots.some((slot) => (slot.item?.dayCacheHits ?? 0) > 0);
	const hasFreshPositive = view.slots.some((slot) => (slot.item?.dayCacheMisses ?? 0) > 0);
	const hasPositive = hasCachedPositive || hasFreshPositive;

	const cachedSeries: SeriesInput = {
		label: 'Cached vectors',
		token: '--chart-prompt-cached',
		points: buildSlotPoints(view, (item) => item.dayCacheHits)
	};
	const freshSeries: SeriesInput = {
		label: 'Fresh encodings',
		token: '--chart-measure',
		points: buildSlotPoints(view, (item) => item.dayCacheMisses)
	};

	const activeSeries: SeriesInput[] = [];
	if (hasCachedPositive || !hasPositive) activeSeries.push(cachedSeries);
	if (hasFreshPositive || !hasPositive) activeSeries.push(freshSeries);

	const geometry = hasAny
		? dateSeries(activeSeries, {
				frame,
				stacked: true,
				markBarZeros: !hasPositive,
				integerTicks: true,
				density,
				valueTicks: 4,
				padding: 0.24,
				number_format: numberFormat,
				rule: scopedRule
			})
		: null;

	const slotItems = view.slots.map((slot) => slot.item);
	const readout = readoutOf({
		type: 'dateSeries',
		columns: view.slots.map((slot) => slot.columnLabel),
		resting: 'newest',
		series: [
			{
				label: cachedSeries.label,
				swatch: hasCachedPositive || !hasPositive ? `var(${cachedSeries.token})` : null,
				values: slotItems.map((it) => it?.dayCacheHits ?? null),
				format: count
			},
			{
				label: freshSeries.label,
				swatch: hasFreshPositive || !hasPositive ? `var(${freshSeries.token})` : null,
				values: slotItems.map((it) => it?.dayCacheMisses ?? null),
				format: count
			}
		],
		notMeasured: 'No observation',
		notMeasuredAt: view.slots.map((slot, idx) => commonNotMeasuredReason(slot.day, slotItems[idx]?.reading, lostDays, true))
	});
	return { geometry, readout, rule: scopedRule };
}

export function buildUuidLifecycleChart(input: {
	calendar: readonly string[];
	view: StoryClusterRunDayView;
	lostDays: ReadonlySet<string>;
	frame: Frame;
	density: number;
	numberFormat: NumberFormatConfig;
	rule?: ModelRule;
}): { geometry: SeriesGeometry | null; readout: Readout; rule: ModelRule } {
	const { calendar, view, lostDays, frame, density, numberFormat } = input;
	const count = (v: number) => formatNumber(v, numberFormat, { exact: true });
	const scopedRule = buildRecipeChangeRule(view.settledDays, (r) => r.active_cluster_count !== null, false);
	const activeSeries: SeriesInput = {
		label: 'Active groups',
		token: '--chart-measure',
		points: buildClusterMetricPoints(calendar, view, (r) => r.active_cluster_count)
	};
	const mergedSeries: SeriesInput = {
		label: 'Merged into winner',
		token: '--chart-3',
		points: buildClusterMetricPoints(calendar, view, (r) => r.lifecycle_merged_count)
	};
	const expiredSeries: SeriesInput = {
		label: 'Expired after 36h',
		token: '--chart-8',
		lineStyle: 'dotted',
		marker: 'open',
		points: buildClusterMetricPoints(calendar, view, (r) => r.lifecycle_expired_count)
	};

	const hasAny = [activeSeries, mergedSeries, expiredSeries].some((s) =>
		s.points.some((p) => p.value !== null)
	);
	const geometry = hasAny
		? dateSeries([activeSeries, mergedSeries, expiredSeries], {
				frame,
				integerTicks: true,
				density,
				valueTicks: 4,
				padding: 0.2,
				number_format: numberFormat,
				rule: scopedRule
			})
		: null;

	const slotReadings = view.slots.map((slot) => slot.item?.reading);
	const readout = readoutOf({
		type: 'dateSeries',
		columns: view.slots.map((slot) => slot.columnLabel),
		resting: 'newest',
		series: [
			{ label: activeSeries.label, swatch: `var(${activeSeries.token})`, values: slotReadings.map((r) => r?.active_cluster_count ?? null), format: count },
			{ label: mergedSeries.label, swatch: `var(${mergedSeries.token})`, values: slotReadings.map((r) => r?.lifecycle_merged_count ?? null), format: count },
			{ label: expiredSeries.label, swatch: `var(${expiredSeries.token})`, swatchStyle: 'outline', values: slotReadings.map((r) => r?.lifecycle_expired_count ?? null), format: count }
		],
		notMeasured: 'No observation',
		notMeasuredAt: view.slots.map((slot, idx) => commonNotMeasuredReason(slot.day, slotReadings[idx], lostDays, true))
	});
	return { geometry, readout, rule: scopedRule };
}
