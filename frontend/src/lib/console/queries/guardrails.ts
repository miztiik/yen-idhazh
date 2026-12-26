/** Which canary rows and judge verdicts does the Guardrails tab read? */
import type { DeclaredPanelQuery } from './declared-query';

export const canaryRunsQuery = {
	name: 'canaryRunsQuery', ledger: 'canary-runs',
	columns: ['date', 'run_id', 'canary_id', 'stage_outcome', 'failure_code', 'recorded_at'],
	span: 'window'
} as const satisfies DeclaredPanelQuery;

export const canaryVerdictsQuery = {
	name: 'canaryVerdictsQuery', ledger: 'canary-verdicts',
	columns: ['date', 'canary_run_id', 'canary_id', 'judge_verdict', 'judged_at', 'calibration_checked', 'calibration_wrong'],
	span: 'window'
} as const satisfies DeclaredPanelQuery;
