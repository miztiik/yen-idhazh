/** Which judge readings belong to the threshold-history window and its selected digest? */
import { windowOfDays } from '../../charts/viewport';
import { judgeRange } from '../judge-observations';
import { routeReach, type Range } from './window';
import type { DeclaredPanelQuery } from './declared-query';

export const judgeHistoryQuery = {
	name: 'judgeHistoryQuery',
	ledger: 'threshold-history',
	columns: [
		'date', 'run_id', 'attempt', 'pairs_drawn', 'pairs_returned',
		'judge_model',
		'sample_tp', 'sample_fp', 'sample_fn', 'sample_tn', 'score_psi',
		'sample_status', 'evaluated_cutoff', 'sample_precision', 'sample_recall', 'sample_average_precision', 'cutoff_brier_score',
		'judge_probability_status', 'judge_probability_evidence', 'judge_probability_brier_score',
		'judge_probability_baseline_brier_score', 'judge_probability_ece',
		'canary_answers', 'canary_reasons', 'canary_expectations', 'canary_kappa', 'canary_kappa_pairs', 'config_versions'
	],
	span: 'window'
} as const satisfies DeclaredPanelQuery;

export async function reachJudgeHistory(days: number, reachLedgers = routeReach) {
	const { ledger } = judgeHistoryQuery;
	const { ledgers } = await reachLedgers([ledger]);
	const reach = ledgers[ledger]!;
	const range = reach.state === 'ok' ? judgeRange(windowOfDays(reach.through, days, 'right'), reach) : null;
	return { reach, range };
}

export const judgeDayQuery = {
	name: 'judgeDayQuery',
	ledger: 'threshold-history',
	columns: [
		'date', 'run_id', 'attempt', 'pairs_drawn', 'pairs_returned',
		'runners_reported', 'runners_expected', 'pairs_dealt', 'pairs_valid', 'pairs_agreed',
		'disagreement_rate', 'pairs_refused', 'pairs_unreadable', 'pairs_abandoned', 'unclear_rate',
		'slice_outcomes', 'sample_status', 'draw_sampling', 'evaluated_cutoff',
		'sample_tp', 'sample_fp', 'sample_fn', 'sample_tn', 'sample_precision', 'sample_recall',
		'lower_threshold_before', 'upper_threshold_before', 'upper_cutoff_false_match_share', 'upper_cutoff_sample_size',
		'upper_cutoff_brier_score', 'cutoff_brier_score',
		'score_drift_baseline', 'score_drift_status', 'score_psi', 'score_wasserstein_distance', 'score_ks_distance',
		'judge_probability_evidence', 'judge_probability_status', 'judge_probability_brier_score',
		'judge_probability_baseline_brier_score', 'judge_probability_ece'
	],
	span: 'window'
} as const satisfies DeclaredPanelQuery;

export const judgeDrawTrialQuery = {
	name: 'judgeDrawTrialQuery',
	ledger: 'threshold-history',
	columns: [
		'date', 'run_id', 'attempt', 'pairs_drawn', 'pairs_returned', 'sample_status', 'slice_outcomes', 'draw_sampling',
		'lower_threshold_before', 'upper_threshold_before', 'lower_threshold_after', 'upper_threshold_after'
	],
	span: 'window'
} as const satisfies DeclaredPanelQuery;

export function precedingJudgeDraw(date: string): Range {
	const prior = windowOfDays(date, 2, 'right').start;
	return { from: prior, to: prior, days: 1, asked: 1 };
}

export const judgePairTrialQuery = {
	name: 'judgePairTrialQuery',
	ledger: 'pair-verdicts',
	columns: [
		'date', 'run_id', 'attempt', 'pair_key', 'similarity_score', 'verdict', 'verdict_swapped',
		'lower_threshold_in_force', 'upper_threshold_in_force', 'scorer_model', 'cosine_weight',
		'judge_model', 'prompt_digest', 'grammar_digest', 'judge_policy_version', 'judge_temperature'
	],
	span: 'window'
} as const satisfies DeclaredPanelQuery;

export const judgeCutoffTrialQuery = {
	name: 'judgeCutoffTrialQuery',
	ledger: 'threshold-history',
	columns: [
		'date', 'run_id', 'attempt', 'sample_f0_5', 'sample_average_precision',
		'sample_precision_at_recall_90', 'sample_recall_90_cutoff', 'sample_recall_at_recall_90_cutoff',
		'lower_estimate', 'lower_nights_used', 'lower_usable_pairs_used', 'lower_held_because', 'lower_move_limited_by',
		'upper_estimate', 'upper_nights_used', 'upper_usable_pairs_used', 'upper_held_because', 'upper_move_limited_by'
	],
	span: 'window'
} as const satisfies DeclaredPanelQuery;

export const storyGroupingQuery = {
	name: 'storyGroupingQuery',
	ledger: 'story-grouping',
	columns: [
		'date', 'observation_revision', 'digest_revision', 'grouping_config_sha256',
		'items_published', 'items_grouping_eligible', 'items_folded', 'groups_with_folds', 'largest_group_size'
	],
	span: 'window'
} as const satisfies DeclaredPanelQuery;

export const topicMetricsQuery = {
	name: 'topicMetricsQuery',
	ledger: 'topic-metrics',
	columns: [
		'date', 'run_id', 'metric_id', 'metric_version', 'population', 'numerator', 'denominator',
		'interval_low', 'interval_high'
	],
	span: 'window'
} as const satisfies DeclaredPanelQuery;

/** Trials are rare, so their read reaches the widest window whatever the page's window is. */
export const treeTrialsQuery = {
	name: 'treeTrialsQuery',
	ledger: 'tree-setting-trials',
	columns: ['date', 'run_id', 'trial_id', 'level', 'setting', 'gain', 'gain_low', 'gain_high', 'status', 'reason'],
	span: 'widest'
} as const satisfies DeclaredPanelQuery;

export const clusterJudgePurityQuery = {
	name: 'clusterJudgePurityQuery',
	ledger: 'threshold-history',
	columns: [
		'date', 'run_id', 'attempt', 'judge_model', 'sample_status',
		'sample_precision', 'sample_recall', 'sample_f0_5',
		'decision_strata_outcomes', 'estimated_false_merge_rate', 'estimated_missed_merge_rate'
	],
	span: 'window'
} as const satisfies DeclaredPanelQuery;
