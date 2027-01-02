/** Read packed and provisional work records before placing them on their UTC event days. */
import type { DeclaredPanelQuery } from './declared-query';

export const harvestCorpusRunsQuery = {
	name: 'harvestCorpusRunsQuery', ledger: 'harvest-corpus-runs',
	columns: ['date', 'run_id', 'attempt', 'digest_date', 'observed_at_utc', 'trigger', 'status', 'input_coverage',
		'fault_reason', 'rows_before', 'rows_after', 'new_rows', 'evicted_rows', 'stored_bytes', 'rotation_month', 'capacity_rows',
		'month_target_rows', 'month_replaced_after', 'observed_items', 'eligible_articles', 'invalid_items',
		'fetch_failed_items', 'extract_failed_items', 'quality_rejected_items', 'truncated_candidates',
		'age_days_min', 'age_days_p25', 'age_days_median', 'age_days_p75', 'age_days_max'],
	span: 'window'
} as const satisfies DeclaredPanelQuery;

export const councilRunsQuery = {
	name: 'councilRunsQuery', ledger: 'council-run-records',
	columns: ['date', 'run_id', 'attempt', 'judge_id', 'started_at', 'evaluation_step', 'work_part_index', 'work_part_count', 'outcome'],
	span: 'window', previousFiledDay: true
} as const satisfies DeclaredPanelQuery;

export const gardenerWakeQuery = {
	name: 'gardenerWakeQuery', ledger: 'gardener',
	columns: ['date', 'run_id', 'attempt', 'job', 'shard', 'task', 'work_ended_at', 'duration_ms', 'dry_run', 'selected', 'deleted',
		'bytes_freed', 'stopped_because', 'fault', 'resume_from', 'candidates_seen', 'handled_through', 'recovered', 'stored_bytes'],
	span: 'window'
} as const satisfies DeclaredPanelQuery;

export const pagesPublicationsQuery = {
	name: 'pagesPublicationsQuery', ledger: 'pages-publications',
	columns: ['date', 'workflow_run_id', 'workflow_run_attempt', 'trigger_event', 'recorded_at_utc', 'publish_decided',
		'decision_reason', 'outcome', 'decide_conclusion', 'build_conclusion', 'deploy_conclusion', 'site_bytes', 'site_files'],
	span: 'window'
} as const satisfies DeclaredPanelQuery;

export const liveTelemetryRunsQuery = {
	name: 'liveTelemetryRunsQuery', ledger: 'live-telemetry-runs',
	columns: ['date', 'workflow_run_id', 'workflow_run_attempt', 'trigger_event', 'recorded_at_utc', 'status',
		'consented_ledger_count', 'ledgers_packed', 'ledgers_changed', 'set_aside_count', 'failed_ledger_count'],
	span: 'window'
} as const satisfies DeclaredPanelQuery;
