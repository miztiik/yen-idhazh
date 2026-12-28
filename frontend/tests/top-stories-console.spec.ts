import { expect, test } from '@playwright/test';
import {
	OMISSION_SPECS,
	REASON_SPECS,
	selectedTopStoryReadings,
	selectionRunReadings,
	settleSelectionDays,
	setupChangeDates,
	summarizeCoverage,
	summarizeOmissions,
	topStoriesCoverageDays,
	topStoriesReasonDays
} from '../src/lib/console/model/top-stories';

const CONFIG_A = 'a'.repeat(64);
const CONFIG_B = 'b'.repeat(64);

function apiRun(overrides: Record<string, unknown> = {}) {
	return {
		date: '2026-12-05',
		run_id: '2026-12-05-1',
		digest_revision: 1,
		selection_mode: 'api',
		algorithm: 'centroid-cluster-and-watchlist',
		algorithm_version: '2026-12-28',
		selection_config_sha256: CONFIG_A,
		items_in: 12,
		eligible_items: 8,
		candidate_count: 6,
		selected_count: 3,
		real_reason_count: 2,
		from_yesterday_count: 1,
		yesterday_overflow_count: 0,
		under_leading_min: false,
		eligible_multi_outlet_clusters: 2,
		selected_multi_outlet_clusters: 1,
		omitted_band_low: 1,
		omitted_truncated: 1,
		omitted_clock_not_feed: 1,
		omitted_folded_into_cluster: 1,
		omitted_degenerate_text: 0,
		omitted_boilerplate_cluster: 0,
		omitted_no_reason: 2,
		omitted_desk_full: 1,
		omitted_source_cap: 1,
		omitted_cluster_cap: 0,
		omitted_subject_cap: 0,
		omitted_block_full: 1,
		cutoff_score: 1.1,
		best_uncapped_omitted_score: 0.9,
		capped_above_cutoff_count: 1,
		best_capped_score: 1.75,
		...overrides
	};
}

function blackoutRun(overrides: Record<string, unknown> = {}) {
	return apiRun({
		date: '2026-12-06',
		run_id: '2026-12-06-1',
		items_in: 10,
		eligible_items: 6,
		candidate_count: 2,
		selected_count: 0,
		real_reason_count: 0,
		from_yesterday_count: 0,
		yesterday_overflow_count: 0,
		under_leading_min: true,
		eligible_multi_outlet_clusters: 1,
		selected_multi_outlet_clusters: 0,
		omitted_band_low: 2,
		omitted_truncated: 1,
		omitted_clock_not_feed: 1,
		omitted_folded_into_cluster: 0,
		omitted_degenerate_text: 0,
		omitted_boilerplate_cluster: 0,
		omitted_no_reason: 4,
		omitted_desk_full: 0,
		omitted_source_cap: 0,
		omitted_cluster_cap: 0,
		omitted_subject_cap: 0,
		omitted_block_full: 0,
		cutoff_score: null,
		best_uncapped_omitted_score: null,
		capped_above_cutoff_count: 0,
		best_capped_score: null,
		...overrides
	});
}

function fallbackRun(overrides: Record<string, unknown> = {}) {
	return {
		date: '2026-12-07',
		run_id: '2026-12-07-1',
		digest_revision: 1,
		selection_mode: 'fallback-legacy',
		algorithm: 'legacy-leading-stories',
		algorithm_version: '2026-12-05',
		selection_config_sha256: CONFIG_A,
		items_in: 9,
		eligible_items: null,
		candidate_count: null,
		selected_count: 4,
		real_reason_count: 3,
		from_yesterday_count: 1,
		yesterday_overflow_count: null,
		under_leading_min: false,
		eligible_multi_outlet_clusters: null,
		selected_multi_outlet_clusters: null,
		omitted_band_low: null,
		omitted_truncated: null,
		omitted_clock_not_feed: null,
		omitted_folded_into_cluster: null,
		omitted_degenerate_text: null,
		omitted_boilerplate_cluster: null,
		omitted_no_reason: null,
		omitted_desk_full: null,
		omitted_source_cap: null,
		omitted_cluster_cap: null,
		omitted_subject_cap: null,
		omitted_block_full: null,
		cutoff_score: null,
		best_uncapped_omitted_score: null,
		capped_above_cutoff_count: null,
		best_capped_score: null,
		...overrides
	};
}

