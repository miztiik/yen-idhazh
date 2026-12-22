/** How a recorded host gets serving speeds for its own pipeline and attempt. */
import { promptRate } from '../../charts/machine-colour';
import type { Row } from '../../data/ledger';
import { HOST_SCHEMA_VERSION } from '../../data/host-fingerprint';
import { SERVING_SERIES } from '../../data/serving-metric-columns';
import { finiteCell } from '../rates';

// Writer identities, not tunables. Other serving scopes measure different work.
export const DIGEST_PIPELINE = 'digest';
export const COUNCIL_PIPELINE = 'council';
export const SERVE_SUMMARIZER = 'serve-summarizer';
export const MODEL_SERVING = 'model-serving';
const FIRST_HOST_WITH_PROMPT_TOTALS = '2026-09-19';

export function hostKey(unit: Row[string], run: Row[string], attempt: Row[string]): string | null {
	return typeof unit === 'string' && unit !== '' && typeof run === 'string' && run !== '' &&
		typeof attempt === 'number' && Number.isSafeInteger(attempt) && attempt > 0
		? JSON.stringify([unit, run, attempt])
		: null;
}

export function pairedSpeed(count: Row[string], time: Row[string]): number | null {
	const tokens = finiteCell(count);
	const seconds = finiteCell(time);
	if (tokens === null || !Number.isSafeInteger(tokens) || tokens < 0) return null;
	const rate = promptRate(tokens, seconds);
	return rate !== null && Number.isFinite(rate) ? rate : null;
}

function promptSpeed(row: Row): number | null {
	return pairedSpeed(row[SERVING_SERIES.promptTokens], row[SERVING_SERIES.promptSeconds]);
}

export function servingSpeeds(rows: readonly Row[]): ReadonlyMap<string, number | null> {
	const byHost = new Map<string, number | null>();
	for (const row of rows) {
		if (row.pipeline_name !== DIGEST_PIPELINE || row.task_name !== SERVE_SUMMARIZER ||
			row.task_kind !== MODEL_SERVING) continue;
		const key = hostKey(row.host_unit_id, row.run_id, row.attempt);
		if (key === null) continue;
		if (byHost.has(key)) {
			console.warn('[machine] Multiple serving rows name the same host and attempt.');
			byHost.set(key, null);
		} else {
			byHost.set(key, promptSpeed(row));
		}
	}
	return byHost;
}

/** Call only for a host whose schema stamp the host reader already accepted. */
export function speedForHost(host: Row, version: string, serving: ReadonlyMap<string, number | null>): number | null {
	const key = hostKey(host.unit_id, host.run_id, host.attempt);
	if (key !== null) {
		const speed = serving.get(key);
		// Null is an observed but unusable pair, not permission to fall back.
		if (speed !== undefined) return speed;
	}
	return version >= FIRST_HOST_WITH_PROMPT_TOTALS && version !== HOST_SCHEMA_VERSION
		? pairedSpeed(host.server_prompt_tokens, host.server_prompt_seconds) : null;
}

export type CouncilServingSpeed = { prefill: number | null; generation: number | null };
type CouncilServing = { task: string; speed: CouncilServingSpeed };

export function councilServingSpeeds(rows: readonly Row[]): ReadonlyMap<string, CouncilServing | null> {
	const byHost = new Map<string, CouncilServing | null>();
	for (const row of rows) {
		if (row.pipeline_name !== COUNCIL_PIPELINE || row.task_kind !== MODEL_SERVING ||
			typeof row.task_name !== 'string' || !row.task_name.startsWith('serve-')) continue;
		const key = hostKey(row.host_unit_id, row.run_id, row.attempt);
		if (key === null) continue;
		if (byHost.has(key)) {
			console.warn('[machine] Multiple Council serving rows name the same host and attempt.');
			byHost.set(key, null);
		} else {
			byHost.set(key, {
				task: `judge-${row.task_name.slice('serve-'.length)}`,
				speed: {
					prefill: promptSpeed(row),
					generation: pairedSpeed(row[SERVING_SERIES.generationTokens], row[SERVING_SERIES.generationSeconds])
				}
			});
		}
	}
	return byHost;
}

/** Null means not a Council judge; a judge with no reading keeps two unknowns. */
export function councilSpeedForHost(host: Row, serving: ReadonlyMap<string, CouncilServing | null>): CouncilServingSpeed | null {
	if (host.pipeline_name !== COUNCIL_PIPELINE || typeof host.task_name !== 'string' ||
		!host.task_name.startsWith('judge-')) return null;
	const key = hostKey(host.unit_id, host.run_id, host.attempt);
	const held = key === null ? null : serving.get(key);
	return held?.task === host.task_name ? held.speed : { prefill: null, generation: null };
}
