/** What does each Hardware panel ask the published ledgers? */
import { COUNCIL_PIPELINE, DIGEST_PIPELINE, MODEL_SERVING } from '../machine/serving-speed';
import type { PanelQuery } from './window';

export const runShardsQuery = {
	name: 'runShardsQuery', ledger: 'run-shards',
	columns: ['date', 'run_id', 'shards'],
	span: 'widest', live: true
} as const satisfies PanelQuery;

export const slowerMachinesQuery = {
	name: 'slowerMachinesQuery', ledger: 'item-health',
	columns: ['date', 'run_id', 'attempt', 'machine_job', 'machine_pipeline_name', 'machine_task_name', 'machine_shard',
		'cpu_model', 'prefill_ms', 'input_tokens', 'cached_tokens', 'decode_ms', 'output_tokens'],
	span: 'window', live: true
} as const satisfies PanelQuery;

export const platformMixQuery = {
	name: 'platformMixQuery', ledger: 'host-fingerprint',
	columns: [
		'version', 'date', 'run_id', 'job', 'pipeline_name', 'task_name', 'shard', 'fingerprint', 'fingerprint_version',
		'unit_id', 'attempt', 'cpu_model', 'l3_cache_bytes', 'cpu_logical_processors',
		'server_prompt_tokens', 'server_prompt_seconds',
		'cores', 'threads', 'mhz_max', 'mhz_at_probe'
	],
	span: 'widest', live: true
} as const satisfies PanelQuery;

export const servingSpeedQuery = {
	name: 'servingSpeedQuery', ledger: 'task-performance',
	columns: ['host_unit_id', 'run_id', 'attempt', 'pipeline_name', 'task_name', 'task_kind',
		'server_prompt_tokens', 'server_prompt_seconds', 'server_generation_tokens', 'server_generation_seconds'],
	where: [
		{ column: 'pipeline_name', op: 'in', value: [DIGEST_PIPELINE, COUNCIL_PIPELINE] },
		{ column: 'task_kind', op: '=', value: MODEL_SERVING }
	],
	span: 'widest', live: true
} as const satisfies PanelQuery;

export const slowerOnSameWorkQuery = {
	name: 'slowerOnSameWorkQuery', ledger: 'item-health',
	columns: ['date', 'cpu_model', 'prefill_ms', 'input_tokens', 'cached_tokens', 'decode_ms', 'output_tokens'],
	span: 'window', live: true
} as const satisfies PanelQuery;

export const closestToMemoryQuery = {
	name: 'closestToMemoryQuery', ledger: 'item-health',
	columns: ['date', 'item_id', 'source_id', 'os_mem_total_bytes', 'os_mem_available_min_bytes'],
	span: 'window', live: true
} as const satisfies PanelQuery;

export const memoryHeldQuery = {
	name: 'memoryHeldQuery', ledger: 'item-health',
	columns: ['date', 'item_id', 'os_mem_total_bytes', 'os_mem_available_bytes', 'llama_rss_bytes', 'python_rss_bytes', 'llama_rss_anon_bytes', 'python_rss_anon_bytes', 'os_swap_total_bytes', 'os_swap_free_bytes'],
	span: 'newest-day', live: true
} as const satisfies PanelQuery;

export const contextHeadroomQuery = {
	name: 'contextHeadroomQuery', ledger: 'item-health',
	columns: ['date', 'summary_input_tokens', 'n_ctx_configured', 'n_parallel', 'truncation_cap_tokens'],
	span: 'window', live: true
} as const satisfies PanelQuery;

export const articleCostQuery = {
	name: 'articleCostQuery', ledger: 'item-health',
	columns: ['date', 'run_id', 'attempt', 'machine_job', 'machine_pipeline_name', 'machine_task_name', 'machine_shard', 'item_index', 'item_total_ms', 'cpu_busy_pct', 'prefill_ms', 'decode_ms', 'llama_rss_bytes'],
	span: 'window', live: true
} as const satisfies PanelQuery;

export const articleCostHostsQuery = {
	name: 'articleCostHostsQuery', ledger: 'host-fingerprint',
	columns: [
		'version', 'date', 'run_id', 'attempt', 'job', 'pipeline_name', 'task_name', 'shard', 'cpu_model', 'l3_cache_bytes', 'cpu_logical_processors',
		'cores', 'threads', 'mhz_max', 'mhz_at_probe'
	],
	span: 'window', live: true
} as const satisfies PanelQuery;

export const promptReuseQuery = {
	name: 'promptReuseQuery', ledger: 'item-health',
	columns: ['date', 'label_kind', 'label_input_tokens', 'label_cached_tokens',
		'summary_kind', 'summary_input_tokens', 'summary_cached_tokens'],
	span: 'window', live: true
} as const satisfies PanelQuery;

export const readAgainstWrittenQuery = {
	name: 'readAgainstWrittenQuery', ledger: 'item-health',
	columns: ['date', 'run_id', 'item_id', 'input_tokens', 'output_tokens', 'prefill_ms', 'decode_ms'],
	span: 'window', live: true
} as const satisfies PanelQuery;