function leadRow(overrides: Record<string, unknown> = {}) {
	return {
		date: '2026-12-05',
		run_id: '2026-12-05-1',
		digest_revision: 1,
		algorithm_version: '2026-12-28',
		position: 1,
		leads_selected: 3,
		score: 0.6,
		rank_score: 1.5,
		reach_term: 0.2,
		today_term: 0.1,
		freshness_term: 0.15,
		article_term: 0.15,
		watched_term: 0,
		also_covered_by: 3,
		faithful_outlets_today: 3,
		freshness: 1.0,
		age_hours: 2.0,
		reason_kind: 'multi-outlet-cluster',
		from_yesterday: false,
		from_desk_fallback: false,
		desk: 'world',
		source_id: 'example-wire',
		primary_subject_id: null,
		...overrides
	};
}

test('settles each UTC date to latest digest_revision with deterministic run_id tie-break and tracks earlier issues', () => {
	const earlierBlackout = blackoutRun({ date: '2026-12-05', run_id: '2026-12-05-1', digest_revision: 1 });
	const earlierFallback = fallbackRun({ date: '2026-12-05', run_id: '2026-12-05-2', digest_revision: 2 });
	const tieLowerRun = apiRun({ date: '2026-12-05', run_id: '2026-12-05-3a', digest_revision: 3, selected_count: 3 });
	const tieHigherRun = apiRun({
		date: '2026-12-05',
		run_id: '2026-12-05-3b',
		digest_revision: 3,
		selected_count: 4,
		omitted_block_full: 0,
		best_uncapped_omitted_score: null
	});

	const valid = selectionRunReadings([earlierBlackout, tieLowerRun, earlierFallback, tieHigherRun]);
	expect(valid).not.toBeNull();
	const settled = settleSelectionDays(valid!);
	expect(settled).toHaveLength(1);
	expect(settled[0]).toMatchObject({
		date: '2026-12-05',
		runsSettled: 4,
		earlierBlackouts: 1,
		earlierFallbacks: 1,
		earlierIssues: 2
	});
	expect(settled[0].settled.run_id).toBe('2026-12-05-3b');
});

test('plots 0-lead blackout days at zero without confusing them with missing dates or fallback runs', () => {
	const rows = selectionRunReadings([apiRun(), blackoutRun(), fallbackRun()])!;
	const settled = settleSelectionDays(rows);
	const dates = ['2026-12-05', '2026-12-06', '2026-12-07', '2026-12-08'];
	const days = topStoriesCoverageDays(settled, dates, 3);

	expect(days[0]).toMatchObject({
		date: '2026-12-05', leads: 3, multiOutletSelected: 1, multiOutletEligible: 2,
		recallShare: 0.5, blackout: false, underLeadingMin: false, fallbackLegacy: false
	});
	expect(days[1]).toMatchObject({
		date: '2026-12-06', leads: 0, multiOutletSelected: 0, multiOutletEligible: 1,
		recallShare: 0, blackout: true, underLeadingMin: true, fallbackLegacy: false
	});
	expect(days[2]).toMatchObject({
		date: '2026-12-07', leads: 4, multiOutletSelected: null, multiOutletEligible: null,
		recallShare: null, blackout: false, underLeadingMin: false, fallbackLegacy: true
	});
	expect(days[3]).toMatchObject({
		date: '2026-12-08', leads: null, multiOutletSelected: null, multiOutletEligible: null,
		blackout: false, fallbackLegacy: false
	});

	expect(summarizeCoverage(settled, 3)).toMatchObject({
		observedDays: 3, evaluatedDays: 3, totalLeads: 7,
		blackoutDays: 1, underMinDays: 1, fallbackDays: 1, apiDays: 2,
		multiOutletSelectedTotal: 1, multiOutletEligibleTotal: 3,
		multiOutletRecall: 1 / 3
	});
});

