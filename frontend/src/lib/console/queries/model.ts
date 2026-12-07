/** What does each Summaries panel ask the published ledgers? */
import type { PanelQuery } from './window';

export const modelThroughputQuery = {
	name: 'modelThroughputQuery', ledger: 'item-health',
	columns: ['date', 'run_id', 'model_id', 'prefill_ms', 'decode_ms', 'input_tokens', 'cached_tokens', 'output_tokens'],
	span: 'window'
} as const satisfies PanelQuery;

export const itemCostQuery = {
	name: 'itemCostQuery', ledger: 'item-health',
	columns: ['date', 'prefill_ms', 'decode_ms', 'input_tokens', 'output_tokens', 'cached_tokens', 'label_input_tokens', 'label_cached_tokens'],
	span: 'window'
} as const satisfies PanelQuery;

export const callEndingQuery = {
	name: 'callEndingQuery', ledger: 'item-health',
	columns: ['date', 'summary_finish_reason', 'label_finish_reason', 'run_id', 'item_id', 'source_id',
		'item_ended_at', 'item_total_ms', 'source_words'],
	span: 'window'
} as const satisfies PanelQuery;

export const faithfulnessQuery = {
	name: 'faithfulnessQuery', ledger: 'summary-quality-evals',
	columns: ['date', 'hhem', 'hhem_delta'],
	span: 'window'
} as const satisfies PanelQuery;

export const scoreCostQuery = {
	name: 'scoreCostQuery', ledger: 'summary-quality-evals',
	columns: ['date', 'scored_at', 'summary_words', 'score_ms'],
	span: 'window', previousFiledDay: true
} as const satisfies PanelQuery;

export const summaryLengthQuery = {
	name: 'summaryLengthQuery', ledger: 'summary-quality-evals',
	columns: ['date', 'run_id', 'model_id', 'summary_words', 'compression'],
	span: 'window'
} as const satisfies PanelQuery;

export const summaryInputQuery = {
	name: 'summaryInputQuery', ledger: 'summary-quality-evals',
	columns: ['date', 'source_words', 'summary_words'],
	span: 'window'
} as const satisfies PanelQuery;

export const articleInputCutsQuery = {
	name: 'articleInputCutsQuery', ledger: 'item-health',
	columns: ['date', 'source_id', 'url_key', 'source_words_before_cap', 'source_words', 'summary_words', 'stage', 'outcome', 'code'],
	span: 'window'
} as const satisfies PanelQuery;

export const storyGroupingQuery = {
	name: 'storyGroupingQuery', ledger: 'story-grouping',
	columns: ['date', 'items_published', 'items_grouping_eligible', 'items_folded', 'groups_with_folds',
		'largest_group_size', 'algorithm', 'algorithm_version', 'grouping_config_sha256', 'title_vector_status'],
	span: 'window'
} as const satisfies PanelQuery;

export const selectionRunsQuery = {
	name: 'selectionRunsQuery', ledger: 'selection-runs',
	columns: [
		'date', 'run_id', 'digest_revision', 'selection_mode', 'algorithm', 'algorithm_version',
		'selection_config_sha256', 'items_in', 'eligible_items', 'candidate_count', 'selected_count',
		'real_reason_count', 'from_yesterday_count', 'yesterday_overflow_count', 'under_leading_min',
		'eligible_multi_outlet_clusters', 'selected_multi_outlet_clusters',
		'omitted_band_low', 'omitted_truncated', 'omitted_clock_not_feed', 'omitted_folded_into_cluster',
		'omitted_degenerate_text', 'omitted_boilerplate_cluster', 'omitted_no_reason',
		'omitted_desk_full', 'omitted_source_cap', 'omitted_cluster_cap', 'omitted_subject_cap',
		'omitted_block_full', 'cutoff_score', 'best_uncapped_omitted_score',
		'capped_above_cutoff_count', 'best_capped_score'
	],
	span: 'window'
} as const satisfies PanelQuery;

export const selectedTopStoriesQuery = {
	name: 'selectedTopStoriesQuery', ledger: 'selected-top-stories',
	columns: [
		'date', 'run_id', 'digest_revision', 'position', 'leads_selected', 'score', 'rank_score',
		'rank_term', 'shared_subject_term', 'multi_outlet_term', 'also_covered_by',
		'faithful_outlets_today', 'freshness', 'age_hours', 'reason_kind', 'from_yesterday',
		'from_desk_fallback', 'desk', 'source_id', 'primary_subject_id'
	],
	span: 'window'
} as const satisfies PanelQuery;
