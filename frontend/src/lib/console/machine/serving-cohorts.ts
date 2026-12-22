/** Find the measured throughput ends of comparable work, never rank one workload against another. */
import { median, quantile } from 'd3-array';
import type { Row } from '../../data/ledger';
import { normalizeHostRow } from '../../data/host-fingerprint';
import { SERVING_SERIES } from '../../data/serving-metric-columns';
import { isDay } from '../../data/slice-shapes';
import { finiteCell } from '../rates';
import { COUNCIL_PIPELINE, DIGEST_PIPELINE, MODEL_SERVING, SERVE_SUMMARIZER, hostKey, pairedSpeed } from './serving-speed';

export const SERVING_PHASES = ['prefill', 'decode'] as const;
export type ServingPhase = (typeof SERVING_PHASES)[number];
type RatePair = Readonly<Record<ServingPhase, number | null>>;

export interface ServingCohort {
	key: string;
	processor: string;
	work: string;
	cpu: string;
	cache: number;
	pipeline: string;
	task: string;
	model: string | null;
	samples: { date: string; rates: RatePair }[];
}

export function servingCohorts(hosts: readonly Row[], rows: readonly Row[], dates: readonly string[]): ServingCohort[] {
	const span = new Set(dates);
	const byHost = new Map<string, ReturnType<typeof normalizeHostRow>>();
	for (const row of hosts) {
		const key = hostKey(row.unit_id, row.run_id, row.attempt);
		const host = normalizeHostRow(row);
		if (key !== null && host !== null) byHost.set(key, byHost.has(key) ? null : host);
	}
	const servings = new Map<string, Row | null>();
	for (const row of rows) {
		if (row.task_kind !== MODEL_SERVING || (row.pipeline_name !== DIGEST_PIPELINE && row.pipeline_name !== COUNCIL_PIPELINE)) continue;
		const key = hostKey(row.host_unit_id, row.run_id, row.attempt);
		if (key !== null) servings.set(key, servings.has(key) ? null : row);
	}
	const cohorts = new Map<string, ServingCohort>();
	for (const [hostId, row] of servings) {
		const host = byHost.get(hostId);
		if (!row || !host || !isDay(host.date) || !span.has(host.date) || !host.cpu_model) continue;
		const cache = finiteCell(host.l3_cache_bytes);
		const pipeline = row.pipeline_name;
		const task = row.task_name;
		if (cache === null || cache < 0 || pipeline !== host.pipeline_name || typeof task !== 'string') continue;
		if (pipeline === DIGEST_PIPELINE && task !== SERVE_SUMMARIZER) continue;
		if (pipeline === COUNCIL_PIPELINE && (!task.startsWith('serve-') ||
			host.task_name !== `judge-${task.slice('serve-'.length)}`)) continue;
		const prefill = pairedSpeed(row[SERVING_SERIES.promptTokens], row[SERVING_SERIES.promptSeconds]);
		const decode = pairedSpeed(row[SERVING_SERIES.generationTokens], row[SERVING_SERIES.generationSeconds]);
		if (prefill === null && decode === null) continue;
		const model = typeof row.subject_id === 'string' && row.subject_id !== '' ? row.subject_id : null;
		const processor = JSON.stringify([host.cpu_model, cache]);
		const work = JSON.stringify([pipeline, task, model]);
		const key = JSON.stringify([processor, work]);
		const cohort = cohorts.get(key) ?? { key, processor, work, cpu: host.cpu_model, cache, pipeline, task, model, samples: [] };
		cohort.samples.push({ date: host.date, rates: { prefill, decode } });
		cohorts.set(key, cohort);
	}
	return [...cohorts.values()];
}

export function servingExtremes(cohorts: readonly ServingCohort[], limit: number) {
	const processors = [...new Set(cohorts.map((cohort) => cohort.processor))].sort();
	for (const phase of ['decode', 'prefill'] as const) {
		const byWork = new Map<string, { processor: string; rate: number; count: number }[]>();
		for (const cohort of cohorts) {
			if (cohort.model === null) continue;
			const readings = cohort.samples.flatMap(({ rates }) => rates[phase] ?? []);
			const rate = median(readings);
			if (rate === undefined) continue;
			const ranks = byWork.get(cohort.work) ?? [];
			ranks.push({ processor: cohort.processor, rate, count: readings.length });
			byWork.set(cohort.work, ranks);
		}
		const comparable = [...byWork].filter(([, ranks]) => ranks.length > 1)
			.sort(([a, left], [b, right]) => right.reduce((sum, row) => sum + row.count, 0) -
				left.reduce((sum, row) => sum + row.count, 0) || a.localeCompare(b));
		if (comparable.length === 0) continue;
		const ends = comparable.map(([, ranks]) => {
			ranks.sort((a, b) => a.rate - b.rate || a.processor.localeCompare(b.processor));
			return ranks.flatMap((_, index) => index % 2 === 0 ? [ranks[index / 2]] : [ranks[ranks.length - (index + 1) / 2]]);
		});
		const selected = new Set<string>();
		for (let offset = 0; selected.size < limit && ends.some((ranks) => offset < ranks.length); offset += 2) {
			for (const ranks of ends) {
				for (const end of ranks.slice(offset, offset + 2)) {
					selected.add(end.processor);
					if (selected.size >= limit) break;
				}
				if (selected.size >= limit) break;
			}
		}
		return { phase, processors: [...selected], observed: processors.length };
	}
	return { phase: null, processors: processors.slice(0, limit), observed: processors.length };
}

export function cohortDays(cohort: ServingCohort, phase: ServingPhase) {
	const byDate = new Map<string, number[]>();
	for (const { date, rates } of cohort.samples) {
		const value = rates[phase];
		if (value === null) continue;
		const held = byDate.get(date) ?? [];
		held.push(value);
		byDate.set(date, held);
	}
	return new Map([...byDate].map(([date, values]) => [date, {
		count: values.length, value: median(values)!, low: quantile(values, 0.1)!, high: quantile(values, 0.9)!
	}]));
}
