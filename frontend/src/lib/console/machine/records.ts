/** Hardware answers over only its declared query cells. No disk or manifest reads. */
import type { Row } from '../../data/ledger';
import { normalizeHostRow } from '../../data/host-fingerprint';
import type { MachineProcessors } from './article-cost';
import { machineCounters } from './counters';
import { finiteCell, nearestRank, qualifyingWork, referenceWork, typicalSeconds } from '../rates';
import type { RankedInput } from '../../charts/d3/rankedList';
import * as queries from '../queries/machine';
import type { PanelQuery, Range } from '../queries/window';
import type { Answer } from '../voices/record';

export const PANEL_QUERIES: Readonly<Record<string, readonly PanelQuery[]>> = {
	'slower-machines': [queries.slowerMachinesQuery],
	'platform-mix': [queries.platformMixQuery],
	'slower-on-same-work': [queries.slowerOnSameWorkQuery],
	'closest-to-memory': [queries.closestToMemoryQuery],
	'memory-held': [queries.memoryHeldQuery],
	'context-headroom': [queries.contextHeadroomQuery],
	'article-cost': [queries.articleCostQuery, queries.articleCostHostsQuery],
	'prompt-reuse': [queries.promptReuseQuery],
	'read-against-written': [queries.readAgainstWrittenQuery]
};

export function textRows(rows: readonly Row[]): Record<string, string>[] {
	return rows.map((row) => Object.fromEntries(Object.entries(row).map(([key, value]) =>
		[key, value === null ? '' : typeof value === 'boolean' ? (value ? 'True' : 'False') : String(value)])));
}
export function shardCounts(rows: readonly Row[]): Map<string, number> {
	const result = new Map<string, number>();
	for (const row of rows) {
		const count = row.shards;
		if (typeof row.run_id !== 'string' || !row.run_id) throw new Error('The count record has no run identity.');
		if (row.shards === null) continue;
		if (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 1) throw new Error('Invalid recorded shard count.');
		const old = result.get(row.run_id);
		if (old !== undefined && old !== count) throw new Error('The count record contains unsettled corrections.');
		result.set(row.run_id, count);
	}
	return result;
}

export function countersFrom(hosts: readonly Row[], items: readonly Row[], counts: readonly Row[]) {
	return machineCounters(textRows(hosts), textRows(items), shardCounts(counts));
}

/** An indexed watermark or a partially read period is not proof of an absence. */
export function coversHardwareDay(answer: Answer, range: Range | undefined, day: string): boolean {
	if (answer === 'pending' || !('lostDays' in answer) || range === undefined || day < range.from || day > range.to ||
		Object.keys(answer.setAside).some((period) => day.startsWith(period))) return false;
	return answer.coverage !== undefined
		? answer.coverage.served.some(({ from, to }) => day >= from && day <= to)
		: day >= answer.first && answer.through !== null && day <= answer.through && !answer.lostDays.includes(day);
}

/** The cost join needs measured logical counts, not a fingerprint or private metadata. */
export function processors(rows: readonly Row[]): MachineProcessors[] {
	return rows.flatMap((row) => {
		const shard = finiteCell(row.shard);
		const genericTask = typeof row.pipeline_name === 'string' && typeof row.task_name === 'string';
		if (typeof row.date !== 'string' || typeof row.run_id !== 'string' ||
			(typeof row.job !== 'string' && !genericTask) ||
			shard === null || !Number.isSafeInteger(shard) || shard < 0) return [];
		const normalized = normalizeHostRow(row);
		if (normalized === null) return [];
		const attempt = finiteCell(row.attempt);
		return [{ date: row.date, run_id: row.run_id, job: typeof row.job === 'string' ? row.job : undefined,
			pipeline_name: typeof row.pipeline_name === 'string' ? row.pipeline_name : undefined,
			task_name: typeof row.task_name === 'string' ? row.task_name : undefined, shard,
			...(attempt === null ? {} : { attempt }),
			cpu_logical_processors: finiteCell(normalized.cpu_logical_processors) }];
	});
}

export function slowerMachines(rows: readonly Row[]) {
	const reference = referenceWork(rows);
	const typical = typicalSeconds(rows, reference);
	const byRun = new Map<string, Row[]>();
	for (const row of rows) {
		const run = String(row.run_id ?? '');
		const bucket = byRun.get(run) ?? [];
		bucket.push(row);
		byRun.set(run, bucket);
	}
	const readings = new Map<string, { read: number[]; write: number[] }>();
	let withoutReference = 0;
	for (const run of byRun.values()) {
		const base = run.flatMap((row) => row.cpu_model === reference.cpuModel && qualifyingWork(row) !== null
			? [qualifyingWork(row)!] : []);
		const read = nearestRank(base.map((one) => one.readMsPerToken), 0.5);
		const write = nearestRank(base.map((one) => one.writeMsPerToken), 0.5);
		if (read === null || write === null || read <= 0 || write <= 0) { withoutReference++; continue; }
		for (const row of run) {
			const work = qualifyingWork(row);
			if (work === null || typeof row.cpu_model !== 'string' || !row.cpu_model) continue;
			const held = readings.get(row.cpu_model) ?? { read: [], write: [] };
			if (typical.read !== null) held.read.push(work.readMsPerToken / read * typical.read);
			if (typical.write !== null) held.write.push(work.writeMsPerToken / write * typical.write);
			readings.set(row.cpu_model, held);
		}
	}
	const list = (kind: 'read' | 'write'): RankedInput[] => [...readings].filter(([, values]) => values[kind].length > 0).map(([label, values]) => ({
		label, value: nearestRank(values[kind], 0.5)!,
		range: { high: [...values[kind]].sort((a, b) => a - b)[Math.ceil(0.9 * values[kind].length) - 1], count: values[kind].length }
	}));
	return { reference, typical, reading: list('read'), writing: list('write'), withoutReference };
}

/** GiB is a binary unit. Sorting uses the unrounded measurement. */
const BYTES_PER_GIB = 2 ** 30;

export function closestToMemory(rows: readonly Row[]) {
	const articles = new Map<string, { label: string; value: number; capacity: number }>();
	for (const row of rows) {
		const total = finiteCell(row.os_mem_total_bytes), available = finiteCell(row.os_mem_available_min_bytes);
		if (total === null || available === null || total <= 0 || available < 0 || available > total) continue;
		const label = `${row.item_id ?? 'unnamed article'} · ${row.source_id ?? 'source not recorded'} · ${row.date ?? 'date not recorded'}`;
		const measured = { label, value: available / BYTES_PER_GIB, capacity: total / BYTES_PER_GIB };
		const old = articles.get(label);
		// Multiple attempts of one dated article contribute its tightest reading,
		// not extra ranked rows. The capacity breaks equal-available ties.
		if (!old || measured.value < old.value || (measured.value === old.value && measured.capacity > old.capacity)) articles.set(label, measured);
	}
	return [...articles.values()];
}
