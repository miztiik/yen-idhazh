/** Name each measured process role in plain words and give it one colour. */
import type { ChartToken } from '../../charts/theme';

const ROLES: Readonly<Record<string, { label: string; token: ChartToken }>> = {
	'model-server': { label: 'Model server (llama-server)', token: '--chart-1' },
	'digest-worker': { label: 'Digest worker', token: '--chart-2' },
	'guardrails-api': { label: 'Council guardrails scorer', token: '--chart-2' },
	'similarity-api': { label: 'Council similarity scorer', token: '--chart-2' },
	'text-analysis-worker': { label: 'Text-analysis pool worker', token: '--chart-3' },
	'text-analysis-api': { label: 'Text-analysis API listener', token: '--chart-3' },
	'machine-api': { label: 'Machine telemetry API', token: '--chart-5' },
	'shard-memory-probe': { label: 'Shard memory probe', token: '--chart-6' },
	'council-launcher': { label: 'Council shard launcher', token: '--chart-6' },
	'command-supervisor': { label: 'Command supervisor', token: '--chart-7' },
	'label-command': { label: 'Pre-ready label child', token: '--chart-8' },
	'text-analysis-resource-tracker': { label: 'Text-analysis tracker', token: '--chart-8' }
};

/** A role this build does not know keeps its recorded name. */
export function processRole(role: string): { label: string; token: ChartToken } {
	return Object.hasOwn(ROLES, role) ? ROLES[role] : { label: role, token: '--chart-5' };
}
