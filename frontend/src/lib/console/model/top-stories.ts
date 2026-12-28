/** Derive Top stories coverage, winning reasons and omission summaries for a UTC window. */
import type { ChartToken } from '../../charts/theme';
import { median } from './rows';
import {
	compareRunOrder,
	scoredFromZeroToOne,
	selectionSetup,
	type OmissionField,
	type ScoreTermField,
	type SelectedTopStoryReading,
	type SettledSelectionDay,
	type TopStoryReasonKind
} from './top-stories-rows';

export {
	OMISSION_FIELDS,
	TOP_STORIES_SELECTION_MODES,
	TOP_STORY_REASON_KINDS,
	scoredFromZeroToOne,
	selectedTopStoryReadings,
	selectionRunReadings,
	selectionSetup,
	settleSelectionDays,
	type OmissionField,
	type SelectedTopStoryReading,
	type SelectionRunReading,
	type SettledSelectionDay,
	type TopStoriesSelectionMode,
	type TopStoryReasonKind
} from './top-stories-rows';

export interface ReasonSpec {
	readonly kind: TopStoryReasonKind;
	readonly label: string;
	readonly token: ChartToken;
}

/** Fixed bottom-to-top stack order; desk fallback sits neutral on top. */
export const REASON_SPECS: readonly ReasonSpec[] = [
	{ kind: 'multi-outlet-cluster', label: 'Multi-outlet cluster', token: '--chart-1' },
	{ kind: 'shared-subject', label: 'Shared subject', token: '--chart-3' },
	{ kind: 'watchlist', label: 'Watchlist', token: '--chart-2' },
	{ kind: 'carried-by', label: 'Carried by', token: '--chart-6' },
	{ kind: 'desk-fallback', label: 'Desk fallback', token: '--chart-8' }
];

export interface OmissionSpec {
	readonly field: OmissionField;
	readonly label: string;
	readonly status: 'Quality gate' | 'Clock gate' | 'Grouping' | 'Signal' | 'Diversity cap' | 'Slot cap';
}

export const OMISSION_SPECS: readonly OmissionSpec[] = [
	{ field: 'omitted_band_low', label: 'Low confidence band', status: 'Quality gate' },
	{ field: 'omitted_truncated', label: 'Truncated source text', status: 'Quality gate' },
	{ field: 'omitted_degenerate_text', label: 'Unreadable text', status: 'Quality gate' },
	{ field: 'omitted_clock_not_feed', label: 'No feed timestamp', status: 'Clock gate' },
	{ field: 'omitted_folded_into_cluster', label: 'Folded into story cluster', status: 'Grouping' },
	{ field: 'omitted_boilerplate_cluster', label: 'Boilerplate cluster', status: 'Grouping' },
	{ field: 'omitted_no_reason', label: 'No lead signal', status: 'Signal' },
	{ field: 'omitted_desk_full', label: 'Desk cap', status: 'Diversity cap' },
	{ field: 'omitted_source_cap', label: 'Source cap', status: 'Diversity cap' },
	{ field: 'omitted_cluster_cap', label: 'Cluster cap', status: 'Diversity cap' },
	{ field: 'omitted_subject_cap', label: 'Subject cap', status: 'Diversity cap' },
	{ field: 'omitted_block_full', label: 'Top stories full', status: 'Slot cap' }
];

export function setupChangeDates(settledDays: readonly SettledSelectionDay[]): string[] {
	const dates: string[] = [];
	for (let index = 1; index < settledDays.length; index += 1) {
		if (selectionSetup(settledDays[index].settled) !== selectionSetup(settledDays[index - 1].settled)) {
			dates.push(settledDays[index].date);
		}
	}
	return dates;
}

export interface CoverageDay {
	date: string;
	leads: number | null;
	multiOutletSelected: number | null;
	multiOutletEligible: number | null;
	recallShare: number | null;
	realReasonCount: number | null;
	fromYesterday: number | null;
	yesterdayOverflow: number | null;
	pool: number | null;
	runsSettled: number | null;
	blackout: boolean;
	underLeadingMin: boolean;
	fallbackLegacy: boolean;
	earlierBlackouts: number;
	earlierFallbacks: number;
	earlierIssues: number;
}

