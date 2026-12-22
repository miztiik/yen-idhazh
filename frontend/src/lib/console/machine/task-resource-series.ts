/** Summarize the measured work inside one UTC-day or one run without inventing missing counters. */
import { max, median } from 'd3-array';
import type { ReadyWork } from './ready-work';

export function taskSpend(rows: readonly ReadyWork[], field: 'cpuSeconds' | 'elapsedSeconds') {
	const byJob = new Map<string, number>();
	let measured = 0;
	for (const row of rows) {
		const seconds = row[field];
		if (seconds === null) continue;
		byJob.set(row.job, (byJob.get(row.job) ?? 0) + seconds / 3600);
		measured++;
	}
	return { byJob, total: measured === 0 ? null : [...byJob.values()].reduce((sum, one) => sum + one, 0), measured };
}

export function processorUse(rows: readonly ReadyWork[]) {
	const paired = rows.filter((row) => row.taskCores !== null && row.runnerCores !== null);
	const med = (key: 'taskCores' | 'runnerCores' | 'runnerShare' | 'throttled', source = rows) =>
		median(source.flatMap((row) => row[key] ?? [])) ?? null;
	const quotas = [...new Set(rows.flatMap((row) => row.quota ?? []))];
	const quota = quotas.length === 1 ? quotas[0] : null;
	return {
		task: med('taskCores'), runner: med('runnerCores', paired),
		outside: median(paired.map((row) => row.runnerCores! - row.taskCores!)) ?? null,
		runnerShare: med('runnerShare'), allowed: [...new Set(rows.flatMap((row) => row.allowed ?? []))].sort((a, b) => a - b),
		quota, quotaShare: quota === null ? null : median(rows.flatMap((row) =>
			row.quota === quota && row.taskCores !== null ? [100 * row.taskCores / quota] : [])) ?? null,
		finite: rows.filter((row) => row.quotaState === 'finite').length,
		unlimited: rows.filter((row) => row.quotaState === 'unlimited').length,
		throttled: med('throttled', rows.filter((row) => row.quotaState === 'finite')),
		steal: max(rows.flatMap((row) => row.steal ?? [])) ?? null,
		measured: rows.filter((row) => row.taskCores !== null).length,
		paired: paired.length
	};
}

/** Call with one named workload. Both costs use the same completed shards and denominator. */
export function unitCost(rows: readonly ReadyWork[]) {
	let cpu = 0, elapsed = 0, completed = 0, measured = 0;
	for (const row of rows) {
		if (row.completed === null || row.completed === 0 || row.cpuSeconds === null || row.elapsedSeconds === null) continue;
		cpu += row.cpuSeconds;
		elapsed += row.elapsedSeconds;
		completed += row.completed;
		measured++;
	}
	return { cpu: completed === 0 ? null : cpu / completed, elapsed: completed === 0 ? null : elapsed / completed, completed, measured };
}