test('Panel 2 treats 0-lead blackouts as measured zero, catches cross-ledger gaps, and isolates fallback-legacy', () => {
	const runs = selectionRunReadings([
		apiRun({ date: '2026-12-05', run_id: '2026-12-05-1' }),
		blackoutRun({ date: '2026-12-06', run_id: '2026-12-06-1' }),
		apiRun({ date: '2026-12-07', run_id: '2026-12-07-1' }),
		fallbackRun({ date: '2026-12-08', run_id: '2026-12-08-1' })
	])!;
	const leads = selectedTopStoryReadings([
		leadRow({ position: 1, reason_kind: 'multi-outlet-cluster', score: 0.6, freshness: 1.0, age_hours: 2.0 }),
		leadRow({ position: 2, desk: null, reason_kind: 'shared-subject', score: 0.35, reach_term: 0, today_term: 0, freshness_term: 0.135, article_term: 0.115, watched_term: 0.1, freshness: 0.9, age_hours: 4.0, from_yesterday: true }),
		leadRow({ position: 3, reason_kind: 'desk-fallback', score: 0.2, reach_term: 0, today_term: 0, freshness_term: 0.12, article_term: 0.08, freshness: 0.8, age_hours: 6.0, from_desk_fallback: true }),
		// 2026-12-07 is deliberately short (1 of 3 leads) to exercise cross-ledger gap detection.
		leadRow({ date: '2026-12-07', run_id: '2026-12-07-1', position: 1, leads_selected: 3 })
	])!;

	const settled = settleSelectionDays(runs);
	const result = topStoriesReasonDays(settled, leads, [
		'2026-12-05', '2026-12-06', '2026-12-07', '2026-12-08', '2026-12-09'
	]);

	expect(result.days[0]).toMatchObject({
		status: 'measured',
		totalLeads: 3,
		realSignalShare: 2 / 3,
		fromYesterday: 1,
		counts: {
			'multi-outlet-cluster': 1,
			'shared-subject': 1,
			watchlist: 0,
			'carried-by': 0,
			'desk-fallback': 1
		}
	});
	// Blackout day is measured zero, never null.
	expect(result.days[1]).toMatchObject({
		status: 'blackout',
		totalLeads: 0,
		counts: {
			'multi-outlet-cluster': 0,
			'shared-subject': 0,
			watchlist: 0,
			'carried-by': 0,
			'desk-fallback': 0
		}
	});
	// Cross-ledger mismatch is a null gap, never zero.
	expect(result.days[2]).toMatchObject({ status: 'gap', counts: null, totalLeads: null });
	expect(result.days[3]).toMatchObject({ status: 'fallback-legacy', counts: null, totalLeads: null });
	expect(result.days[4]).toMatchObject({ status: 'unobserved', counts: null, totalLeads: null });

	expect(result.summary.gapDates).toEqual(['2026-12-07']);
	expect(result.summary.fallbackDates).toEqual(['2026-12-08']);
	expect(result.summary.activeReasons.map((r) => r.kind)).toEqual([
		'multi-outlet-cluster', 'shared-subject', 'desk-fallback'
	]);
	expect(REASON_SPECS.at(-1)).toEqual({ kind: 'desk-fallback', label: 'Desk fallback', token: '--chart-8' });
	expect(result.summary.medianScore).toBe(0.35);
	expect(result.summary.medianArticleTerm).toBe(0.115);
	expect(result.summary.medianAgeHours).toBe(4.0);
	expect(result.summary.fromYesterdayLeads).toBe(1);

	const allBlackout = topStoriesReasonDays(
		settleSelectionDays(selectionRunReadings([blackoutRun()])!),
		[],
		['2026-12-06']
	);
	expect(allBlackout.summary.allBlackout).toBe(true);
	expect(allBlackout.summary.blackoutDays).toBe(1);
	expect(allBlackout.summary.activeReasons).toEqual([]);
});

