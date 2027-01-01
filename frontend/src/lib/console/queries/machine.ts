/** What does each Hardware panel ask the published ledgers? */
import { COUNCIL_PIPELINE, DIGEST_PIPELINE, MODEL_SERVING, THINKLE_PIPELINE } from '../machine/serving-speed';
import type { DeclaredPanelQuery } from './declared-query';

export const runShardsQuery = {
	name: 'runShardsQuery', ledger: 'run-shards',
	columns: ['date', 'run_id', 'shards'],
	span: 'widest'
} as const satisfies DeclaredPanelQuery;

export const platformMixQuery = {
	name: 'platformMixQuery', ledger: 'host-fingerprint',
	columns: [
		'version', 'date', 'run_id', 'job', 'pipeline_name', 'task_name', 'shard', 'fingerprint', 'fingerprint_version',
		'unit_id', 'attempt', 'cpu_model', 'l3_cache_bytes', 'cpu_logical_processors',
		'cores', 'threads', 'mhz_max', 'mhz_at_probe'
	],
	span: 'widest'
} as const satisfies DeclaredPanelQuery;

export const servingSpeedQuery = {
	name: 'servingSpeedQuery', ledger: 'task-performance',
	columns: ['host_unit_id', 'run_id', 'attempt', 'pipeline_name', 'task_name', 'task_kind',
		'llamacpp:prompt_tokens_total', 'llamacpp:prompt_seconds_total',
		'llamacpp:tokens_predicted_total', 'llamacpp:tokens_predicted_seconds_total'],
	where: [
		{ column: 'pipeline_name', op: 'in', value: [DIGEST_PIPELINE, COUNCIL_PIPELINE, THINKLE_PIPELINE] },
		{ column: 'task_kind', op: '=', value: MODEL_SERVING }
	],
	span: 'widest'
} as const satisfies DeclaredPanelQuery;

export const contextHeadroomQuery = {
	name: 'contextHeadroomQuery', ledger: 'item-health',
	columns: ['date', 'item_started_at', 'summary_input_tokens', 'n_ctx_configured', 'n_parallel', 'truncation_cap_tokens'],
	span: 'window'
} as const satisfies DeclaredPanelQuery;

export const articleCostHostsQuery = {
	name: 'articleCostHostsQuery', ledger: 'host-fingerprint',
	columns: [
		'version', 'date', 'run_id', 'attempt', 'job', 'pipeline_name', 'task_name', 'shard', 'cpu_model', 'l3_cache_bytes', 'cpu_logical_processors',
		'cores', 'threads', 'mhz_max', 'mhz_at_probe'
	],
	span: 'window'
} as const satisfies DeclaredPanelQuery;

export const promptReuseQuery = {
	name: 'promptReuseQuery', ledger: 'item-health',
	columns: ['date', 'label_kind', 'label_input_tokens', 'label_cached_tokens',
		'summary_kind', 'summary_input_tokens', 'summary_cached_tokens'],
	span: 'window'
} as const satisfies DeclaredPanelQuery;

export const readAgainstWrittenQuery = {
	name: 'readAgainstWrittenQuery', ledger: 'item-health',
	columns: ['date', 'run_id', 'item_id', 'input_tokens', 'output_tokens', 'prefill_ms', 'decode_ms'],
	span: 'window'
} as const satisfies DeclaredPanelQuery;
