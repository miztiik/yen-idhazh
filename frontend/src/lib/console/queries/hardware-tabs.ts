/** Extend the existing bounded Hardware readings only where the tab needs another fact. */
import { DIGEST_PIPELINE, SERVE_SUMMARIZER } from '../machine/serving-speed';
import { contextHeadroomQuery, promptReuseQuery, servingSpeedQuery } from './machine';
import type { DeclaredPanelQuery } from './declared-query';

export const servingCohortsQuery = {
	...servingSpeedQuery, name: 'servingCohortsQuery', columns: ['date', 'subject_id', ...servingSpeedQuery.columns],
	span: 'window'
} as const satisfies DeclaredPanelQuery;

export const promptSlotsQuery = {
	...contextHeadroomQuery, name: 'promptSlotsQuery', columns: ['date', 'run_id', 'summary_input_tokens', 'n_ctx_configured', 'n_parallel']
} as const satisfies DeclaredPanelQuery;

export const peakContextQuery = {
	name: 'peakContextQuery', ledger: 'task-performance',
	columns: ['date', 'run_id', 'llamacpp:n_tokens_max'],
	where: [
		{ column: 'pipeline_name', op: '=', value: DIGEST_PIPELINE },
		{ column: 'task_name', op: '=', value: SERVE_SUMMARIZER }
	],
	span: 'window'
} as const satisfies DeclaredPanelQuery;

export const promptReuseBySlotQuery = {
	...promptReuseQuery, name: 'promptReuseBySlotQuery', columns: [...promptReuseQuery.columns, 'run_id']
} as const satisfies DeclaredPanelQuery;

// This is the writer's declared work interval, not all task or serving rows.
const readyWork = [{ column: 'work_window', op: '=', value: 'ready-work' }] as const;
const taskIdentity = ['date', 'run_id', 'attempt', 'pipeline_name', 'task_name', 'shard', 'unit_id', 'host_unit_id'] as const;

export const servingProcessQuery = {
	name: 'servingProcessQuery', ledger: 'task-performance',
	columns: [...taskIdentity, 'task_kind', 'elapsed_ms', 'process_measurements', 'process_inventory_coverage'],
	where: [...readyWork, ...servingSpeedQuery.where.filter(({ column }) => column === 'pipeline_name')],
	span: 'window'
} as const satisfies DeclaredPanelQuery;

export const readyTaskQuery = {
	name: 'readyTaskQuery', ledger: 'task-performance',
	columns: [...taskIdentity, 'elapsed_ms', 'model_seconds', 'task_cgroup', 'machine_cpu_busy_pct', 'machine_cpu_steal_pct',
		'completed_count', 'outcome', 'model_calls'],
	where: readyWork, span: 'window'
} as const satisfies DeclaredPanelQuery;

export const shardRamQuery = {
	name: 'shardRamQuery', ledger: 'task-performance',
	columns: [...taskIdentity, 'machine_memory_available_min_kib', 'machine_memory_total_kib',
		'process_measurements', 'process_inventory_coverage'],
	where: readyWork, span: 'window'
} as const satisfies DeclaredPanelQuery;

export const shardHostQuery = {
	name: 'shardHostQuery', ledger: 'host-fingerprint',
	columns: ['version', 'date', 'run_id', 'attempt', 'unit_id', 'pipeline_name', 'task_name', 'cpu_model', 'cpu_allowed_processors'],
	span: 'window'
} as const satisfies DeclaredPanelQuery;
