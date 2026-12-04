/** What does each Summaries panel ask the published ledgers? */
import type { PanelQuery } from './window';

export const modelThroughputQuery = {
	name: 'modelThroughputQuery', ledger: 'item-health',
	columns: ['date', 'run_id', 'model_id', 'prefill_ms', 'decode_ms', 'input_tokens', 'cached_tokens', 'output_tokens'],
	span: 'window', live: true
} as const satisfies PanelQuery;

export const itemCostQuery = {
	name: 'itemCostQuery', ledger: 'item-health',
	columns: ['date', 'prefill_ms', 'decode_ms', 'input_tokens', 'output_tokens', 'cached_tokens', 'label_input_tokens', 'label_cached_tokens'],
	span: 'window', live: true
} as const satisfies PanelQuery;

export const callEndingQuery = {
	name: 'callEndingQuery', ledger: 'item-health',
	columns: ['date', 'summary_finish_reason', 'label_finish_reason'],
	span: 'window', live: true
} as const satisfies PanelQuery;

export const faithfulnessQuery = {
	name: 'faithfulnessQuery', ledger: 'summary-quality-evals',
	columns: ['date', 'hhem', 'hhem_delta'],
	span: 'window', live: true
} as const satisfies PanelQuery;

export const scoreCostQuery = {
	name: 'scoreCostQuery', ledger: 'summary-quality-evals',
	columns: ['date', 'score_ms'],
	span: 'window', live: true
} as const satisfies PanelQuery;

export const summaryLengthQuery = {
	name: 'summaryLengthQuery', ledger: 'summary-quality-evals',
	columns: ['date', 'run_id', 'model_id', 'summary_words', 'compression'],
	span: 'window', live: true
} as const satisfies PanelQuery;

export const storyGroupingQuery = {
	name: 'storyGroupingQuery', ledger: 'story-grouping',
	columns: ['date', 'items_published', 'items_grouping_eligible', 'items_folded', 'groups_with_folds',
		'largest_group_size', 'algorithm', 'algorithm_version', 'grouping_config_sha256', 'title_vector_status'],
	span: 'window', live: false
} as const satisfies PanelQuery;