export function topStoriesCoverageDays(
	settledDays: readonly SettledSelectionDay[],
	dates: readonly string[],
	leadingMin: number
): CoverageDay[] {
	const byDay = new Map(settledDays.map((entry) => [entry.date, entry]));
	return dates.map((date) => {
		const entry = byDay.get(date);
		if (entry === undefined) {
			return {
				date,
				leads: null,
				multiOutletSelected: null,
				multiOutletEligible: null,
				recallShare: null,
				realReasonCount: null,
				fromYesterday: null,
				yesterdayOverflow: null,
				pool: null,
				runsSettled: null,
				blackout: false,
				underLeadingMin: false,
				fallbackLegacy: false,
				earlierBlackouts: 0,
				earlierFallbacks: 0,
				earlierIssues: 0
			};
		}
		const row = entry.settled;
		const evaluated = row.items_in > 0;
		const blackout = evaluated && row.selected_count === 0;
		const underLeadingMin = evaluated && (row.under_leading_min || row.selected_count < leadingMin);
		const multiSel = evaluated ? row.selected_multi_outlet_clusters : null;
		const multiElig = evaluated ? row.eligible_multi_outlet_clusters : null;
		const recallShare =
			multiSel !== null && multiElig !== null && multiElig > 0 ? multiSel / multiElig : null;
		return {
			date,
			leads: evaluated ? row.selected_count : null,
			multiOutletSelected: multiSel,
			multiOutletEligible: multiElig,
			recallShare,
			realReasonCount: evaluated ? row.real_reason_count : null,
			fromYesterday: evaluated ? row.from_yesterday_count : null,
			yesterdayOverflow: evaluated ? row.yesterday_overflow_count : null,
			pool: row.items_in,
			runsSettled: entry.runsSettled,
			blackout,
			underLeadingMin,
			fallbackLegacy: row.selection_mode === 'fallback-legacy',
			earlierBlackouts: entry.earlierBlackouts,
			earlierFallbacks: entry.earlierFallbacks,
			earlierIssues: entry.earlierIssues
		};
	});
}

export function summarizeCoverage(settledDays: readonly SettledSelectionDay[], leadingMin: number) {
	let evaluatedDays = 0;
	let totalItemsIn = 0;
	let totalLeads = 0;
	let totalRealReason = 0;
	let totalFromYesterday = 0;
	let totalYesterdayOverflow = 0;
	let blackoutDays = 0;
	let underMinDays = 0;
	let fallbackDays = 0;
	let apiDays = 0;
	let multiOutletSelectedTotal = 0;
	let multiOutletEligibleTotal = 0;
	const leadCounts: number[] = [];

	for (const { settled: row } of settledDays) {
		totalItemsIn += row.items_in;
		if (row.selection_mode === 'fallback-legacy') fallbackDays += 1;
		else apiDays += 1;
		if (row.items_in === 0) continue;
		evaluatedDays += 1;
		totalLeads += row.selected_count;
		totalRealReason += row.real_reason_count;
		totalFromYesterday += row.from_yesterday_count;
		leadCounts.push(row.selected_count);
		if (row.selected_count === 0) blackoutDays += 1;
		if (row.under_leading_min || row.selected_count < leadingMin) underMinDays += 1;
		if (row.selection_mode === 'api') {
			totalYesterdayOverflow += row.yesterday_overflow_count!;
			multiOutletSelectedTotal += row.selected_multi_outlet_clusters!;
			multiOutletEligibleTotal += row.eligible_multi_outlet_clusters!;
		}
	}
	return {
		observedDays: settledDays.length,
		evaluatedDays,
		totalItemsIn,
		totalLeads,
		totalRealReason,
		totalFromYesterday,
		totalYesterdayOverflow,
		blackoutDays,
		underMinDays,
		fallbackDays,
		apiDays,
		multiOutletSelectedTotal,
		multiOutletEligibleTotal,
		multiOutletRecall:
			multiOutletEligibleTotal > 0 ? multiOutletSelectedTotal / multiOutletEligibleTotal : null,
		medianLeads: median(leadCounts),
		setupChanges: setupChangeDates(settledDays)
	};
}

export type ReasonDayStatus =
	| 'measured'
	| 'blackout'
	| 'gap'
	| 'fallback-legacy'
	| 'no-articles'
	| 'unobserved';

/** Medians over the leads scored from 0 to 1, so no day mixes two scales. */
export interface ScoreMedians {
	medianScore: number | null;
	medianReachTerm: number | null;
	medianTodayTerm: number | null;
	medianFreshnessTerm: number | null;
	medianArticleTerm: number | null;
	medianWatchedTerm: number | null;
}

export interface ReasonDay extends ScoreMedians {
	date: string;
	status: ReasonDayStatus;
	counts: Record<TopStoryReasonKind, number> | null;
	totalLeads: number | null;
	realSignalShare: number | null;
	medianFreshness: number | null;
	medianAgeHours: number | null;
	fromYesterday: number | null;
}

const NO_SCORES: ScoreMedians = {
	medianScore: null,
	medianReachTerm: null,
	medianTodayTerm: null,
	medianFreshnessTerm: null,
	medianArticleTerm: null,
	medianWatchedTerm: null
};

