/** Find the ends of observed serving work without scoring the processors themselves. */
import { group, median, quantile, rollup } from 'd3-array';
import type { Row } from '../../data/ledger';
import { normalizeHostRow } from '../../data/host-fingerprint';
import { SERVING_SERIES } from '../../data/serving-metric-columns';
import { isDay } from '../../data/slice-shapes';
import { machineName } from '../../charts/machine-name';
import { finiteCell } from '../rates';
import { modelServerCores } from './model-server-cores';
import {
	COUNCIL_PIPELINE, DIGEST_PIPELINE, MODEL_SERVING, SERVE_SUMMARIZER, SERVE_THINKLE, THINKLE_PIPELINE, hostKey, pairedSpeed
} from './serving-speed';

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

/** The one serving task each pipeline times; council names one a judge. */
const SERVED_TASKS: Readonly<Record<string, string>> = { [DIGEST_PIPELINE]: SERVE_SUMMARIZER, [THINKLE_PIPELINE]: SERVE_THINKLE };

/** A recorded processor and L3 capacity, however its name was cased, or null. */
function processorOf(host: ReturnType<typeof normalizeHostRow>) {
	const cache = finiteCell(host?.l3_cache_bytes);
	if (!host?.cpu_model || cache === null || cache < 0) return null;
	const cpu = machineName(host.cpu_model);
	return { key: JSON.stringify([cpu, cache]), cpu, cache };
}

/** Every processor the host readings name, inside the shown window or not. */
export function recordedProcessors(hosts: readonly Row[]) {
	return [...new Map(hosts.flatMap((row) => {
		const processor = processorOf(normalizeHostRow(row));
		return processor === null ? [] : [[processor.key, processor] as const];
	})).values()];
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
			(row.pipeline_name !== COUNCIL_PIPELINE && !Object.hasOwn(SERVED_TASKS, String(row.pipeline_name)))) continue;
		const key = hostKey(row.host_unit_id, row.run_id, row.attempt);
		if (key !== null) {
			const dated = JSON.stringify([row.date, key]);
			servings.set(dated, servings.has(dated) ? null : { row, hostKey: key });
		}
	}
	const cohorts = new Map<string, ServingCohort>();
	for (const [dated, serving] of servings) {
		const host = byHost.get(dated);
		const found = processorOf(host ?? null);
		if (!serving || !host || !found || !span.has(host.date)) continue;
		const { row } = serving;
		const pipeline = row.pipeline_name;
		const task = row.task_name;
		if (pipeline !== host.pipeline_name || typeof task !== 'string') continue;
		if (Object.hasOwn(SERVED_TASKS, pipeline as string) && task !== SERVED_TASKS[pipeline as string]) continue;
		if (pipeline === COUNCIL_PIPELINE && (!task.startsWith('serve-') ||
			host.task_name !== `judge-${task.slice('serve-'.length)}`)) continue;
		const prefill = pairedSpeed(row[SERVING_SERIES.promptTokens], row[SERVING_SERIES.promptSeconds]);
		const decode = pairedSpeed(row[SERVING_SERIES.generationTokens], row[SERVING_SERIES.generationSeconds]);
		if (prefill === null && decode === null) continue;
		const model = typeof row.subject_id === 'string' && row.subject_id !== '' ? row.subject_id : null;
		const processor = found.key;
		const work = JSON.stringify([pipeline, task, model]);
		const key = JSON.stringify([processor, work]);
		const cohort = cohorts.get(key) ?? { key, processor, work, cpu: found.cpu, cache: found.cache, pipeline, task, model, samples: [] };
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

function phaseReadings(cohort: ServingCohort, phase: ServingPhase) {
	return cohort.samples.flatMap(({ date, rates }) => {
		const value = rates[phase];
		return value === null ? [] : [{ date, value }];
	});
}

/** The work a processor's speed is read from: Digest where it served any, else
 * the work measured most recently and most often. */
export function referenceCohort(cohorts: readonly ServingCohort[], phase: ServingPhase): ServingCohort | undefined {
	return cohorts.map((cohort) => {
		const readings = phaseReadings(cohort, phase);
		const newest = readings.reduce((day, { date }) => date > day ? date : day, '');
		return { cohort, newest, count: readings.length };
	}).filter(({ count }) => count > 0).sort((a, b) =>
		Number(b.cohort.pipeline === DIGEST_PIPELINE) - Number(a.cohort.pipeline === DIGEST_PIPELINE) ||
		b.newest.localeCompare(a.newest) || b.count - a.count || a.cohort.key.localeCompare(b.cohort.key))[0]?.cohort;
}

/** Processors fastest first, the speed each is ranked by, and the slow and fast
 * ends of them shown by default. */
export function servingExtremes(cohorts: readonly ServingCohort[], limit: number) {
	const processors = group(cohorts, (cohort) => cohort.processor);
	const keys = [...processors.keys()].sort();
	for (const phase of ['decode', 'prefill'] as const) {
		const ranked = keys.flatMap((processor) => {
			const reference = referenceCohort(processors.get(processor)!, phase);
			return reference === undefined ? []
				: [{ processor, reference, rate: median(phaseReadings(reference, phase), ({ value }) => value)! }];
		}).sort((a, b) => b.rate - a.rate || a.processor.localeCompare(b.processor));
		if (ranked.length < 2) continue;
		const picked = new Set<string>();
		let fast = 0, slow = ranked.length - 1;
		while (fast <= slow && picked.size < limit) {
			picked.add(ranked[picked.size % 2 === 0 ? slow-- : fast++].processor);
		}
		const order = ranked.map(({ processor }) => processor);
		order.push(...keys.filter((key) => !order.includes(key)));
		const ranks = new Map(ranked.map(({ processor, reference, rate }) => [processor, { reference, rate }]));
		return { phase, order, shown: order.filter((processor) => picked.has(processor)), ranks };
	}
	return { phase: null, order: keys, shown: keys.slice(0, limit), ranks: new Map<string, { reference: ServingCohort; rate: number }>() };
}

/** Each day's middle reading (P50) and its P10 to P90 range for one phase. A
 * reading is one shard run, so `count` is how many runs the day was read from. */
export function cohortDays(cohort: ServingCohort, phase: ServingPhase) {
	return rollup(phaseReadings(cohort, phase), (readings) => ({
		count: readings.length,
		value: median(readings, ({ value }) => value)!,
		low: quantile(readings, 0.1, ({ value }) => value)!,
		high: quantile(readings, 0.9, ({ value }) => value)!
	}), ({ date }) => date);
}
