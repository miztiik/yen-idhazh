/** Find the ends of observed serving work without scoring the processors themselves. */
import { median, quantile } from 'd3-array';
import type { Row } from '../../data/ledger';
import { normalizeHostRow } from '../../data/host-fingerprint';
import { SERVING_SERIES } from '../../data/serving-metric-columns';
import { isDay } from '../../data/slice-shapes';
import { finiteCell } from '../rates';
import { modelServerCores } from './model-server-cores';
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
	samples: { date: string; rates: RatePair; cores: number | null }[];
}

export function servingCohorts(hosts: readonly Row[], rows: readonly Row[], dates: readonly string[], readyWork: readonly Row[] = []): ServingCohort[] {
	const span = new Set(dates);
	const coresFor = modelServerCores(readyWork);
	const byHost = new Map<string, ReturnType<typeof normalizeHostRow>>();
	for (const row of hosts) {
		const key = hostKey(row.unit_id, row.run_id, row.attempt);
		const host = normalizeHostRow(row);
		if (key !== null && host !== null && isDay(host.date)) {
			const dated = JSON.stringify([host.date, key]);
			byHost.set(dated, byHost.has(dated) ? null : host);
		}
	}
	const servings = new Map<string, { row: Row; hostKey: string } | null>();
	for (const row of rows) {
		if (!isDay(row.date) || row.task_kind !== MODEL_SERVING ||
			(row.pipeline_name !== DIGEST_PIPELINE && row.pipeline_name !== COUNCIL_PIPELINE)) continue;
		const key = hostKey(row.host_unit_id, row.run_id, row.attempt);
		if (key !== null) {
			const dated = JSON.stringify([row.date, key]);
			servings.set(dated, servings.has(dated) ? null : { row, hostKey: key });
		}
	}
	const cohorts = new Map<string, ServingCohort>();
	for (const [dated, serving] of servings) {
		const host = byHost.get(dated);
		if (!serving || !host || !span.has(host.date) || !host.cpu_model) continue;
		const { row } = serving;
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
		cohort.samples.push({ date: host.date, rates: { prefill, decode }, cores: coresFor(host, serving.hostKey) });
		cohorts.set(key, cohort);
	}
	return [...cohorts.values()];
}

export function cohortCoreDays(cohort: ServingCohort) {
	const readings = new Map<string, number[]>();
	for (const { date, cores } of cohort.samples) {
		if (cores === null) continue;
		const day = readings.get(date) ?? [];
		day.push(cores);
		readings.set(date, day);
	}
	return new Map([...readings].map(([date, day]) => [date, { value: median(day)!, count: day.length }]));
}

export function servingExtremes(cohorts: readonly ServingCohort[], limit: number) {
	const processors = [...new Set(cohorts.map((cohort) => cohort.processor))].sort();
	for (const phase of ['decode', 'prefill'] as const) {
		const measured = cohorts.flatMap((cohort) => {
			const rate = median(cohort.samples.flatMap(({ rates }) => rates[phase] ?? []));
			return rate === undefined ? [] : [{ cohort, rate }];
		}).sort((a, b) => a.rate - b.rate || a.cohort.key.localeCompare(b.cohort.key));
		if (new Set(measured.map(({ cohort }) => cohort.processor)).size < 2) continue;
		const selected = new Set<string>();
		let slow = 0, fast = measured.length - 1;
		while (slow <= fast && selected.size < limit) {
			const fromSlowEnd = selected.size % 2 === 0;
			const { cohort } = measured[fromSlowEnd ? slow++ : fast--];
			selected.add(cohort.processor);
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