function scoreMedians(leads: readonly SelectedTopStoryReading[]): ScoreMedians {
	const scored = leads.filter(scoredFromZeroToOne);
	const term = (field: ScoreTermField) => median(nonNullNumbers(scored.map((lead) => lead[field])));
	return {
		medianScore: median(scored.map((lead) => lead.score)),
		medianReachTerm: term('reach_term'),
		medianTodayTerm: term('today_term'),
		medianFreshnessTerm: term('freshness_term'),
		medianArticleTerm: term('article_term'),
		medianWatchedTerm: term('watched_term')
	};
}

function emptyReasonCounts(): Record<TopStoryReasonKind, number> {
	return {
		'multi-outlet-cluster': 0,
		'shared-subject': 0,
		watchlist: 0,
		'carried-by': 0,
		'desk-fallback': 0
	};
}

function nonNullNumbers(values: readonly (number | null)[]): number[] {
	return values.filter((value): value is number => value !== null);
}

export function topStoriesReasonDays(
	settledDays: readonly SettledSelectionDay[],
	leadRows: readonly SelectedTopStoryReading[],
	dates: readonly string[]
) {
	const settledByDay = new Map(settledDays.map((entry) => [entry.date, entry.settled]));
	const leadsByRun = new Map<string, SelectedTopStoryReading[]>();
	const leadsByDay = new Map<string, Map<string, SelectedTopStoryReading[]>>();
	for (const row of leadRows) {
		const runKey = `${row.date}\0${row.run_id}`;
		const runList = leadsByRun.get(runKey);
		if (runList === undefined) leadsByRun.set(runKey, [row]);
		else runList.push(row);

		let dayRuns = leadsByDay.get(row.date);
		if (dayRuns === undefined) {
			dayRuns = new Map();
			leadsByDay.set(row.date, dayRuns);
		}
		const dayList = dayRuns.get(row.run_id);
		if (dayList === undefined) dayRuns.set(row.run_id, [row]);
		else dayList.push(row);
	}

	const allMeasuredLeads: SelectedTopStoryReading[] = [];
	const gapDates: string[] = [];
	const fallbackDates: string[] = [];
	const blackoutDates: string[] = [];
	const reasonTotals = emptyReasonCounts();

	const days: ReasonDay[] = dates.map((date) => {
		const run = settledByDay.get(date);
		if (run !== undefined) {
			if (run.items_in === 0) return emptyReasonDay(date, 'no-articles');
			if (run.selected_count === 0) {
				blackoutDates.push(date);
				return {
					date,
					status: 'blackout',
					counts: emptyReasonCounts(),
					totalLeads: 0,
					realSignalShare: null,
					...NO_SCORES,
					medianFreshness: null,
					medianAgeHours: null,
					fromYesterday: 0
				};
			}
			const matched = leadsByRun.get(`${date}\0${run.run_id}`) ?? [];
			if (run.selection_mode === 'fallback-legacy' && matched.length === 0) {
				fallbackDates.push(date);
				return emptyReasonDay(date, 'fallback-legacy');
			}
			if (
				matched.length !== run.selected_count ||
				matched.some((lead) => lead.leads_selected !== run.selected_count)
			) {
				gapDates.push(date);
				return emptyReasonDay(date, 'gap');
			}
			return measuredReasonDay(date, matched, allMeasuredLeads, reasonTotals);
		}

		const fallbackRuns = leadsByDay.get(date);
		if (fallbackRuns === undefined || fallbackRuns.size === 0) {
			return emptyReasonDay(date, 'unobserved');
		}
		const newestRun = [...fallbackRuns.values()].sort((one, other) =>
			compareRunOrder(one[0], other[0])
		)[0];
		if (
			newestRun.length !== newestRun[0].leads_selected ||
			newestRun.some((lead) => lead.leads_selected !== newestRun[0].leads_selected)
		) {
			gapDates.push(date);
			return emptyReasonDay(date, 'gap');
		}
		return measuredReasonDay(date, newestRun, allMeasuredLeads, reasonTotals);
	});

	const totalLeads = allMeasuredLeads.length;
	const realSignalLeads = allMeasuredLeads.filter((lead) => lead.reason_kind !== 'desk-fallback').length;
	const fromYesterdayLeads = allMeasuredLeads.filter((lead) => lead.from_yesterday).length;
	const activeReasons = REASON_SPECS.filter((spec) => reasonTotals[spec.kind] > 0);
	const measuredDays = days.filter((day) => day.status === 'measured').length;

	return {
		days,
		summary: {
			totalLeads,
			measuredDays,
			blackoutDays: blackoutDates.length,
			gapDates,
			fallbackDates,
			realSignalLeads,
			realSignalShare: totalLeads > 0 ? realSignalLeads / totalLeads : null,
			fromYesterdayLeads,
			scoredLeads: allMeasuredLeads.filter(scoredFromZeroToOne).length,
			...scoreMedians(allMeasuredLeads),
			medianFreshness: median(allMeasuredLeads.map((lead) => lead.freshness)),
			medianAgeHours: median(nonNullNumbers(allMeasuredLeads.map((lead) => lead.age_hours))),
			activeReasons,
			allBlackout: blackoutDates.length > 0 && totalLeads === 0 && gapDates.length === 0,
			setupChanges: setupChangeDates(settledDays)
		}
	};
}