test('Panel 3 pools closed omission rules, builds zero-cut tail, computes cap tax, and detects setup changes', () => {
	const day1 = apiRun({ date: '2026-12-05', selection_config_sha256: CONFIG_A, cutoff_score: 1.1, best_uncapped_omitted_score: 0.9, capped_above_cutoff_count: 1, best_capped_score: 1.75 });
	const day2 = apiRun({
		date: '2026-12-06',
		run_id: '2026-12-06-1',
		selection_config_sha256: CONFIG_B,
		cutoff_score: 1.3,
		best_uncapped_omitted_score: 1.0,
		capped_above_cutoff_count: 2,
		best_capped_score: 1.95
	});
	const legacy = fallbackRun({ date: '2026-12-07' });

	const settled = settleSelectionDays(selectionRunReadings([day1, day2, legacy])!);
	expect(setupChangeDates(settled)).toEqual(['2026-12-06', '2026-12-07']);

	const summary = summarizeOmissions(settled);
	expect(OMISSION_SPECS).toHaveLength(12);
	expect(summary).toMatchObject({
		measured: true,
		apiDays: 2,
		fallbackDays: 1,
		totalItemsIn: 24,
		totalOmitted: 18,
		cappedAboveCutoffTotal: 3,
		capTaxDays: 2,
		peakBlockedScore: 1.95,
		distinctSetups: 2,
		allBlackout: false
	});
	// Console median uses nearest-rank upper middle (matching rows.ts / rates.ts).
	expect(summary.medianCutoffScore).toBe(1.3);
	expect(summary.medianRunnerUpScore).toBe(1.0);
	expect(summary.activeRules[0]).toMatchObject({ field: 'omitted_no_reason', count: 4, status: 'Signal' });
	expect(summary.zeroRules.map((r) => r.field)).toEqual([
		'omitted_degenerate_text',
		'omitted_boilerplate_cluster',
		'omitted_cluster_cap',
		'omitted_subject_cap'
	]);

	// Legacy-only windows are unmeasured rather than zero omissions.
	const legacyOnly = summarizeOmissions(settleSelectionDays(selectionRunReadings([legacy])!)!);
	expect(legacyOnly.measured).toBe(false);
	expect(legacyOnly.fallbackDays).toBe(1);

	// All-blackout API windows report null cutoff score and measured=true.
	const blackoutOnly = summarizeOmissions(settleSelectionDays(selectionRunReadings([blackoutRun()])!)!);
	expect(blackoutOnly.measured).toBe(true);
	expect(blackoutOnly.allBlackout).toBe(true);
	expect(blackoutOnly.medianCutoffScore).toBeNull();
});

test('score medians and cutoff figures never mix the unbounded scale with the 0-to-1 scale', () => {
	const runs = selectionRunReadings([
		apiRun({ algorithm_version: '2026-12-08' }),
		apiRun({ date: '2026-12-06', run_id: '2026-12-06-1', cutoff_score: 0.3, best_uncapped_omitted_score: 0.2, best_capped_score: 0.5 })
	])!;
	const before = { algorithm_version: '2026-12-08', score: 1.8, reach_term: null, today_term: null, freshness_term: null, article_term: null, watched_term: null };
	const leads = selectedTopStoryReadings([1, 2, 3].flatMap((position) => [
		leadRow({ ...before, position }),
		leadRow({ date: '2026-12-06', run_id: '2026-12-06-1', position, score: 0.4 })
	]))!;

	const settled = settleSelectionDays(runs);
	const reasons = topStoriesReasonDays(settled, leads, ['2026-12-05', '2026-12-06']);
	expect(reasons.days[0]).toMatchObject({ status: 'measured', medianScore: null, medianReachTerm: null });
	expect(reasons.summary).toMatchObject({ totalLeads: 6, scoredLeads: 3, medianScore: 0.4 });
	expect(summarizeOmissions(settled)).toMatchObject({
		cappedAboveCutoffTotal: 2, peakBlockedScore: 0.5, medianCutoffScore: 0.3, medianRunnerUpScore: 0.2
	});
});

test('strict row validation rejects malformed, duplicate, or conservation-breaking records', () => {
	expect(selectionRunReadings([apiRun(), apiRun()])).toBeNull();
	expect(selectionRunReadings([apiRun({ eligible_items: 9 })])).toBeNull();
	expect(selectionRunReadings([apiRun({ selected_multi_outlet_clusters: 3 })])).toBeNull();
	expect(selectionRunReadings([apiRun({ best_capped_score: 1.0 })])).toBeNull();
	expect(selectionRunReadings([fallbackRun({ eligible_items: 4 })])).toBeNull();

	expect(selectedTopStoryReadings([leadRow(), leadRow()])).toBeNull();
	expect(selectedTopStoryReadings([leadRow({ position: 4, leads_selected: 3 })])).toBeNull();
	expect(selectedTopStoryReadings([leadRow({ reason_kind: 'invented' })])).toBeNull();
});
