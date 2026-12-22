/** Read only the task-performance facts filed for the verified ready-work interval. */
import { isDay, type Row } from '../../data/slice-shapes';
import { normalizeHostRow } from '../../data/host-fingerprint';
import { finiteCell } from '../rates';
import { hostKey } from './serving-speed';

export interface ShardIdentity {
	id: string;
	date: string;
	runId: string;
	attempt: number;
	pipeline: string;
	task: string;
	shard: number;
}

export function shardIdentity(row: Row): ShardIdentity | null {
	const { date, run_id, attempt, pipeline_name, task_name, shard, unit_id } = row;
	if (!isDay(date) || typeof run_id !== 'string' || !run_id || typeof pipeline_name !== 'string' ||
		!pipeline_name || typeof task_name !== 'string' || !task_name || typeof unit_id !== 'string' || !unit_id ||
		typeof attempt !== 'number' || !Number.isSafeInteger(attempt) || attempt < 1 ||
		typeof shard !== 'number' || !Number.isSafeInteger(shard) || shard < 0) return null;
	return { id: JSON.stringify([date, run_id, attempt, unit_id]), date, runId: run_id,
		attempt, pipeline: pipeline_name, task: task_name, shard };
}

export type MatchedHosts = ReturnType<typeof readyWorkHosts>;

export function readyWorkHosts(rows: readonly Row[]) {
	const hosts = new Map<string, ReturnType<typeof normalizeHostRow>>();
	for (const row of rows) {
		const key = hostKey(row.unit_id, row.run_id, row.attempt);
		const host = normalizeHostRow(row);
		if (key !== null && host !== null) hosts.set(key, hosts.has(key) ? null : host);
	}
	return (row: Row, shard: ShardIdentity) => {
		const key = hostKey(row.host_unit_id, shard.runId, shard.attempt);
		const host = key === null ? null : hosts.get(key);
		return host?.pipeline_name === shard.pipeline && host.task_name === shard.task ? host : null;
	};
}

export function decodedTaskCell(cell: Row[string] | undefined, name: 'task_cgroup' | 'process_measurements'): unknown {
	if (cell === null || cell === undefined) return null;
	if (typeof cell === 'string') {
		try { return JSON.parse(cell); }
		catch (error) { console.warn(`[machine] The ${name} reading was not valid JSON.`, error); }
	} else {
		console.warn(`[machine] The ${name} reading was not returned as JSON.`);
	}
	return null;
}

export function objectCell(value: unknown): Record<string, unknown> | null {
	return value !== null && typeof value === 'object' && !Array.isArray(value)
		? Object.fromEntries(Object.entries(value)) : null;
}

export function nonnegative(value: unknown): number | null {
	return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}

export function countCell(value: unknown): number | null {
	const number = nonnegative(value);
	return number !== null && Number.isSafeInteger(number) ? number : null;
}

/** Process cells are scalar JSON at the reader boundary, not inferred from group or VM counters. */
export function taskProcessReadings(cell: Row[string] | undefined) {
	const records = decodedTaskCell(cell, 'process_measurements');
	if (records === null) return [];
	if (!Array.isArray(records)) {
		console.warn('[machine] The process measurements were not a list.');
		return [];
	}
	return records.flatMap((record) => {
		const entry = objectCell(record);
		const slot = countCell(entry?.slot);
		return typeof entry?.role === 'string' && entry.role !== '' && slot !== null
			? [{ role: entry.role, slot, cpuMs: nonnegative(entry.cpu_time_ms), rssKib: countCell(entry.rss_peak_sampled_kib) }] : [];
	});
}

const positive = (value: unknown): number | null => {
	const number = nonnegative(value);
	return number !== null && number > 0 ? number : null;
};
const share = (value: unknown): number | null => {
	const number = nonnegative(value);
	return number !== null && number <= 100 ? number : null;
};

export interface ReadyWork extends ShardIdentity {
	job: string;
	cpuSeconds: number | null;
	elapsedSeconds: number | null;
	taskCores: number | null;
	runnerCores: number | null;
	allowed: number | null;
	runnerShare: number | null;
	quota: number | null;
	quotaState: 'finite' | 'unlimited' | null;
	throttled: number | null;
	steal: number | null;
	completed: number | null;
}

export function readyWork(rows: readonly Row[], hostFor: MatchedHosts): ReadyWork[] {
	return rows.flatMap((row) => {
		const shard = shardIdentity(row);
		if (shard === null) return [];
		const host = hostFor(row, shard);
		const group = objectCell(decodedTaskCell(row.task_cgroup, 'task_cgroup'));
		const verified = group?.reason === null ? group : null;
		const usage = countCell(verified?.usage_usec);
		const elapsed = nonnegative(row.elapsed_ms);
		const elapsedSeconds = elapsed === null ? null : elapsed / 1000;
		const cpuSeconds = usage === null ? null : usage / 1_000_000;
		const taskCores = cpuSeconds !== null && elapsedSeconds !== null && elapsedSeconds > 0 ? cpuSeconds / elapsedSeconds : null;
		const allowed = positive(finiteCell(host?.cpu_allowed_processors));
		const busy = share(row.machine_cpu_busy_pct);
		const quotaAmount = positive(verified?.cpu_quota_usec);
		const quotaPeriod = positive(verified?.cpu_period_usec);
		const quotaState = verified?.cpu_quota_state;
		return [{
			...shard, job: `${shard.pipeline}/${shard.task}`, cpuSeconds, elapsedSeconds, taskCores, allowed,
			runnerCores: allowed !== null && busy !== null ? allowed * busy / 100 : null,
			runnerShare: allowed !== null && taskCores !== null ? 100 * taskCores / allowed : null,
			quota: quotaState === 'finite' && quotaAmount !== null && quotaPeriod !== null ? quotaAmount / quotaPeriod : null,
			quotaState: quotaState === 'finite' || quotaState === 'unlimited' ? quotaState : null,
			throttled: countCell(verified?.nr_throttled), steal: share(row.machine_cpu_steal_pct),
			completed: row.outcome === 'success' ? countCell(row.completed_count) : null
		} satisfies ReadyWork];
	});
}