function emptyReasonDay(date: string, status: ReasonDayStatus): ReasonDay {
	return {
		date,
		status,
		counts: null,
		totalLeads: null,
		realSignalShare: null,
		...NO_SCORES,
		medianFreshness: null,
		medianAgeHours: null,
		fromYesterday: null
	};
}

function measuredReasonDay(
	date: string,
	leads: readonly SelectedTopStoryReading[],
	allMeasuredLeads: SelectedTopStoryReading[],
	reasonTotals: Record<TopStoryReasonKind, number>
): ReasonDay {
	const counts = emptyReasonCounts();
	let realSignal = 0;
	let fromYesterday = 0;
	for (const lead of leads) {
		counts[lead.reason_kind] += 1;
		reasonTotals[lead.reason_kind] += 1;
		if (lead.reason_kind !== 'desk-fallback') realSignal += 1;
		if (lead.from_yesterday) fromYesterday += 1;
		allMeasuredLeads.push(lead);
	}
	return {
		date,
		status: 'measured',
		counts,
		totalLeads: leads.length,
		realSignalShare: leads.length > 0 ? realSignal / leads.length : null,
		...scoreMedians(leads),
		medianFreshness: median(leads.map((lead) => lead.freshness)),
		medianAgeHours: median(nonNullNumbers(leads.map((lead) => lead.age_hours))),
		fromYesterday
	};
}

export interface OmissionRuleCount extends OmissionSpec {
	count: number;
}

export function summarizeOmissions(settledDays: readonly SettledSelectionDay[]) {
	const apiDaysList = settledDays.filter((entry) => entry.settled.selection_mode === 'api');
	const fallbackDays = settledDays.length - apiDaysList.length;
	const totals = Object.fromEntries(OMISSION_SPECS.map((spec) => [spec.field, 0])) as Record<
		OmissionField,
		number
	>;
	let totalItemsIn = 0;
	let cappedAboveCutoffTotal = 0;
	let capTaxDays = 0;
	let peakBlockedScore: number | null = null;
	const cutoffScores: number[] = [];
	const runnerUpScores: number[] = [];
	const setups = new Set<string>();

	for (const { settled: row } of apiDaysList) {
		setups.add(selectionSetup(row));
		totalItemsIn += row.items_in;
		for (const spec of OMISSION_SPECS) {
			totals[spec.field] += row[spec.field]!;
		}
		const capped = row.capped_above_cutoff_count!;
		cappedAboveCutoffTotal += capped;
		if (capped > 0) capTaxDays += 1;
		// Counts add up across any scale; scores compare only on the 0-to-1 scale.
		if (!scoredFromZeroToOne(row)) continue;
		if (row.best_capped_score !== null) {
			peakBlockedScore =
				peakBlockedScore === null ? row.best_capped_score : Math.max(peakBlockedScore, row.best_capped_score);
		}
		if (row.cutoff_score !== null) cutoffScores.push(row.cutoff_score);
		if (row.best_uncapped_omitted_score !== null) runnerUpScores.push(row.best_uncapped_omitted_score);
	}

	const rules: OmissionRuleCount[] = OMISSION_SPECS.map((spec) => ({
		...spec,
		count: totals[spec.field]
	}));
	const activeRules = rules
		.filter((rule) => rule.count > 0)
		.sort((one, other) => other.count - one.count || one.label.localeCompare(other.label));
	const zeroRules = rules.filter((rule) => rule.count === 0);
	const totalOmitted = rules.reduce((sum, rule) => sum + rule.count, 0);

	return {
		measured: apiDaysList.length > 0,
		apiDays: apiDaysList.length,
		fallbackDays,
		totalItemsIn,
		totalOmitted,
		activeRules,
		zeroRules,
		cappedAboveCutoffTotal,
		capTaxDays,
		peakBlockedScore,
		medianCutoffScore: median(cutoffScores),
		medianRunnerUpScore: median(runnerUpScores),
		allBlackout: apiDaysList.length > 0 && apiDaysList.every((entry) => entry.settled.selected_count === 0),
		distinctSetups: setups.size
	};
}
